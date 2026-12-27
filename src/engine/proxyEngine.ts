import { MediaAsset, ProxyCodec, ProxyPlaybackMode } from '../types/editor';
import {
  buildProxyCacheKey,
  buildSourceFingerprint,
  saveProxyBlob,
} from './proxyCache';

export const PROXY_PRESETS: { height: number; label: string; desc: string }[] = [
  { height: 144, label: '144p', desc: 'Extreme Low (2 GB RAM / old CPU)' },
  { height: 240, label: '240p', desc: 'Very Low (Recommended for 2 GB RAM)' },
  { height: 360, label: '360p', desc: 'Low (Recommended for 4 GB RAM)' },
  { height: 480, label: '480p', desc: 'Balanced (8 GB+ RAM)' },
  { height: 720, label: '720p', desc: 'High Proxy Quality (4K sources)' },
];

export function getRecommendedProxyHeightByRam(): number {
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  if (typeof mem === 'number') {
    if (mem <= 2) return 240;
    if (mem <= 4) return 360;
    return 480;
  }
  return 360;
}

export interface ProxyRecommendation {
  recommended: boolean;
  reason: string;
  suggestedHeight: number;
}

export function estimateProxyBenefit(asset: MediaAsset): ProxyRecommendation {
  const suggestedHeight = getRecommendedProxyHeightByRam();
  if (asset.kind !== 'video') {
    return { recommended: false, reason: 'Proxies apply to video clips.', suggestedHeight };
  }
  const maxDim = Math.max(asset.width || 0, asset.height || 0);
  const mb = asset.fileSize / (1024 * 1024);

  if (maxDim >= 3840 || asset.height >= 2160) {
    return {
      recommended: true,
      reason: `4K footage (${asset.width}×${asset.height}) benefits strongly from a ${suggestedHeight}p proxy.`,
      suggestedHeight,
    };
  }
  if (maxDim >= 1920 || asset.height >= 1080) {
    return {
      recommended: true,
      reason: `1080p HD footage (${asset.width}×${asset.height}) edits smoother with a ${suggestedHeight}p proxy on low-RAM PCs.`,
      suggestedHeight,
    };
  }
  if (asset.height >= 720 || mb > 40) {
    return {
      recommended: true,
      reason: `${asset.height}p / ${mb.toFixed(0)} MB source may stutter on 2–4 GB systems; proxy recommended.`,
      suggestedHeight: Math.min(suggestedHeight, 360),
    };
  }
  return {
    recommended: false,
    reason: 'Already low resolution; proxy is optional.',
    suggestedHeight: Math.max(144, Math.min(suggestedHeight, asset.height || 240)),
  };
}

/**
 * Selects the exact playback URL based on Original / Proxy / Automatic mode.
 * Never mutates or overwrites original media URLs.
 */
export function resolvePlaybackUrl(
  asset: MediaAsset,
  mode: ProxyPlaybackMode,
  forceOriginal = false
): { url: string | undefined; usingProxy: boolean } {
  if (forceOriginal || mode === 'original') {
    return { url: asset.objectUrl, usingProxy: false };
  }
  const hasReadyProxy =
    asset.proxy?.status === 'ready' && Boolean(asset.proxy.objectUrl);

  if (mode === 'proxy') {
    if (hasReadyProxy) {
      return { url: asset.proxy!.objectUrl, usingProxy: true };
    }
    return { url: asset.objectUrl, usingProxy: false };
  }

  // Automatic mode: prefer proxy for 720p+ video sources whenever a valid proxy is ready
  if (hasReadyProxy && (asset.height >= 720 || asset.width >= 1280 || asset.fileSize > 25 * 1024 * 1024)) {
    return { url: asset.proxy!.objectUrl, usingProxy: true };
  }
  if (hasReadyProxy) {
    return { url: asset.proxy!.objectUrl, usingProxy: true };
  }
  return { url: asset.objectUrl, usingProxy: false };
}

function chooseProxyMime(codec: ProxyCodec): string {
  if (typeof MediaRecorder === 'undefined') return 'video/webm';
  const map: Record<ProxyCodec, string[]> = {
    vp8: ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp8', 'video/webm'],
    vp9: ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp9', 'video/webm'],
    h264: ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=h264', 'video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm'],
  };
  return (
    map[codec].find((m) => MediaRecorder.isTypeSupported(m)) ||
    ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find((m) =>
      MediaRecorder.isTypeSupported(m)
    ) ||
    'video/webm'
  );
}

function targetBitrateForHeight(height: number): number {
  if (height <= 144) return 280_000;
  if (height <= 240) return 450_000;
  if (height <= 360) return 750_000;
  if (height <= 480) return 1_200_000;
  return 2_200_000;
}

export interface ProxyGenerationResult {
  cacheKey: string;
  sourceFingerprint: string;
  blob: Blob;
  objectUrl: string;
  width: number;
  height: number;
  codec: string;
  fileSize: number;
  storageLocation: string;
}

export interface ProxyGenerationOptions {
  targetHeight: number;
  codec: ProxyCodec;
  storageLocation: string;
  shouldPause?: () => boolean;
}

/**
 * Generates a real downscaled proxy video file from an imported MediaAsset
 * using an offscreen video + canvas + MediaRecorder pipeline, saving it to IndexedDB.
 * Preserves exact aspect ratio, duration, and audio synchronization without altering original files.
 */
export async function generateProxyVideo(
  asset: MediaAsset,
  options: ProxyGenerationOptions,
  onProgress: (pct: number) => void,
  signal: AbortSignal
): Promise<ProxyGenerationResult> {
  if (!asset.objectUrl || asset.missing) {
    throw new Error(`Original media "${asset.name}" is missing. Relink it first.`);
  }
  if (asset.kind !== 'video') {
    throw new Error('Proxy generation is only supported for video clips.');
  }
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('MediaRecorder is unavailable in this browser.');
  }

  const targetH = Math.max(144, Math.min(1080, Math.round(options.targetHeight / 2) * 2));
  const srcW = asset.width || 1280;
  const srcH = asset.height || 720;
  const aspect = Math.max(0.1, srcW / Math.max(1, srcH));
  const proxyH = Math.min(targetH, srcH > 0 ? Math.max(144, Math.round(srcH / 2) * 2) : targetH);
  const proxyW = Math.max(160, Math.round((proxyH * aspect) / 2) * 2);

  const mimeType = chooseProxyMime(options.codec);
  const video = document.createElement('video');
  video.src = asset.objectUrl;
  video.crossOrigin = 'anonymous';
  video.playsInline = true;
  video.disablePictureInPicture = true;
  video.disableRemotePlayback = true;
  video.preload = 'auto';

  await new Promise<void>((resolve, reject) => {
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(new Error(`Could not decode "${asset.name}" for proxy creation.`));
    };
    const onAbort = () => {
      cleanup();
      reject(new Error('Proxy generation canceled.'));
    };
    const cleanup = () => {
      video.removeEventListener('loadeddata', onLoaded);
      video.removeEventListener('error', onErr);
      signal.removeEventListener('abort', onAbort);
    };
    if (signal.aborted) return onAbort();
    video.addEventListener('loadeddata', onLoaded);
    video.addEventListener('error', onErr);
    signal.addEventListener('abort', onAbort, { once: true });
  });

  const canvas = document.createElement('canvas');
  canvas.width = proxyW;
  canvas.height = proxyH;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    canvas.width = 0;
    canvas.height = 0;
    video.removeAttribute('src');
    video.load();
    throw new Error('Could not create canvas context for proxy encoding.');
  }

  const fps = 24;
  const stream = canvas.captureStream(fps);

  let audioCtx: AudioContext | null = null;
  let audioDest: MediaStreamAudioDestinationNode | null = null;
  if (asset.hasAudio) {
    try {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AC) {
        audioCtx = new AC();
        if (audioCtx.state === 'suspended') await audioCtx.resume();
        audioDest = audioCtx.createMediaStreamDestination();
        const srcNode = audioCtx.createMediaElementSource(video);
        srcNode.connect(audioDest);
        const [aTrack] = audioDest.stream.getAudioTracks();
        if (aTrack) stream.addTrack(aTrack);
      }
    } catch {
      audioCtx = null;
    }
  }

  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: targetBitrateForHeight(proxyH),
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const cleanupAll = () => {
    video.pause();
    video.removeAttribute('src');
    video.load();
    canvas.width = 0;
    canvas.height = 0;
    stream.getTracks().forEach((t) => t.stop());
    if (audioCtx) audioCtx.close().catch(() => undefined);
  };

  const duration = Math.max(0.1, video.duration || asset.duration || 1);

  const blob = await new Promise<Blob>((resolve, reject) => {
    let rafId = 0;
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cancelAnimationFrame(rafId);
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch {
        // ignore
      }
      cleanupAll();
      reject(err);
    };

    const onAbort = () => fail(new Error('Proxy generation canceled.'));
    signal.addEventListener('abort', onAbort, { once: true });

    recorder.onerror = () => fail(new Error('MediaRecorder failed while building proxy.'));
    recorder.onstop = () => {
      if (settled) return;
      settled = true;
      cancelAnimationFrame(rafId);
      signal.removeEventListener('abort', onAbort);
      cleanupAll();
      resolve(new Blob(chunks, { type: mimeType }));
    };

    // Draw initial frame & start muted encoding stream
    ctx.drawImage(video, 0, 0, proxyW, proxyH);
    video.currentTime = 0;
    video.muted = !asset.hasAudio;
    recorder.start(300);
    video.play().catch((err) => fail(err instanceof Error ? err : new Error('Playback blocked during proxy creation.')));

    const tick = () => {
      if (settled) return;
      const pausedByApp = options.shouldPause?.() ?? false;
      if (pausedByApp) {
        if (!video.paused) video.pause();
        if (recorder.state === 'recording') {
          try {
            recorder.pause();
          } catch {
            // ignore
          }
        }
        rafId = requestAnimationFrame(tick);
        return;
      } else {
        if (recorder.state === 'paused') {
          try {
            recorder.resume();
          } catch {
            // ignore
          }
        }
        if (video.paused && !video.ended) {
          video.play().catch(() => undefined);
        }
      }

      ctx.drawImage(video, 0, 0, proxyW, proxyH);
      const pct = Math.min(0.99, video.currentTime / duration);
      onProgress(pct);

      if (video.ended || video.currentTime >= duration - 0.05) {
        onProgress(1);
        if (recorder.state !== 'inactive') recorder.stop();
        return;
      }

      rafId = requestAnimationFrame(tick);
    };

    video.addEventListener('ended', () => {
      if (!settled) {
        onProgress(1);
        if (recorder.state !== 'inactive') recorder.stop();
      }
    }, { once: true });

    rafId = requestAnimationFrame(tick);
  });

  const sourceFingerprint = buildSourceFingerprint(asset);
  const cacheKey = buildProxyCacheKey(asset.id, sourceFingerprint, proxyH, options.codec);
  const storageLocation = `IndexedDB://cineeditor-proxy-cache/${cacheKey}`;

  await saveProxyBlob({
    cacheKey,
    mediaId: asset.id,
    sourceFingerprint,
    blob,
    width: proxyW,
    height: proxyH,
    codec: mimeType,
    fileSize: blob.size,
    createdAt: new Date().toISOString(),
    lastAccessed: Date.now(),
  });

  const objectUrl = URL.createObjectURL(blob);
  return {
    cacheKey,
    sourceFingerprint,
    blob,
    objectUrl,
    width: proxyW,
    height: proxyH,
    codec: mimeType,
    fileSize: blob.size,
    storageLocation,
  };
}
