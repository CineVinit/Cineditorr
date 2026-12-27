import { MediaAsset, MediaKind } from '../types/editor';
import { uid } from '../utils/format';
import {
  allowMediaFiles,
  basenameFromPath,
  filePathToAssetUrl,
  getFileSize,
  probeMediaFfprobe,
} from '../desktop/tauriBridge';

export function detectMediaKind(file: File): MediaKind | null {
  const mime = file.type.toLowerCase();
  const name = file.name.toLowerCase();

  if (mime.startsWith('video/') || /\.(mp4|webm|mov|mkv|ogv|avi|m4v)$/.test(name)) {
    return 'video';
  }
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|svg)$/.test(name)) {
    return 'image';
  }
  if (mime.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|aac|flac|opus)$/.test(name)) {
    return 'audio';
  }
  return null;
}

function getMaxWaveformDecodeBytes(): number {
  const mem =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
      : undefined;
  if (typeof mem === 'number' && mem <= 2) return 24 * 1024 * 1024;
  if (typeof mem === 'number' && mem <= 4) return 40 * 1024 * 1024;
  return 65 * 1024 * 1024;
}

async function computeWaveform(file: File, sampleCount: number): Promise<number[]> {
  // Keep decoding memory-safe for low-RAM machines (avoid reading huge raw video files into RAM).
  if (file.size > getMaxWaveformDecodeBytes()) {
    return [];
  }
  let ctx: AudioContext | null = null;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return [];
    const arrayBuffer = await file.arrayBuffer();
    ctx = new AudioCtx();
    // Pass arrayBuffer directly instead of slicing a second full copy in RAM
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    const channelData = audioBuffer.getChannelData(0);
    const blockSize = Math.max(1, Math.floor(channelData.length / sampleCount));
    const peaks: number[] = [];
    let maxPeak = 0.01;
    for (let i = 0; i < sampleCount; i++) {
      const start = i * blockSize;
      const end = Math.min(channelData.length, start + blockSize);
      let peak = 0;
      const stride = Math.max(1, Math.floor((end - start) / 64));
      for (let j = start; j < end; j += stride) {
        const v = Math.abs(channelData[j]);
        if (v > peak) peak = v;
      }
      peaks.push(peak);
      if (peak > maxPeak) maxPeak = peak;
    }
    return peaks.map((p) => Number((p / maxPeak).toFixed(3)));
  } catch {
    return [];
  } finally {
    if (ctx) {
      ctx.close().catch(() => undefined);
    }
  }
}

function captureVideoMetadata(objectUrl: string): Promise<{
  duration: number;
  width: number;
  height: number;
  thumbnailUrl?: string;
  hasAudio: boolean;
}> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.src = objectUrl;

    let settled = false;
    const cleanup = () => {
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.onerror = null;
      video.pause();
      video.removeAttribute('src');
      video.load();
    };

    const timeout = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(new Error('Timed out reading video metadata. The codec may not be supported by this browser.'));
      }
    }, 10000);

    video.onerror = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timeout);
        cleanup();
        reject(new Error('Could not decode this video file. Try MP4 (H.264/AAC) or WebM (VP8/VP9).'));
      }
    };

    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 5;
      const width = video.videoWidth || 1280;
      const height = video.videoHeight || 720;
      // Seek slightly into the clip for a representative thumbnail frame.
      video.currentTime = Math.min(0.4, duration * 0.15);

      video.onseeked = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        let thumbnailUrl: string | undefined;
        try {
          const canvas = document.createElement('canvas');
          const thumbW = 192;
          const thumbH = Math.max(2, Math.round((thumbW * height) / Math.max(1, width)));
          canvas.width = thumbW;
          canvas.height = thumbH;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(video, 0, 0, thumbW, thumbH);
            thumbnailUrl = canvas.toDataURL('image/jpeg', 0.72);
          }
          canvas.width = 0;
          canvas.height = 0;
        } catch {
          thumbnailUrl = undefined;
        }
        const anyVid = video as HTMLVideoElement & {
          mozHasAudio?: boolean;
          webkitAudioDecodedByteCount?: number;
        };
        const hasAudio =
          anyVid.mozHasAudio !== undefined
            ? anyVid.mozHasAudio
            : anyVid.webkitAudioDecodedByteCount !== undefined
              ? anyVid.webkitAudioDecodedByteCount >= 0
              : true;
        cleanup();
        resolve({ duration, width, height, thumbnailUrl, hasAudio });
      };
    };
  });
}

function captureImageMetadata(objectUrl: string): Promise<{
  width: number;
  height: number;
  thumbnailUrl?: string;
}> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const width = img.naturalWidth || 1280;
      const height = img.naturalHeight || 720;
      let thumbnailUrl: string | undefined;
      try {
        const canvas = document.createElement('canvas');
        const thumbW = 192;
        const thumbH = Math.max(2, Math.round((thumbW * height) / Math.max(1, width)));
        canvas.width = thumbW;
        canvas.height = thumbH;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, thumbW, thumbH);
          thumbnailUrl = canvas.toDataURL('image/jpeg', 0.75);
        }
        canvas.width = 0;
        canvas.height = 0;
      } catch {
        thumbnailUrl = undefined;
      }
      img.src = '';
      resolve({ width, height, thumbnailUrl });
    };
    img.onerror = () => {
      img.src = '';
      reject(new Error('Could not decode this image file.'));
    };
    img.src = objectUrl;
  });
}

function captureAudioDuration(objectUrl: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const audio = document.createElement('audio');
    audio.preload = 'metadata';
    audio.src = objectUrl;
    const cleanupAudio = () => {
      audio.onloadedmetadata = null;
      audio.onerror = null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    };
    const timeout = window.setTimeout(() => {
      cleanupAudio();
      reject(new Error('Timed out reading audio file.'));
    }, 8000);
    audio.onloadedmetadata = () => {
      window.clearTimeout(timeout);
      const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 5;
      cleanupAudio();
      resolve(duration);
    };
    audio.onerror = () => {
      window.clearTimeout(timeout);
      cleanupAudio();
      reject(new Error('Could not decode this audio file. Try MP3, WAV, OGG, or M4A.'));
    };
  });
}

export async function importMediaFile(
  file: File,
  folderId: string | null = null,
  waveformSamples = 180
): Promise<MediaAsset> {
  const kind = detectMediaKind(file);
  if (!kind) {
    throw new Error(`Unsupported file type: ${file.name}`);
  }

  const objectUrl = URL.createObjectURL(file);

  try {
    if (kind === 'video') {
      const meta = await captureVideoMetadata(objectUrl);
      const waveform = meta.hasAudio ? await computeWaveform(file, waveformSamples) : [];
      return {
        id: uid('med'),
        name: file.name,
        fileNameHint: file.name,
        kind: 'video',
        fileSize: file.size,
        mimeType: file.type || 'video/mp4',
        duration: meta.duration,
        width: meta.width,
        height: meta.height,
        hasAudio: meta.hasAudio,
        thumbnailUrl: meta.thumbnailUrl,
        waveform,
        folderId,
        objectUrl,
        missing: false,
      };
    }

    if (kind === 'image') {
      const meta = await captureImageMetadata(objectUrl);
      return {
        id: uid('med'),
        name: file.name,
        fileNameHint: file.name,
        kind: 'image',
        fileSize: file.size,
        mimeType: file.type || 'image/png',
        duration: 5,
        width: meta.width,
        height: meta.height,
        hasAudio: false,
        thumbnailUrl: meta.thumbnailUrl,
        folderId,
        objectUrl,
        missing: false,
      };
    }

    // audio
    const duration = await captureAudioDuration(objectUrl);
    const waveform = await computeWaveform(file, waveformSamples);
    return {
      id: uid('med'),
      name: file.name,
      fileNameHint: file.name,
      kind: 'audio',
      fileSize: file.size,
      mimeType: file.type || 'audio/mpeg',
      duration,
      width: 0,
      height: 0,
      hasAudio: true,
      waveform,
      folderId,
      objectUrl,
      missing: false,
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

export function createColorMatteAsset(color: string, name: string, folderId: string | null = null): MediaAsset {
  return {
    id: uid('col'),
    name,
    kind: 'color',
    fileSize: 0,
    mimeType: 'color/matte',
    duration: 5,
    width: 1280,
    height: 720,
    hasAudio: false,
    folderId,
    color,
    missing: false,
  };
}

function detectMediaKindFromName(name: string): MediaKind | null {
  const lower = name.toLowerCase();
  if (/\.(mp4|webm|mov|mkv|ogv|avi|m4v)$/.test(lower)) return 'video';
  if (/\.(png|jpe?g|webp|gif|bmp|svg)$/.test(lower)) return 'image';
  if (/\.(mp3|wav|ogg|m4a|aac|flac|opus)$/.test(lower)) return 'audio';
  return null;
}

function guessMimeType(name: string, kind: MediaKind): string {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  if (kind === 'video') {
    if (ext === 'webm') return 'video/webm';
    if (ext === 'mov') return 'video/quicktime';
    if (ext === 'mkv') return 'video/x-matroska';
    if (ext === 'ogv') return 'video/ogg';
    if (ext === 'avi') return 'video/x-msvideo';
    return 'video/mp4';
  }
  if (kind === 'image') {
    if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
    if (ext === 'webp') return 'image/webp';
    if (ext === 'gif') return 'image/gif';
    if (ext === 'bmp') return 'image/bmp';
    if (ext === 'svg') return 'image/svg+xml';
    return 'image/png';
  }
  if (ext === 'wav') return 'audio/wav';
  if (ext === 'ogg' || ext === 'opus') return 'audio/ogg';
  if (ext === 'm4a') return 'audio/mp4';
  if (ext === 'flac') return 'audio/flac';
  if (ext === 'aac') return 'audio/aac';
  return 'audio/mpeg';
}

/**
 * Imports a local Windows/desktop file straight from disk via Tauri's scoped
 * asset protocol so 4 GB DDR3 machines stream footage from SSD without
 * copying entire videos into browser memory.
 */
export async function importMediaFromPath(
  filePath: string,
  folderId: string | null = null
): Promise<MediaAsset> {
  const fileName = basenameFromPath(filePath);
  const kind = detectMediaKindFromName(fileName);
  if (!kind) {
    throw new Error(`Unsupported file type: ${fileName}`);
  }

  const allowed = await allowMediaFiles([filePath]);
  const resolvedPath = allowed[0] || filePath;
  const [objectUrl, fileSize, probed] = await Promise.all([
    filePathToAssetUrl(resolvedPath),
    getFileSize(resolvedPath),
    probeMediaFfprobe(resolvedPath),
  ]);

  const mimeType = guessMimeType(fileName, kind);

  if (kind === 'video') {
    const meta = await captureVideoMetadata(objectUrl).catch(() => null);
    return {
      id: uid('med'),
      name: fileName,
      fileNameHint: fileName,
      sourcePath: resolvedPath,
      kind: 'video',
      fileSize: probed?.fileSize || fileSize,
      mimeType,
      duration: probed?.duration && probed.duration > 0 ? probed.duration : meta?.duration ?? 5,
      width: probed?.width || meta?.width || 1280,
      height: probed?.height || meta?.height || 720,
      hasAudio: probed ? probed.hasAudio : meta?.hasAudio ?? true,
      thumbnailUrl: meta?.thumbnailUrl,
      waveform: [],
      folderId,
      objectUrl,
      missing: false,
    };
  }

  if (kind === 'image') {
    const meta = await captureImageMetadata(objectUrl);
    return {
      id: uid('med'),
      name: fileName,
      fileNameHint: fileName,
      sourcePath: resolvedPath,
      kind: 'image',
      fileSize: probed?.fileSize || fileSize,
      mimeType,
      duration: 5,
      width: meta.width,
      height: meta.height,
      hasAudio: false,
      thumbnailUrl: meta.thumbnailUrl,
      folderId,
      objectUrl,
      missing: false,
    };
  }

  const audioDuration =
    probed?.duration && probed.duration > 0
      ? probed.duration
      : await captureAudioDuration(objectUrl);
  return {
    id: uid('med'),
    name: fileName,
    fileNameHint: fileName,
    sourcePath: resolvedPath,
    kind: 'audio',
    fileSize: probed?.fileSize || fileSize,
    mimeType,
    duration: audioDuration,
    width: 0,
    height: 0,
    hasAudio: true,
    waveform: [],
    folderId,
    objectUrl,
    missing: false,
  };
}
