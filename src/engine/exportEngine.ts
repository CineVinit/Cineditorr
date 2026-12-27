import { ExportScalingMode, ExportSettings, ProjectData, ProxyPlaybackMode } from '../types/editor';
import {
  buildFfmpegScaleFilter,
  resolveExportDimensions,
  validateExportDimensions,
} from '../utils/format';
import {
  computeClipEffectiveAudioVolume,
  computeClipSourceTime,
  createMediaElementCache,
  disposeMediaElementCache,
  evictInactiveDecoders,
  getOrCreateAudioElement,
  getOrCreateVideoElement,
  renderFrame,
} from './renderer';
import { evaluateProperty } from './keyframes';
import { detectDeviceMemoryGB, performanceManager } from './performanceManager';
import {
  basenameFromPath,
  isTauriDesktop,
  pickExportSaveNative,
  saveExportBlobStreaming,
} from '../desktop/tauriBridge';
import { triggerDownload } from '../utils/zip';

export interface ExportCapabilities {
  supportsMp4: boolean;
  supportsWebm: boolean;
  recommendedMime: string;
  recommendedFormat: 'mp4' | 'webm';
}

export function detectExportCapabilities(): ExportCapabilities {
  if (typeof MediaRecorder === 'undefined') {
    return {
      supportsMp4: false,
      supportsWebm: false,
      recommendedMime: '',
      recommendedFormat: 'webm',
    };
  }
  const mp4Candidates = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=h264', 'video/mp4'];
  const webmCandidates = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  const mp4Mime = mp4Candidates.find((m) => MediaRecorder.isTypeSupported(m));
  const webmMime = webmCandidates.find((m) => MediaRecorder.isTypeSupported(m));

  return {
    supportsMp4: Boolean(mp4Mime),
    supportsWebm: Boolean(webmMime),
    recommendedMime: mp4Mime || webmMime || 'video/webm',
    recommendedFormat: mp4Mime ? 'mp4' : 'webm',
  };
}

export function getProjectDuration(project: ProjectData): number {
  let maxEnd = 0;
  for (const clip of project.clips) {
    const end = clip.startTime + clip.duration;
    if (end > maxEnd) maxEnd = end;
  }
  return maxEnd;
}

export interface ExportProgress {
  progress: number; // 0 to 1
  currentTime: number;
  totalDuration: number;
  elapsedSeconds: number;
}

export interface ExportResult {
  blob: Blob;
  extension: string;
  mimeType: string;
  requestedWidth: number;
  requestedHeight: number;
  ffmpegScaleFilter: string;
}

export interface InspectedVideoMetadata {
  width: number;
  height: number;
  duration: number;
}

/**
 * Inspects the actual encoded video Blob metadata using a detached <video> element
 * so Export Studio verifies real exported dimensions instead of trusting settings alone.
 */
export function inspectVideoBlobMetadata(blob: Blob): Promise<InspectedVideoMetadata | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    let settled = false;
    const finish = (res: InspectedVideoMetadata | null) => {
      if (settled) return;
      settled = true;
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      resolve(res);
    };
    const timer = window.setTimeout(() => finish(null), 5000);
    video.onloadedmetadata = () => {
      window.clearTimeout(timer);
      finish({
        width: video.videoWidth || 0,
        height: video.videoHeight || 0,
        duration: Number.isFinite(video.duration) ? video.duration : 0,
      });
    };
    video.onerror = () => {
      window.clearTimeout(timer);
      finish(null);
    };
    video.src = url;
  });
}

export async function exportTimelineToBlob(
  project: ProjectData,
  settings: ExportSettings,
  onProgress: (p: ExportProgress) => void,
  signal: AbortSignal
): Promise<ExportResult> {
  const totalDuration = getProjectDuration(project);
  if (totalDuration <= 0.05) {
    throw new Error('Your timeline is empty. Add at least one clip before exporting.');
  }

  const { width, height } = resolveExportDimensions(
    project.settings.aspectRatio,
    settings.resolution,
    settings.customWidth,
    settings.customHeight
  );
  const validation = validateExportDimensions(
    width,
    height,
    settings.format,
    detectDeviceMemoryGB()
  );
  if (!validation.valid) {
    throw new Error(validation.error || 'Invalid export dimensions.');
  }

  const scalingMode: ExportScalingMode = settings.scalingMode ?? 'fit';
  const ffmpegScaleFilter = buildFfmpegScaleFilter(width, height, scalingMode);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error(
      `Could not initialize ${width} × ${height} export canvas context. Try a smaller resolution.`
    );
  }

  const caps = detectExportCapabilities();
  const desiredMime =
    settings.format === 'mp4' && caps.supportsMp4
      ? ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4'].find((m) =>
          MediaRecorder.isTypeSupported(m)
        ) || caps.recommendedMime
      : ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((m) =>
          MediaRecorder.isTypeSupported(m)
        ) || caps.recommendedMime;

  const actualExt = desiredMime.includes('mp4') ? 'mp4' : 'webm';
  const stream = canvas.captureStream(settings.fps);

  // Mix real clip audio into the MediaRecorder stream via Web Audio API
  const exportCache = createMediaElementCache();
  let audioCtx: AudioContext | null = null;
  let audioDest: MediaStreamAudioDestinationNode | null = null;
  const gainNodes = new Map<string, GainNode>();
  const panNodes = new Map<string, StereoPannerNode>();
  const anySolo = project.tracks.some((t) => t.solo);
  const forceOriginal = settings.exportMode !== 'proxy';
  const playbackMode: ProxyPlaybackMode = forceOriginal ? 'original' : 'proxy';

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }
      audioDest = audioCtx.createMediaStreamDestination();
      const [audioTrack] = audioDest.stream.getAudioTracks();
      if (audioTrack) stream.addTrack(audioTrack);
    }
  } catch {
    audioCtx = null;
    audioDest = null;
  }

  // Lazily attach active/upcoming media elements to Web Audio graph (keeps decoder RAM bounded)
  const mediaMap = new Map(project.media.map((m) => [m.id, m]));
  const attachedElements = new WeakSet<HTMLMediaElement>();
  const attachAudioNode = (clipId: string, el: HTMLMediaElement) => {
    if (!audioCtx || !audioDest || attachedElements.has(el)) return;
    try {
      el.muted = false;
      const source = audioCtx.createMediaElementSource(el);
      const gain = audioCtx.createGain();
      gain.gain.value = 0;
      if (typeof audioCtx.createStereoPanner === 'function') {
        const panner = audioCtx.createStereoPanner();
        panner.pan.value = 0;
        source.connect(panner);
        panner.connect(gain);
        panNodes.set(clipId, panner);
      } else {
        source.connect(gain);
      }
      gain.connect(audioDest);
      gainNodes.set(clipId, gain);
      attachedElements.add(el);
    } catch {
      // Ignore if element cannot connect to audio graph
    }
  };

  const cleanup = () => {
    disposeMediaElementCache(exportCache);
    stream.getTracks().forEach((t) => t.stop());
    if (audioCtx) {
      audioCtx.close().catch(() => undefined);
    }
  };

  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, {
      mimeType: desiredMime,
      videoBitsPerSecond: Math.max(500_000, Math.round(settings.bitrateMbps * 1_000_000)),
    });
  } catch (err) {
    cleanup();
    const detail = err instanceof Error ? err.message : 'Unsupported encoder settings.';
    throw new Error(
      `Encoder rejected ${width} × ${height} (${settings.format.toUpperCase()}): ${detail}`
    );
  }

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  return new Promise((resolve, reject) => {
    let rafId = 0;
    let finished = false;
    const startWall = performance.now();

    const fail = (err: Error) => {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(rafId);
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // ignore
        }
      }
      cleanup();
      reject(err);
    };

    const onAbort = () => fail(new Error('Export canceled by user.'));
    signal.addEventListener('abort', onAbort, { once: true });

    recorder.onerror = () => fail(new Error('MediaRecorder encountered an encoding error.'));
    recorder.onstop = () => {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(rafId);
      signal.removeEventListener('abort', onAbort);
      cleanup();
      const blob = new Blob(chunks, { type: desiredMime });
      resolve({
        blob,
        extension: actualExt,
        mimeType: desiredMime,
        requestedWidth: width,
        requestedHeight: height,
        ffmpegScaleFilter,
      });
    };

    const budget = performanceManager.getBudget();
    const renderTracks = project.tracks.filter((t) => t.kind !== 'audio' && t.visible).reverse();
    const renderOpts = {
      forceOriginal,
      playbackMode,
      scalingMode,
      lowPerfPlayback: false,
      chromaMaxDim: Math.min(width, Math.max(budget.chromaMaxDim, 480)),
      mediaMap,
      renderTracks,
    };

    // Draw initial frame before starting
    renderFrame(ctx, project, 0, width, height, exportCache, renderOpts);
    recorder.start(250);

    const trackMap = new Map(project.tracks.map((t) => [t.id, t]));

    const tick = () => {
      if (finished) return;
      const elapsedSeconds = (performance.now() - startWall) / 1000;
      const currentTime = Math.min(totalDuration, elapsedSeconds);

      const protectedVideos = new Set<string>();
      const protectedAudios = new Set<string>();
      const protectedImages = new Set<string>();

      // Sync video & audio clip playback with bounded decoder footprint
      for (const clip of project.clips) {
        if (!clip.mediaId || clip.kind === 'color' || clip.kind === 'text') continue;
        const isActive = currentTime >= clip.startTime && currentTime <= clip.startTime + clip.duration;
        const isUpcoming = !isActive && clip.startTime > currentTime && clip.startTime - currentTime <= 1.2;

        if (clip.kind === 'image') {
          if (isActive || isUpcoming) protectedImages.add(clip.mediaId);
          continue;
        }

        const asset = mediaMap.get(clip.mediaId);
        const track = trackMap.get(clip.trackId);
        if (!asset || !track || asset.missing) continue;

        if (isActive || isUpcoming) {
          if (clip.kind === 'video') protectedVideos.add(clip.id);
          else protectedAudios.add(clip.id);
        } else {
          // Do not allocate decoders for distant clips during export
          const existing =
            clip.kind === 'video' ? exportCache.videos.get(clip.id) : exportCache.audios.get(clip.id);
          if (existing && !existing.paused) existing.pause();
          const gain = gainNodes.get(clip.id);
          if (gain) gain.gain.value = 0;
          continue;
        }

        const el =
          clip.kind === 'video'
            ? exportCache.videos.get(clip.id) ||
              getOrCreateVideoElement(exportCache, clip.id, asset, playbackMode, forceOriginal, 'auto')
            : exportCache.audios.get(clip.id) ||
              getOrCreateAudioElement(exportCache, clip.id, asset, 'auto');
        if (!el) continue;
        attachAudioNode(clip.id, el);

        if (isActive) {
          const localTime = currentTime - clip.startTime;
          const targetSource = computeClipSourceTime(clip, localTime);
          if (Math.abs(el.currentTime - targetSource) > 0.22) {
            try {
              el.currentTime = targetSource;
            } catch {
              // ignore seek before ready
            }
          }
          el.playbackRate = Math.max(0.25, Math.min(4, clip.speed));
          const gain = gainNodes.get(clip.id);
          if (gain) {
            gain.gain.value = computeClipEffectiveAudioVolume(clip, track, localTime, anySolo, 1, false);
          }
          const panner = panNodes.get(clip.id);
          if (panner) {
            const panVal = evaluateProperty(clip, 'pan', localTime);
            panner.pan.value = Math.max(-1, Math.min(1, panVal));
          }
          if (!clip.reversed && !clip.freezeFrame && el.paused) {
            el.play().catch(() => undefined);
          }
        } else {
          if (!el.paused) el.pause();
          const gain = gainNodes.get(clip.id);
          if (gain) gain.gain.value = 0;
        }
      }

      evictInactiveDecoders(
        exportCache,
        protectedVideos,
        protectedAudios,
        protectedImages,
        Math.max(2, budget.maxVideos),
        Math.max(2, budget.maxAudios),
        Math.max(12, budget.maxImages)
      );

      renderFrame(ctx, project, currentTime, width, height, exportCache, renderOpts);

      onProgress({
        progress: Math.min(1, currentTime / totalDuration),
        currentTime,
        totalDuration,
        elapsedSeconds,
      });

      if (currentTime >= totalDuration) {
        if (recorder.state !== 'inactive') recorder.stop();
        return;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
  });
}

/**
 * Saves an exported video Blob via native Windows Save dialog + 2 MB chunked
 * streaming IPC write when running inside Tauri, or triggers a standard browser
 * download when running in the web preview.
 */
export async function saveExportBlobDesktop(
  blob: Blob,
  defaultFilename: string,
  extension: string
): Promise<{ path: string; filename: string; native: boolean } | null> {
  if (!isTauriDesktop()) {
    triggerDownload(blob, defaultFilename);
    return { path: defaultFilename, filename: defaultFilename, native: false };
  }
  const targetPath = await pickExportSaveNative(defaultFilename, extension);
  if (!targetPath) return null;
  const savedPath = await saveExportBlobStreaming(blob, targetPath);
  return {
    path: savedPath,
    filename: basenameFromPath(savedPath),
    native: true,
  };
}
