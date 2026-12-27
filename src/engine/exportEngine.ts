import {
  ExportAudioBitrateKbps,
  ExportAudioSampleRate,
  ExportQualityPreset,
  ExportScalingMode,
  ExportSettings,
  ExportVideoCodec,
  ProjectData,
  ProxyPlaybackMode,
} from '../types/editor';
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
  abortFfmpegExportNative,
  basenameFromPath,
  beginFfmpegExportNative,
  finishFfmpegExportNative,
  isTauriDesktop,
  NativeFfmpegExportFinishResult,
  pickExportSaveNative,
  saveExportBlobStreaming,
  writeExportAudioTempStreaming,
  writeFfmpegFrameNative,
} from '../desktop/tauriBridge';
import { triggerDownload } from '../utils/zip';

export interface ExportCapabilities {
  supportsMp4: boolean;
  supportsWebm: boolean;
  recommendedMime: string;
  recommendedFormat: 'mp4' | 'webm';
}

export interface QualityPresetSpec {
  id: ExportQualityPreset;
  label: string;
  shortDesc: string;
  /** Bits-per-pixel multiplier relative to baseline 720p30 H.264 */
  factor: number;
}

export const QUALITY_PRESETS: QualityPresetSpec[] = [
  { id: 'very_small', label: 'Very Small File', shortDesc: 'Smallest download size; softer fine detail', factor: 0.35 },
  { id: 'low', label: 'Low', shortDesc: 'Compact draft quality for quick sharing', factor: 0.6 },
  { id: 'medium', label: 'Medium', shortDesc: 'Balanced clarity and file size (recommended)', factor: 1.0 },
  { id: 'high', label: 'High', shortDesc: 'Sharp gradients and fast motion; larger file', factor: 1.75 },
  { id: 'best', label: 'Best Quality', shortDesc: 'Near-master detail; largest file size', factor: 2.8 },
  { id: 'custom', label: 'Custom', shortDesc: 'Manual bitrate control', factor: 1.0 },
];

export const AUDIO_BITRATE_OPTIONS: ExportAudioBitrateKbps[] = [96, 128, 192, 256, 320];
export const AUDIO_SAMPLE_RATE_OPTIONS: ExportAudioSampleRate[] = [44100, 48000];

/**
 * Recommends a realistic video bitrate (Mbps) from resolution, quality preset, and codec.
 * H.265 delivers comparable visual quality at roughly 65% of H.264 bitrate.
 */
export function getRecommendedBitrateMbps(
  preset: ExportQualityPreset,
  height: number,
  fps: number,
  codec: ExportVideoCodec = 'h264'
): number {
  const safeH = Math.max(144, height);
  const baseByHeight =
    safeH <= 144
      ? 0.35
      : safeH <= 240
      ? 0.55
      : safeH <= 360
      ? 1.0
      : safeH <= 480
      ? 1.8
      : safeH <= 720
      ? 3.5
      : safeH <= 1080
      ? 8.0
      : safeH <= 1440
      ? 14.0
      : 28.0;
  const spec = QUALITY_PRESETS.find((p) => p.id === preset) ?? QUALITY_PRESETS[2];
  const fpsFactor = fps > 30 ? fps / 30 : 1;
  const codecFactor = codec === 'h265' ? 0.65 : 1.0;
  const raw = baseByHeight * spec.factor * fpsFactor * codecFactor;
  return Math.max(0.25, Math.min(60, Math.round(raw * 2) / 2));
}

export function estimateExportBytes(
  durationSec: number,
  videoBitrateMbps: number,
  audioBitrateKbps: number
): number {
  const safeDur = Math.max(0, durationSec);
  const totalBps = Math.max(0.1, videoBitrateMbps) * 1_000_000 + Math.max(32, audioBitrateKbps) * 1_000;
  return Math.round((totalBps * safeDur) / 8);
}

/**
 * Client-side filename validator mirroring the Rust Windows safety rules.
 */
export function validateClientExportFilename(
  raw: string,
  ext: 'mp4' | 'webm'
): { valid: boolean; normalized: string; error: string | null } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, normalized: '', error: 'Output filename cannot be empty.' };
  }
  if (/[\\/]/.test(trimmed) || trimmed.includes('..')) {
    return {
      valid: false,
      normalized: trimmed,
      error: "Filename must not contain path separators or '..'.",
    };
  }
  if (/[<>:"|?*\x00-\x1f]/.test(trimmed)) {
    return {
      valid: false,
      normalized: trimmed,
      error: 'Filename contains invalid Windows characters (< > : " / \\ | ? *).',
    };
  }
  if (trimmed.endsWith('.') || trimmed.endsWith(' ')) {
    return {
      valid: false,
      normalized: trimmed,
      error: 'Filename cannot end with a dot or space.',
    };
  }
  const suffix = `.${ext}`;
  const normalized = trimmed.toLowerCase().endsWith(suffix) ? trimmed : `${trimmed}${suffix}`;
  const stem = normalized.slice(0, normalized.length - suffix.length).toUpperCase();
  const reserved = new Set([
    'CON', 'PRN', 'AUX', 'NUL',
    'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
    'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
  ]);
  if (!stem || reserved.has(stem)) {
    return {
      valid: false,
      normalized,
      error: 'Filename uses an empty or reserved Windows device name.',
    };
  }
  if (normalized.length > 180) {
    return {
      valid: false,
      normalized,
      error: 'Filename is too long (maximum 180 characters).',
    };
  }
  return { valid: true, normalized, error: null };
}

/**
 * Returns the maximum natural height among timeline video/image sources so
 * the Export UI can warn against unnecessary upscaling.
 */
export function computeMaxSourceHeight(project: ProjectData): number {
  const usedIds = new Set<string>();
  for (const clip of project.clips) {
    if (clip.mediaId && (clip.kind === 'video' || clip.kind === 'image')) {
      usedIds.add(clip.mediaId);
    }
  }
  let maxH = 0;
  for (const asset of project.media) {
    if (usedIds.has(asset.id) && asset.height && asset.height > maxH) {
      maxH = asset.height;
    }
  }
  return maxH;
}

export function detectExportCapabilities(): ExportCapabilities {
  if (typeof MediaRecorder === 'undefined') {
    return {
      supportsMp4: false,
      supportsWebm: false,
      recommendedMime: '',
      recommendedFormat: 'mp4',
    };
  }
  const mp4Candidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=h264',
    'video/mp4',
  ];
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
  etaSeconds: number | null;
  stage: string;
  framesRendered: number;
  totalFrames: number;
  encoderUsed?: string;
}

export interface ExportResult {
  blob: Blob;
  extension: string;
  mimeType: string;
  requestedWidth: number;
  requestedHeight: number;
  ffmpegScaleFilter: string;
}

export interface NativeExportResult {
  path: string;
  fileName: string;
  fileSize: number;
  requestedWidth: number;
  requestedHeight: number;
  verifiedWidth: number | null;
  verifiedHeight: number | null;
  duration: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  encoderUsed: string;
  framesWritten: number;
  warnings: string[];
  fellBackToSoftware: boolean;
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

function encodeAudioBufferToWavBlob(buffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, Math.max(1, buffer.numberOfChannels));
  const sampleRate = buffer.sampleRate;
  const numFrames = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let c = 0; c < numChannels; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

/**
 * Mixes all audible timeline clips deterministically using OfflineAudioContext so
 * exported MP4 audio matches the exact timeline sync, fades, keyframes, mute/solo, and pan.
 */
async function mixTimelineAudioOffline(
  project: ProjectData,
  sampleRate: ExportAudioSampleRate,
  totalDuration: number,
  signal: AbortSignal
): Promise<{ wavBlob: Blob | null; warnings: string[] }> {
  const warnings: string[] = [];
  const trackMap = new Map(project.tracks.map((t) => [t.id, t]));
  const mediaMap = new Map(project.media.map((m) => [m.id, m]));
  const anySolo = project.tracks.some((t) => t.solo);

  const candidateClips = project.clips.filter((clip) => {
    if (!clip.mediaId || (clip.kind !== 'audio' && clip.kind !== 'video')) return false;
    const track = trackMap.get(clip.trackId);
    const asset = mediaMap.get(clip.mediaId);
    if (!track || !asset || asset.missing) return false;
    if (track.muted || clip.muted) return false;
    if (anySolo && !track.solo) return false;
    if (clip.kind === 'video' && asset.hasAudio === false) return false;
    return clip.duration > 0.01;
  });

  if (candidateClips.length === 0) {
    return { wavBlob: null, warnings };
  }

  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  if (!OfflineCtx) {
    warnings.push('OfflineAudioContext unavailable — exported video will be silent.');
    return { wavBlob: null, warnings };
  }

  const totalSamples = Math.max(1, Math.ceil(totalDuration * sampleRate));
  const offline = new OfflineCtx(2, totalSamples, sampleRate);
  const decodedCache = new Map<string, AudioBuffer | null>();
  let scheduledCount = 0;

  for (const clip of candidateClips) {
    if (signal.aborted) throw new Error('Export canceled by user.');
    const track = trackMap.get(clip.trackId)!;
    const asset = mediaMap.get(clip.mediaId!)!;
    const srcUrl = asset.objectUrl || asset.proxy?.objectUrl;
    if (!srcUrl) continue;

    let decoded = decodedCache.get(asset.id);
    if (decoded === undefined) {
      try {
        const res = await fetch(srcUrl, { signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const arrayBuf = await res.arrayBuffer();
        decoded = await offline.decodeAudioData(arrayBuf);
      } catch {
        decoded = null;
        if (clip.kind === 'audio') {
          warnings.push(`Skipped undecodable audio clip "${clip.name}".`);
        }
      }
      decodedCache.set(asset.id, decoded);
    }
    if (!decoded) continue;

    const src = offline.createBufferSource();
    src.buffer = decoded;
    const speed = Math.max(0.25, Math.min(4, clip.speed || 1));
    src.playbackRate.value = speed;

    const gain = offline.createGain();
    // Sample volume curve (handles fades + volume keyframes cleanly)
    const steps = Math.max(2, Math.min(48, Math.ceil(clip.duration * 8)));
    for (let s = 0; s <= steps; s++) {
      const localT = (clip.duration * s) / steps;
      const v = computeClipEffectiveAudioVolume(clip, track, localT, anySolo, 1, false);
      const timelineT = Math.max(0, clip.startTime + localT);
      if (s === 0) gain.gain.setValueAtTime(v, timelineT);
      else gain.gain.linearRampToValueAtTime(v, timelineT);
    }

    if (typeof offline.createStereoPanner === 'function') {
      const panner = offline.createStereoPanner();
      const panSteps = Math.max(2, Math.min(24, Math.ceil(clip.duration * 4)));
      for (let s = 0; s <= panSteps; s++) {
        const localT = (clip.duration * s) / panSteps;
        const panVal = Math.max(-1, Math.min(1, evaluateProperty(clip, 'pan', localT)));
        const timelineT = Math.max(0, clip.startTime + localT);
        if (s === 0) panner.pan.setValueAtTime(panVal, timelineT);
        else panner.pan.linearRampToValueAtTime(panVal, timelineT);
      }
      src.connect(panner);
      panner.connect(gain);
    } else {
      src.connect(gain);
    }
    gain.connect(offline.destination);

    const safeOffset = Math.max(0, Math.min(decoded.duration - 0.01, clip.sourceStart || 0));
    const maxPlayable = Math.max(0.01, (decoded.duration - safeOffset) / speed);
    const playDur = Math.min(clip.duration, maxPlayable);
    try {
      src.start(Math.max(0, clip.startTime), safeOffset, playDur * speed);
      scheduledCount++;
    } catch {
      // skip invalid start range
    }
  }

  decodedCache.clear();
  if (scheduledCount === 0) {
    return { wavBlob: null, warnings };
  }
  const rendered = await offline.startRendering();
  return { wavBlob: encodeAudioBufferToWavBlob(rendered), warnings };
}

/**
 * CapRocket-inspired Audio-Only Export: mixes all active video & audio tracks
 * offline into a clean 16-bit PCM stereo WAV file.
 */
export async function exportTimelineAudioOnlyWav(
  project: ProjectData,
  sampleRate: ExportAudioSampleRate = 48000,
  signal?: AbortSignal
): Promise<{ blob: Blob; filename: string; warnings: string[] }> {
  const duration = getProjectDuration(project);
  if (duration <= 0.05) {
    throw new Error('Timeline is empty. Add audio or video clips before exporting audio.');
  }
  const ac = new AbortController();
  const { wavBlob, warnings } = await mixTimelineAudioOffline(
    project,
    sampleRate,
    duration,
    signal ?? ac.signal
  );
  if (!wavBlob) {
    throw new Error('No audible clips were found on the timeline to export.');
  }
  const safeName = (project.name || 'cineeditor-audio')
    .replace(/[<>:"/\\|?*]+/g, '-')
    .trim();
  return {
    blob: wavBlob,
    filename: `${safeName || 'cineeditor-audio'}.wav`,
    warnings,
  };
}

function waitForVideoSeek(video: HTMLVideoElement, targetSec: number, timeoutMs = 1500): Promise<void> {
  return new Promise((resolve) => {
    const safeTarget = Math.max(
      0,
      Number.isFinite(video.duration) && video.duration > 0
        ? Math.min(video.duration - 0.01, targetSec)
        : targetSec
    );

    const needsLoad = video.readyState < 2;
    const needsSeek = Math.abs(video.currentTime - safeTarget) > 0.018;
    if (!needsLoad && !needsSeek) {
      resolve();
      return;
    }

    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeEventListener('seeked', done);
      video.removeEventListener('loadeddata', onLoaded);
      video.removeEventListener('error', done);
      resolve();
    };
    const onLoaded = () => {
      if (Math.abs(video.currentTime - safeTarget) > 0.018) {
        try {
          video.currentTime = safeTarget;
        } catch {
          done();
        }
      } else {
        done();
      }
    };
    const timer = window.setTimeout(done, timeoutMs);
    video.addEventListener('seeked', done, { once: true });
    video.addEventListener('error', done, { once: true });
    if (needsLoad) {
      video.addEventListener('loadeddata', onLoaded, { once: true });
    }
    try {
      video.currentTime = safeTarget;
    } catch {
      done();
    }
  });
}

function waitForImageLoad(img: HTMLImageElement, timeoutMs = 1500): Promise<void> {
  if (img.complete && img.naturalWidth > 0) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      img.removeEventListener('load', done);
      img.removeEventListener('error', done);
      resolve();
    };
    const timer = window.setTimeout(done, timeoutMs);
    img.addEventListener('load', done, { once: true });
    img.addEventListener('error', done, { once: true });
  });
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0));
}

/**
 * Genuine native Tauri + FFmpeg MP4/WebM export pipeline:
 *  1. Mixes exact timeline audio offline to a temporary 16-bit PCM WAV file.
 *  2. Spawns FFmpeg accepting raw RGBA frames on stdin with `-movflags +faststart`.
 *  3. Steps frame-by-frame deterministically (zero dropped frames, exact A/V sync).
 *  4. Streams every frame directly to FFmpeg via binary IPC (never grows RAM).
 *  5. Finalizes atomically and verifies output dimensions/codecs via ffprobe.
 */
export async function exportTimelineNativeFfmpeg(
  project: ProjectData,
  settings: ExportSettings,
  outputPath: string,
  onProgress: (p: ExportProgress) => void,
  signal: AbortSignal
): Promise<NativeExportResult> {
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

  const startWall = performance.now();
  const totalFrames = Math.max(1, Math.round(totalDuration * settings.fps));
  const audioSampleRate: ExportAudioSampleRate = settings.audioSampleRate ?? 48000;
  const audioBitrateKbps: ExportAudioBitrateKbps = settings.audioBitrateKbps ?? 128;
  const videoCodec: ExportVideoCodec = settings.videoCodec ?? 'h264';
  const encoderPref = settings.encoderPreference ?? 'auto';
  const lowEndMode = settings.lowEndMode ?? (detectDeviceMemoryGB() ?? 4) <= 4;

  const report = (
    progress: number,
    stage: string,
    framesRendered: number,
    currentTime: number,
    encoderUsed?: string
  ) => {
    const elapsedSeconds = (performance.now() - startWall) / 1000;
    let etaSeconds: number | null = null;
    if (framesRendered >= 3 && totalFrames > framesRendered && elapsedSeconds > 0.5) {
      const rate = framesRendered / elapsedSeconds;
      if (rate > 0) etaSeconds = Math.max(0, (totalFrames - framesRendered) / rate);
    }
    onProgress({
      progress: Math.max(0, Math.min(1, progress)),
      currentTime,
      totalDuration,
      elapsedSeconds,
      etaSeconds,
      stage,
      framesRendered,
      totalFrames,
      encoderUsed,
    });
  };

  // Stage 1: Mix timeline audio offline into a compact PCM WAV temp file on disk
  report(0.02, 'Mixing timeline audio track...', 0, 0);
  const { wavBlob, warnings } = await mixTimelineAudioOffline(
    project,
    audioSampleRate,
    totalDuration,
    signal
  );

  let audioTempPath: string | null = null;
  if (wavBlob) {
    if (signal.aborted) throw new Error('Export canceled by user.');
    report(0.06, 'Buffering mixed audio stream to disk...', 0, 0);
    audioTempPath = await writeExportAudioTempStreaming(wavBlob);
  }

  const runAttempt = async (
    prefOverride: 'auto' | 'hardware' | 'software'
  ): Promise<{ result: NativeFfmpegExportFinishResult; encoderUsed: string }> => {
    if (signal.aborted) throw new Error('Export canceled by user.');

    report(0.08, 'Starting native FFmpeg encoder...', 0, 0);
    const startRes = await beginFfmpegExportNative({
      outputPath,
      width,
      height,
      fps: settings.fps,
      format: settings.format,
      videoCodec,
      encoderPreference: prefOverride,
      bitrateKbps: Math.max(200, Math.round(settings.bitrateMbps * 1000)),
      audioSampleRate,
      audioBitrateKbps,
      audioTempPath,
      durationSec: totalDuration,
      lowEndMode,
    });

    const exportCache = createMediaElementCache();
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
    if (!ctx) {
      disposeMediaElementCache(exportCache);
      canvas.width = 0;
      canvas.height = 0;
      await abortFfmpegExportNative(startRes.sessionId);
      throw new Error(`Could not allocate ${width}×${height} export canvas.`);
    }

    const budget = performanceManager.getBudget();
    const forceOriginal = settings.exportMode !== 'proxy';
    const playbackMode: ProxyPlaybackMode = forceOriginal ? 'original' : 'proxy';
    const scalingMode: ExportScalingMode = settings.scalingMode ?? 'fit';
    const mediaMap = new Map(project.media.map((m) => [m.id, m]));
    const renderTracks = project.tracks.filter((t) => t.kind !== 'audio' && t.visible).reverse();
    const renderOpts = {
      forceOriginal,
      playbackMode,
      scalingMode,
      lowPerfPlayback: false,
      chromaMaxDim: Math.min(width, Math.max(budget.chromaMaxDim, lowEndMode ? 480 : 720)),
      mediaMap,
      renderTracks,
    };

    const maxVideos = lowEndMode ? 2 : Math.max(2, budget.maxVideos);
    const maxImages = lowEndMode ? 8 : Math.max(12, budget.maxImages);
    let aborted = false;

    try {
      for (let frame = 0; frame < totalFrames; frame++) {
        if (signal.aborted) {
          aborted = true;
          throw new Error('Export canceled by user.');
        }

        const currentTime = Math.min(totalDuration, frame / settings.fps);
        const protectedVideos = new Set<string>();
        const protectedAudios = new Set<string>();
        const protectedImages = new Set<string>();
        const seekTasks: Promise<void>[] = [];

        for (const clip of project.clips) {
          if (!clip.mediaId || clip.kind === 'color' || clip.kind === 'text') continue;
          const isActive =
            currentTime >= clip.startTime && currentTime < clip.startTime + clip.duration + 0.001;
          if (!isActive) continue;

          const asset = mediaMap.get(clip.mediaId);
          if (!asset || asset.missing) continue;

          if (clip.kind === 'image') {
            protectedImages.add(clip.mediaId);
            const existingImg = exportCache.images.get(clip.mediaId);
            if (existingImg && !existingImg.complete) {
              seekTasks.push(waitForImageLoad(existingImg));
            }
            continue;
          }

          if (clip.kind === 'video') {
            protectedVideos.add(clip.id);
            const el =
              exportCache.videos.get(clip.id) ||
              getOrCreateVideoElement(exportCache, clip.id, asset, playbackMode, forceOriginal, 'auto');
            if (el) {
              if (!el.paused) el.pause();
              el.muted = true;
              const localTime = Math.max(0, currentTime - clip.startTime);
              const targetSource = computeClipSourceTime(clip, localTime);
              seekTasks.push(waitForVideoSeek(el, targetSource, lowEndMode ? 1200 : 1800));
            }
          }
        }

        if (seekTasks.length > 0) {
          await Promise.all(seekTasks);
        }

        renderFrame(ctx, project, currentTime, width, height, exportCache, renderOpts);
        const imageData = ctx.getImageData(0, 0, width, height);
        await writeFfmpegFrameNative(startRes.sessionId, imageData.data);

        // Keep decoder cache bounded so 4 GB RAM machines never accumulate video frames
        if (frame % (lowEndMode ? 4 : 12) === 0) {
          evictInactiveDecoders(
            exportCache,
            protectedVideos,
            protectedAudios,
            protectedImages,
            maxVideos,
            1,
            maxImages
          );
        }

        const pct = 0.08 + 0.87 * ((frame + 1) / totalFrames);
        report(
          pct,
          `Encoding frame ${frame + 1} of ${totalFrames}...`,
          frame + 1,
          currentTime,
          startRes.encoderUsed
        );

        // Yield regularly so Cancel Export and progress UI remain responsive on Celeron N3150
        if (lowEndMode || frame % 2 === 0) {
          await yieldToEventLoop();
        }
      }

      report(0.96, 'Finalizing MP4 container & verifying metadata...', totalFrames, totalDuration, startRes.encoderUsed);
      const finished = await finishFfmpegExportNative(startRes.sessionId);
      return { result: finished, encoderUsed: startRes.encoderUsed };
    } catch (err) {
      if (aborted || signal.aborted) {
        await abortFfmpegExportNative(startRes.sessionId);
      } else {
        await abortFfmpegExportNative(startRes.sessionId);
      }
      throw err;
    } finally {
      disposeMediaElementCache(exportCache);
      canvas.width = 0;
      canvas.height = 0;
    }
  };

  let fellBackToSoftware = false;
  let finalAttempt: { result: NativeFfmpegExportFinishResult; encoderUsed: string };

  try {
    finalAttempt = await runAttempt(encoderPref);
  } catch (err) {
    if (signal.aborted) throw err;
    // Automatic safe software fallback if Auto mode picked a hardware encoder that failed on GPU driver
    if (encoderPref === 'auto' && settings.format === 'mp4') {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.toLowerCase().includes('canceled') && !msg.toLowerCase().includes('libx264') && !msg.toLowerCase().includes('libx265')) {
        warnings.push('Hardware encoder failed to initialize; completed using software fallback.');
        fellBackToSoftware = true;
        finalAttempt = await runAttempt('software');
      } else {
        throw err;
      }
    } else {
      throw err;
    }
  }

  report(1, 'Export completed', totalFrames, totalDuration, finalAttempt.encoderUsed);
  const f = finalAttempt.result;
  return {
    path: f.path,
    fileName: f.fileName,
    fileSize: f.fileSize,
    requestedWidth: width,
    requestedHeight: height,
    verifiedWidth: f.width,
    verifiedHeight: f.height,
    duration: f.duration,
    videoCodec: f.videoCodec,
    audioCodec: f.audioCodec,
    encoderUsed: f.encoderUsed,
    framesWritten: f.framesWritten,
    warnings,
    fellBackToSoftware,
  };
}

/**
 * Browser/web-preview fallback exporter (MediaRecorder).
 * On Windows desktop inside Tauri, ExportModal uses `exportTimelineNativeFfmpeg` instead.
 */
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
  const totalFrames = Math.max(1, Math.round(totalDuration * settings.fps));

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
      audioCtx = new AudioCtx({ sampleRate: settings.audioSampleRate ?? 48000 });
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
    canvas.width = 0;
    canvas.height = 0;
  };

  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, {
      mimeType: desiredMime,
      videoBitsPerSecond: Math.max(250_000, Math.round(settings.bitrateMbps * 1_000_000)),
      audioBitsPerSecond: (settings.audioBitrateKbps ?? 128) * 1000,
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

      const pct = Math.min(1, currentTime / totalDuration);
      onProgress({
        progress: pct,
        currentTime,
        totalDuration,
        elapsedSeconds,
        etaSeconds: Math.max(0, totalDuration - currentTime),
        stage: `Recording preview (${actualExt.toUpperCase()})...`,
        framesRendered: Math.round(pct * totalFrames),
        totalFrames,
        encoderUsed: `Browser MediaRecorder (${actualExt.toUpperCase()})`,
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
