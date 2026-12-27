import { MediaAsset, ProjectData } from '../types/editor';
import { getDimensionsForAspect, uid } from '../utils/format';
import { createMediaElementCache, disposeMediaElementCache, renderFrame } from './renderer';
import { buildZipBlob, triggerDownload, ZipBinaryEntry } from '../utils/zip';
import {
  extractFrameFfmpeg,
  isTauriDesktop,
  pickFolderNative,
  pickImageSaveNative,
  saveBinaryFileNative,
} from '../desktop/tauriBridge';

export type FrameImageFormat = 'png' | 'jpeg' | 'bmp' | 'webp';

export interface FrameExportOptions {
  format: FrameImageFormat;
  quality: number; // 1..100 (JPEG / WebP)
  preserveOriginal: boolean;
  customWidth?: number;
  customHeight?: number;
  transparentBg?: boolean; // Applies when rendering composite preview with PNG/WebP
}

export interface CapturedFrameItem {
  id: string;
  label: string;
  sourceName: string;
  sourceMediaId?: string;
  timestamp: number; // seconds
  width: number;
  height: number;
  previewUrl: string; // lightweight JPEG dataURL (~320px wide)
  fullBlob?: Blob; // full-resolution PNG/encoded blob kept bounded in memory
  fileSize: number;
  capturedAt: string;
  sourceMode: 'original' | 'composite';
}

export const MAX_CAPTURED_FRAMES_MEMORY = 16;

let cachedWebpSupport: boolean | null = null;
export function supportsWebpEncode(): boolean {
  if (cachedWebpSupport !== null) return cachedWebpSupport;
  if (typeof document === 'undefined') return false;
  try {
    const c = document.createElement('canvas');
    c.width = 4;
    c.height = 4;
    const url = c.toDataURL('image/webp');
    cachedWebpSupport = url.startsWith('data:image/webp');
  } catch {
    cachedWebpSupport = false;
  }
  return cachedWebpSupport;
}

/**
 * Pure TypeScript uncompressed 24-bit Windows BMP encoder (BITMAPINFOHEADER,
 * bottom-up BGR rows padded to 4-byte boundaries) so BMP export genuinely works
 * in every browser and WebView2 regardless of native `canvas.toBlob` support.
 */
export function encodeImageDataToBmpBlob(imageData: ImageData): Blob {
  const { width, height, data } = imageData;
  const rowStride = Math.ceil((width * 3) / 4) * 4;
  const pixelBytes = rowStride * height;
  const headerSize = 14 + 40;
  const fileSize = headerSize + pixelBytes;

  const buffer = new ArrayBuffer(fileSize);
  const view = new DataView(buffer);
  const out = new Uint8Array(buffer);

  // BITMAPFILEHEADER (14 bytes)
  view.setUint8(0, 0x42); // 'B'
  view.setUint8(1, 0x4d); // 'M'
  view.setUint32(2, fileSize, true);
  view.setUint32(6, 0, true);
  view.setUint32(10, headerSize, true);

  // BITMAPINFOHEADER (40 bytes)
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true); // positive = bottom-up
  view.setUint16(26, 1, true); // planes
  view.setUint16(28, 24, true); // bpp
  view.setUint32(30, 0, true); // BI_RGB uncompressed
  view.setUint32(34, pixelBytes, true);
  view.setInt32(38, 2835, true); // 72 DPI
  view.setInt32(42, 2835, true);
  view.setUint32(46, 0, true);
  view.setUint32(50, 0, true);

  for (let y = 0; y < height; y++) {
    const srcRow = (height - 1 - y) * width * 4;
    const dstRow = headerSize + y * rowStride;
    for (let x = 0; x < width; x++) {
      const si = srcRow + x * 4;
      const di = dstRow + x * 3;
      const alpha = data[si + 3] / 255;
      // Composite transparent pixels over black for 24-bit BMP
      out[di] = Math.round(data[si + 2] * alpha); // B
      out[di + 1] = Math.round(data[si + 1] * alpha); // G
      out[di + 2] = Math.round(data[si] * alpha); // R
    }
  }

  return new Blob([buffer], { type: 'image/bmp' });
}

export async function encodeCanvasToFormatBlob(
  canvas: HTMLCanvasElement,
  format: FrameImageFormat,
  qualityPct = 92
): Promise<{ blob: Blob; ext: string; mime: string }> {
  const q = Math.max(0.05, Math.min(1, qualityPct / 100));

  if (format === 'bmp') {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not read pixels for BMP encoding.');
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const blob = encodeImageDataToBmpBlob(imgData);
    return { blob, ext: 'bmp', mime: 'image/bmp' };
  }

  if (format === 'webp' && supportsWebpEncode()) {
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('WebP encoding failed.'))),
        'image/webp',
        q
      );
    });
    return { blob, ext: 'webp', mime: 'image/webp' };
  }

  if (format === 'jpeg') {
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('JPEG encoding failed.'))),
        'image/jpeg',
        q
      );
    });
    return { blob, ext: 'jpg', mime: 'image/jpeg' };
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('PNG encoding failed.'))),
      'image/png'
    );
  });
  return { blob, ext: 'png', mime: 'image/png' };
}

export function createLightweightPreviewDataUrl(
  sourceCanvas: HTMLCanvasElement,
  maxWidth = 360
): string {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  if (w <= 0 || h <= 0) return '';
  const scale = Math.min(1, maxWidth / w);
  const tw = Math.max(2, Math.round(w * scale));
  const th = Math.max(2, Math.round(h * scale));
  const thumb = document.createElement('canvas');
  thumb.width = tw;
  thumb.height = th;
  const ctx = thumb.getContext('2d');
  if (!ctx) return '';
  ctx.drawImage(sourceCanvas, 0, 0, tw, th);
  const url = thumb.toDataURL('image/jpeg', 0.78);
  thumb.width = 0;
  thumb.height = 0;
  return url;
}

export function computeTargetDimensions(
  srcW: number,
  srcH: number,
  options: Pick<FrameExportOptions, 'preserveOriginal' | 'customWidth' | 'customHeight'>
): { width: number; height: number } {
  if (options.preserveOriginal || !options.customWidth || !options.customHeight) {
    return { width: Math.max(2, Math.round(srcW)), height: Math.max(2, Math.round(srcH)) };
  }
  return {
    width: Math.max(2, Math.min(7680, Math.round(options.customWidth))),
    height: Math.max(2, Math.min(4320, Math.round(options.customHeight))),
  };
}

function releaseTempCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

function waitVideoSeek(video: HTMLVideoElement, targetSec: number): Promise<void> {
  const safe = Math.max(0, Math.min(Math.max(0, video.duration - 0.001), targetSec));
  if (Math.abs(video.currentTime - safe) < 0.002 && video.readyState >= 2) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(new Error('Timed out seeking to requested frame timestamp.'));
      }
    }, 10000);
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };
    const onSeeked = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      resolve();
    };
    const onError = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      reject(new Error('Could not decode video frame at this timestamp.'));
    };
    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    try {
      video.currentTime = safe;
    } catch (err) {
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      reject(err instanceof Error ? err : new Error('Seek failed.'));
    }
  });
}

function loadDetachedVideo(url: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        disposeVideo(video);
        reject(new Error('Timed out loading source video metadata.'));
      }
    }, 12000);
    video.onloadedmetadata = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(video);
    };
    video.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      disposeVideo(video);
      reject(new Error('Unable to open video source for frame extraction.'));
    };
    video.src = url;
  });
}

function disposeVideo(video: HTMLVideoElement): void {
  try {
    video.pause();
    video.removeAttribute('src');
    video.load();
  } catch {
    // ignore cleanup
  }
}

/**
 * Extracts a single frame directly from the ORIGINAL video file at exact
 * native resolution (never proxy unless original URL is absent), releasing
 * temporary buffers immediately afterward.
 */
export async function extractOriginalVideoFrame(
  asset: MediaAsset,
  timestampSec: number,
  options: FrameExportOptions
): Promise<{
  blob: Blob;
  ext: string;
  mime: string;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  previewUrl: string;
  actualTimestamp: number;
}> {
  const sourceUrl = asset.objectUrl || asset.proxy?.objectUrl;
  if (!sourceUrl) {
    throw new Error(`Media "${asset.name}" is missing or not loaded. Relink it first.`);
  }

  const video = await loadDetachedVideo(sourceUrl);
  const canvas = document.createElement('canvas');
  try {
    const clampedTs = Math.max(0, Math.min(Math.max(0, video.duration - 0.001), timestampSec));
    await waitVideoSeek(video, clampedTs);

    const origW = video.videoWidth || asset.width || 1280;
    const origH = video.videoHeight || asset.height || 720;
    const outDims = computeTargetDimensions(origW, origH, options);

    canvas.width = outDims.width;
    canvas.height = outDims.height;
    const ctx = canvas.getContext('2d', { alpha: Boolean(options.transparentBg) });
    if (!ctx) throw new Error('Could not create canvas context for frame extraction.');

    if (options.format === 'jpeg' || options.format === 'bmp' || !options.transparentBg) {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, outDims.width, outDims.height);
    }
    ctx.drawImage(video, 0, 0, outDims.width, outDims.height);

    const previewUrl = createLightweightPreviewDataUrl(canvas, 360);
    const encoded = await encodeCanvasToFormatBlob(canvas, options.format, options.quality);
    return {
      ...encoded,
      width: outDims.width,
      height: outDims.height,
      originalWidth: origW,
      originalHeight: origH,
      previewUrl,
      actualTimestamp: clampedTs,
    };
  } finally {
    disposeVideo(video);
    releaseTempCanvas(canvas);
  }
}

/**
 * Extracts the exact composite frame visible in CineEditor's preview at
 * full project resolution using original media (never proxy).
 */
export async function extractCompositeProjectFrame(
  project: ProjectData,
  timestampSec: number,
  options: FrameExportOptions,
  targetBaseHeight?: number
): Promise<{
  blob: Blob;
  ext: string;
  mime: string;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  previewUrl: string;
  actualTimestamp: number;
}> {
  const baseH = targetBaseHeight ?? 720;
  const projectDims = getDimensionsForAspect(project.settings.aspectRatio, baseH);
  const outDims = computeTargetDimensions(projectDims.width, projectDims.height, options);

  const cache = createMediaElementCache();
  const canvas = document.createElement('canvas');
  canvas.width = outDims.width;
  canvas.height = outDims.height;

  try {
    const useAlpha = Boolean(options.transparentBg && (options.format === 'png' || options.format === 'webp'));
    const ctx = canvas.getContext('2d', { alpha: useAlpha });
    if (!ctx) throw new Error('Could not initialize composite frame canvas.');

    if (useAlpha) {
      ctx.clearRect(0, 0, outDims.width, outDims.height);
    }

    // Wait for any active video clips at timestampSec to seek accurately
    const activeVideoClips = project.clips.filter(
      (c) =>
        c.kind === 'video' &&
        c.mediaId &&
        timestampSec >= c.startTime &&
        timestampSec <= c.startTime + c.duration
    );
    const seekPromises: Promise<void>[] = [];
    for (const clip of activeVideoClips) {
      const asset = project.media.find((m) => m.id === clip.mediaId);
      const url = asset?.objectUrl || asset?.proxy?.objectUrl;
      if (!asset || !url || asset.missing) continue;
      const localT = Math.max(0, timestampSec - clip.startTime);
      const srcT = clip.sourceStart + localT * Math.max(0.25, clip.speed);
      const v = document.createElement('video');
      v.preload = 'auto';
      v.muted = true;
      v.playsInline = true;
      v.crossOrigin = 'anonymous';
      v.src = url;
      cache.videos.set(clip.id, v);
      seekPromises.push(
        new Promise<void>((res) => {
          const done = () => res();
          const t = window.setTimeout(done, 5000);
          v.onloadeddata = () => {
            waitVideoSeek(v, srcT)
              .catch(() => undefined)
              .finally(() => {
                window.clearTimeout(t);
                done();
              });
          };
          v.onerror = () => {
            window.clearTimeout(t);
            done();
          };
        })
      );
    }

    // Also preload active images
    const activeImgClips = project.clips.filter(
      (c) =>
        c.kind === 'image' &&
        c.mediaId &&
        timestampSec >= c.startTime &&
        timestampSec <= c.startTime + c.duration
    );
    for (const clip of activeImgClips) {
      const asset = project.media.find((m) => m.id === clip.mediaId);
      if (!asset?.objectUrl) continue;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = asset.objectUrl;
      cache.images.set(asset.id, img);
      seekPromises.push(
        new Promise<void>((res) => {
          if (img.complete) return res();
          const t = window.setTimeout(() => res(), 4000);
          img.onload = () => {
            window.clearTimeout(t);
            res();
          };
          img.onerror = () => {
            window.clearTimeout(t);
            res();
          };
        })
      );
    }

    await Promise.all(seekPromises);

    renderFrame(ctx, project, timestampSec, outDims.width, outDims.height, cache, {
      forceOriginal: true,
      playbackMode: 'original',
      lowPerfPlayback: false,
      chromaMaxDim: Math.min(outDims.width, 720),
    });

    if (useAlpha) {
      // Clear pure solid project background only if user explicitly chose transparent output
      // Note: renderFrame fills with backgroundColor; for transparent composite we re-render clips over clear canvas
      ctx.save();
      ctx.clearRect(0, 0, outDims.width, outDims.height);
      const cloneProj: ProjectData = {
        ...project,
        settings: { ...project.settings, backgroundColor: 'rgba(0,0,0,0)' },
      };
      renderFrame(ctx, cloneProj, timestampSec, outDims.width, outDims.height, cache, {
        forceOriginal: true,
        playbackMode: 'original',
        lowPerfPlayback: false,
        chromaMaxDim: Math.min(outDims.width, 720),
      });
      ctx.restore();
    }

    const previewUrl = createLightweightPreviewDataUrl(canvas, 360);
    const encoded = await encodeCanvasToFormatBlob(canvas, options.format, options.quality);
    return {
      ...encoded,
      width: outDims.width,
      height: outDims.height,
      originalWidth: projectDims.width,
      originalHeight: projectDims.height,
      previewUrl,
      actualTimestamp: timestampSec,
    };
  } finally {
    disposeMediaElementCache(cache);
    releaseTempCanvas(canvas);
  }
}

/**
 * Extracts multiple frames sequentially across [startSec, endSec] using a
 * single detached video decoder (low RAM: never buffers multiple decoders).
 */
export async function extractMultipleVideoFrames(
  asset: MediaAsset,
  timestamps: number[],
  options: FrameExportOptions,
  onProgress: (done: number, total: number, latest: CapturedFrameItem) => void,
  signal: AbortSignal
): Promise<Array<{ filename: string; blob: Blob; item: CapturedFrameItem }>> {
  const sourceUrl = asset.objectUrl || asset.proxy?.objectUrl;
  if (!sourceUrl) throw new Error(`Media "${asset.name}" is missing or not loaded.`);
  if (timestamps.length === 0) return [];

  const video = await loadDetachedVideo(sourceUrl);
  const canvas = document.createElement('canvas');
  const results: Array<{ filename: string; blob: Blob; item: CapturedFrameItem }> = [];
  const baseSlug = asset.name.replace(/\.[^.]+$/, '').replace(/[^a-z0-9-_]+/gi, '-').toLowerCase() || 'frame';

  try {
    const origW = video.videoWidth || asset.width || 1280;
    const origH = video.videoHeight || asset.height || 720;
    const outDims = computeTargetDimensions(origW, origH, options);
    canvas.width = outDims.width;
    canvas.height = outDims.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not initialize extraction canvas.');

    for (let i = 0; i < timestamps.length; i++) {
      if (signal.aborted) break;
      const t = Math.max(0, Math.min(Math.max(0, video.duration - 0.001), timestamps[i]));
      await waitVideoSeek(video, t);

      if (options.format === 'jpeg' || options.format === 'bmp' || !options.transparentBg) {
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, outDims.width, outDims.height);
      } else {
        ctx.clearRect(0, 0, outDims.width, outDims.height);
      }
      ctx.drawImage(video, 0, 0, outDims.width, outDims.height);

      const encoded = await encodeCanvasToFormatBlob(canvas, options.format, options.quality);
      const previewUrl = createLightweightPreviewDataUrl(canvas, 280);
      const pad = String(i + 1).padStart(3, '0');
      const tsSlug = t.toFixed(2).replace('.', 's');
      const filename = `${baseSlug}_frame-${pad}_${tsSlug}.${encoded.ext}`;

      const item: CapturedFrameItem = {
        id: uid('frm'),
        label: `${asset.name} @ ${formatShortTimestamp(t)}`,
        sourceName: asset.name,
        sourceMediaId: asset.id,
        timestamp: t,
        width: outDims.width,
        height: outDims.height,
        previewUrl,
        fullBlob: i < 4 ? encoded.blob : undefined, // Avoid piling full blobs in RAM on 4 GB PCs
        fileSize: encoded.blob.size,
        capturedAt: new Date().toISOString(),
        sourceMode: 'original',
      };
      results.push({ filename, blob: encoded.blob, item });
      onProgress(i + 1, timestamps.length, item);
    }
    return results;
  } finally {
    disposeVideo(video);
    releaseTempCanvas(canvas);
  }
}

export async function copyImageBlobToClipboard(blob: Blob): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.clipboard || typeof ClipboardItem === 'undefined') {
    throw new Error('Clipboard image copy is not supported in this environment.');
  }
  // Browsers require image/png for reliable clipboard writes
  let pngBlob = blob;
  if (blob.type !== 'image/png') {
    const img = await blobToImage(blob);
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not convert frame for clipboard.');
    ctx.drawImage(img, 0, 0);
    pngBlob = (await encodeCanvasToFormatBlob(canvas, 'png', 100)).blob;
    releaseTempCanvas(canvas);
  }
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
}

export function blobToImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not load extracted image.'));
    };
    img.src = url;
  });
}

export function formatShortTimestamp(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(2).padStart(5, '0')}`;
}

export function parsePreciseTimestamp(input: string): number | null {
  const raw = input.trim();
  if (!raw) return null;
  // Numeric seconds
  if (/^\d+(\.\d+)?$/.test(raw)) {
    const v = Number(raw);
    return Number.isFinite(v) && v >= 0 ? v : null;
  }
  // HH:MM:SS.mmm or MM:SS.mmm
  const parts = raw.split(':').map((p) => Number(p.trim()));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

export async function saveSingleFrameOutput(
  blob: Blob,
  defaultFilename: string,
  format: FrameImageFormat,
  desktopFfmpegSource?: {
    sourcePath: string;
    timestampSec: number;
    quality: number;
    targetWidth?: number;
    targetHeight?: number;
  }
): Promise<{ savedPath: string; viaFfmpeg: boolean } | null> {
  const ext = format === 'jpeg' ? 'jpg' : format;
  if (!isTauriDesktop()) {
    triggerDownload(blob, defaultFilename);
    return { savedPath: defaultFilename, viaFfmpeg: false };
  }

  const destPath = await pickImageSaveNative(defaultFilename, ext);
  if (!destPath) return null;

  // On Windows desktop, prefer FFmpeg direct frame seek when sourcePath is available
  if (desktopFfmpegSource?.sourcePath) {
    try {
      const out = await extractFrameFfmpeg({
        inputPath: desktopFfmpegSource.sourcePath,
        outputPath: destPath,
        timestampSec: desktopFfmpegSource.timestampSec,
        format,
        quality: desktopFfmpegSource.quality,
        targetWidth: desktopFfmpegSource.targetWidth,
        targetHeight: desktopFfmpegSource.targetHeight,
      });
      return { savedPath: out, viaFfmpeg: true };
    } catch {
      // Fall through cleanly to saving the already-decoded blob bytes
    }
  }

  const out = await saveBinaryFileNative(destPath, blob);
  return { savedPath: out, viaFfmpeg: false };
}

export async function saveBatchFramesOutput(
  files: Array<{ filename: string; blob: Blob }>,
  zipBaseName: string
): Promise<{ count: number; target: string; mode: 'folder' | 'zip' } | null> {
  if (files.length === 0) return null;

  if (isTauriDesktop()) {
    const folder = await pickFolderNative('Choose Destination Folder for Extracted Frames');
    if (!folder) return null;
    const sep = folder.includes('\\') ? '\\' : '/';
    const trimmed = folder.replace(/[\\/]+$/, '');
    for (const f of files) {
      await saveBinaryFileNative(`${trimmed}${sep}${f.filename}`, f.blob);
    }
    return { count: files.length, target: folder, mode: 'folder' };
  }

  const entries: ZipBinaryEntry[] = await Promise.all(
    files.map(async (f) => ({
      path: f.filename,
      content: new Uint8Array(await f.blob.arrayBuffer()),
    }))
  );
  const zip = buildZipBlob(entries);
  const zipName = `${zipBaseName}.zip`;
  triggerDownload(zip, zipName);
  return { count: files.length, target: zipName, mode: 'zip' };
}

export function buildMediaAssetFromCapturedFrame(
  blob: Blob,
  name: string,
  width: number,
  height: number,
  previewUrl: string,
  sourceMeta: { mediaId?: string; mediaName: string; timestamp: number },
  folderId: string | null = null
): MediaAsset {
  const objectUrl = URL.createObjectURL(blob);
  return {
    id: uid('med'),
    name,
    fileNameHint: name,
    kind: 'image',
    fileSize: blob.size,
    mimeType: blob.type || 'image/png',
    duration: 5,
    width,
    height,
    hasAudio: false,
    thumbnailUrl: previewUrl,
    folderId,
    objectUrl,
    missing: false,
    capturedFrom: {
      mediaId: sourceMeta.mediaId,
      mediaName: sourceMeta.mediaName,
      timestamp: sourceMeta.timestamp,
      originalWidth: width,
      originalHeight: height,
    },
  };
}
