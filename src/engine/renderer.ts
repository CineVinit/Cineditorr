import {
  ExportScalingMode,
  MediaAsset,
  ProjectData,
  ProxyPlaybackMode,
  TimelineClip,
  TimelineTrack,
} from '../types/editor';
import { clamp, hexToRgb } from '../utils/format';
import { evaluateProperty, evaluateTransform } from './keyframes';
import { resolvePlaybackUrl } from './proxyEngine';
import { clearTextBitmapCache, drawTextOverlay } from './textRenderer';
import {
  clearCornerMaskCache,
  clipRoundedRect,
  drawRoundedBorder,
  hasAnyRoundedCorner,
  resolveCornerRadiiPct,
  resolveCornerRadiiPx,
  shouldDrawClipBorder,
} from './cornerMask';

export interface MediaElementCache {
  videos: Map<string, HTMLVideoElement>;
  images: Map<string, HTMLImageElement>;
  audios: Map<string, HTMLAudioElement>;
  videoLastUsed: Map<string, number>;
  audioLastUsed: Map<string, number>;
  imageLastUsed: Map<string, number>;
  tick: number;
}

export function createMediaElementCache(): MediaElementCache {
  return {
    videos: new Map(),
    images: new Map(),
    audios: new Map(),
    videoLastUsed: new Map(),
    audioLastUsed: new Map(),
    imageLastUsed: new Map(),
    tick: 0,
  };
}

function releaseVideoElement(v: HTMLVideoElement): void {
  try {
    v.pause();
    v.removeAttribute('src');
    v.load();
  } catch {
    // ignore cleanup error
  }
}

function releaseAudioElement(a: HTMLAudioElement): void {
  try {
    a.pause();
    a.removeAttribute('src');
    a.load();
  } catch {
    // ignore cleanup error
  }
}

export function disposeMediaElementCache(cache: MediaElementCache): void {
  cache.videos.forEach(releaseVideoElement);
  cache.videos.clear();
  cache.videoLastUsed.clear();
  cache.images.clear();
  cache.imageLastUsed.clear();
  cache.audios.forEach(releaseAudioElement);
  cache.audios.clear();
  cache.audioLastUsed.clear();
  clearTextBitmapCache();
  clearCornerMaskCache();
}

/** Immediately frees video/audio decoders owned by a deleted clip so RAM returns right away. */
export function releaseClipDecoder(cache: MediaElementCache, clipId: string): void {
  const v = cache.videos.get(clipId);
  if (v) {
    releaseVideoElement(v);
    cache.videos.delete(clipId);
    cache.videoLastUsed.delete(clipId);
  }
  const a = cache.audios.get(clipId);
  if (a) {
    releaseAudioElement(a);
    cache.audios.delete(clipId);
    cache.audioLastUsed.delete(clipId);
  }
}

/**
 * Strict LRU eviction keeping active decoders resident while releasing inactive
 * media elements once the hardware tier budget is exceeded.
 */
export function evictInactiveDecoders(
  cache: MediaElementCache,
  protectedVideoClipIds: Set<string>,
  protectedAudioClipIds: Set<string>,
  protectedImageAssetIds: Set<string>,
  maxVideos: number,
  maxAudios: number,
  maxImages: number
): void {
  if (cache.videos.size > maxVideos) {
    const candidates: Array<[string, number]> = [];
    cache.videos.forEach((_el, id) => {
      if (!protectedVideoClipIds.has(id)) {
        candidates.push([id, cache.videoLastUsed.get(id) ?? 0]);
      }
    });
    candidates.sort((a, b) => a[1] - b[1]);
    let over = cache.videos.size - maxVideos;
    for (let i = 0; i < candidates.length && over > 0; i++) {
      const id = candidates[i][0];
      const el = cache.videos.get(id);
      if (el) releaseVideoElement(el);
      cache.videos.delete(id);
      cache.videoLastUsed.delete(id);
      over--;
    }
  }

  if (cache.audios.size > maxAudios) {
    const candidates: Array<[string, number]> = [];
    cache.audios.forEach((_el, id) => {
      if (!protectedAudioClipIds.has(id)) {
        candidates.push([id, cache.audioLastUsed.get(id) ?? 0]);
      }
    });
    candidates.sort((a, b) => a[1] - b[1]);
    let over = cache.audios.size - maxAudios;
    for (let i = 0; i < candidates.length && over > 0; i++) {
      const id = candidates[i][0];
      const el = cache.audios.get(id);
      if (el) releaseAudioElement(el);
      cache.audios.delete(id);
      cache.audioLastUsed.delete(id);
      over--;
    }
  }

  if (cache.images.size > maxImages) {
    const candidates: Array<[string, number]> = [];
    cache.images.forEach((_el, id) => {
      if (!protectedImageAssetIds.has(id)) {
        candidates.push([id, cache.imageLastUsed.get(id) ?? 0]);
      }
    });
    candidates.sort((a, b) => a[1] - b[1]);
    let over = cache.images.size - maxImages;
    for (let i = 0; i < candidates.length && over > 0; i++) {
      const id = candidates[i][0];
      const img = cache.images.get(id);
      if (img) {
        img.src = '';
      }
      cache.images.delete(id);
      cache.imageLastUsed.delete(id);
      over--;
    }
  }
}

export function getOrCreateVideoElement(
  cache: MediaElementCache,
  clipId: string,
  asset: MediaAsset,
  playbackMode: ProxyPlaybackMode = 'auto',
  forceOriginal = false,
  preloadMode: 'metadata' | 'auto' = 'metadata'
): HTMLVideoElement | null {
  if (asset.missing) return null;
  const { url } = resolvePlaybackUrl(asset, playbackMode, forceOriginal);
  if (!url) return null;
  let video = cache.videos.get(clipId);
  if (!video || video.dataset.src !== url) {
    const prevTime = video ? video.currentTime : 0;
    const wasPlaying = video ? !video.paused : false;
    if (video) {
      releaseVideoElement(video);
    }
    video = document.createElement('video');
    video.src = url;
    video.dataset.src = url;
    video.preload = preloadMode;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';
    if (prevTime > 0) {
      video.addEventListener(
        'loadedmetadata',
        () => {
          try {
            if (video) {
              video.currentTime = Math.min(prevTime, Math.max(0, video.duration - 0.02));
              if (wasPlaying) video.play().catch(() => undefined);
            }
          } catch {
            // ignore seek error on swap
          }
        },
        { once: true }
      );
    }
    cache.videos.set(clipId, video);
  } else if (preloadMode === 'auto' && video.preload !== 'auto') {
    video.preload = 'auto';
  }
  cache.videoLastUsed.set(clipId, ++cache.tick);
  return video;
}

export function getOrCreateImageElement(
  cache: MediaElementCache,
  asset: MediaAsset
): HTMLImageElement | null {
  if (!asset.objectUrl || asset.missing) return null;
  let img = cache.images.get(asset.id);
  if (!img || img.dataset.src !== asset.objectUrl) {
    img = new Image();
    img.decoding = 'async';
    img.src = asset.objectUrl;
    img.dataset.src = asset.objectUrl;
    img.crossOrigin = 'anonymous';
    cache.images.set(asset.id, img);
  }
  cache.imageLastUsed.set(asset.id, ++cache.tick);
  return img;
}

export function getOrCreateAudioElement(
  cache: MediaElementCache,
  clipId: string,
  asset: MediaAsset,
  preloadMode: 'metadata' | 'auto' = 'metadata'
): HTMLAudioElement | null {
  if (!asset.objectUrl || asset.missing) return null;
  let audio = cache.audios.get(clipId);
  if (!audio || audio.dataset.src !== asset.objectUrl) {
    if (audio) {
      releaseAudioElement(audio);
    }
    audio = document.createElement('audio');
    audio.src = asset.objectUrl;
    audio.dataset.src = asset.objectUrl;
    audio.preload = preloadMode;
    cache.audios.set(clipId, audio);
  } else if (preloadMode === 'auto' && audio.preload !== 'auto') {
    audio.preload = 'auto';
  }
  cache.audioLastUsed.set(clipId, ++cache.tick);
  return audio;
}

export function computeClipSourceTime(clip: TimelineClip, localTime: number): number {
  const safeLocal = clamp(localTime, 0, clip.duration);
  if (clip.freezeFrame) {
    return clamp(clip.sourceStart, 0, Math.max(0, clip.sourceDuration - 0.02));
  }
  const scaled = safeLocal * clip.speed;
  if (clip.reversed) {
    const end = Math.min(clip.sourceDuration, clip.sourceStart + clip.duration * clip.speed);
    return clamp(end - scaled, 0, Math.max(0, clip.sourceDuration - 0.02));
  }
  return clamp(clip.sourceStart + scaled, 0, Math.max(0, clip.sourceDuration - 0.02));
}

export function computeClipEffectiveAudioVolume(
  clip: TimelineClip,
  track: TimelineTrack,
  localTime: number,
  anySolo: boolean,
  masterVolume: number,
  masterMuted: boolean
): number {
  if (masterMuted || clip.muted || track.muted) return 0;
  if (anySolo && !track.solo) return 0;
  if (clip.freezeFrame) return 0;
  let vol = evaluateProperty(clip, 'volume', localTime);
  if (clip.fadeIn > 0 && localTime < clip.fadeIn) {
    vol *= clamp(localTime / clip.fadeIn, 0, 1);
  }
  const remaining = clip.duration - localTime;
  if (clip.fadeOut > 0 && remaining < clip.fadeOut) {
    vol *= clamp(remaining / clip.fadeOut, 0, 1);
  }
  return clamp(vol * masterVolume, 0, 1);
}

// Reusable scratch canvas for chroma-key pixel processing (minimizes GC pressure on low-RAM laptops)
let chromaCanvas: HTMLCanvasElement | null = null;
let chromaCtx: CanvasRenderingContext2D | null = null;

function applyChromaKeyToSource(
  source: CanvasImageSource,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
  keyHex: string,
  tolerance: number,
  softness: number,
  chromaMaxDim = 360
): HTMLCanvasElement | null {
  const maxDim = Math.max(64, chromaMaxDim);
  const scale = Math.min(1, maxDim / Math.max(1, dw), (maxDim * 0.75) / Math.max(1, dh));
  const maxW = Math.max(16, Math.round(dw * scale));
  const maxH = Math.max(16, Math.round(dh * scale));
  if (!chromaCanvas) {
    chromaCanvas = document.createElement('canvas');
    chromaCtx = chromaCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (!chromaCtx) return null;
  if (chromaCanvas.width !== maxW || chromaCanvas.height !== maxH) {
    chromaCanvas.width = maxW;
    chromaCanvas.height = maxH;
  }
  chromaCtx.clearRect(0, 0, maxW, maxH);
  chromaCtx.drawImage(source, sx, sy, sw, sh, 0, 0, maxW, maxH);

  const imgData = chromaCtx.getImageData(0, 0, maxW, maxH);
  const d = imgData.data;
  const key = hexToRgb(keyHex);
  const tolDist = (tolerance / 100) * 442;
  const softDist = Math.max(1, (softness / 100) * 200);
  const tolSq = tolDist * tolDist;
  const outerDist = tolDist + softDist;
  const outerSq = outerDist * outerDist;
  const invSoft = 1 / softDist;

  const softEnabled = softness > 0.1;
  for (let i = 0; i < d.length; i += 4) {
    const dr = d[i] - key.r;
    const dg = d[i + 1] - key.g;
    const db = d[i + 2] - key.b;
    const distSq = dr * dr + dg * dg + db * db;
    if (distSq <= tolSq) {
      d[i + 3] = 0;
    } else if (softEnabled && distSq < outerSq) {
      const alphaFactor = (Math.sqrt(distSq) - tolDist) * invSoft;
      d[i + 3] = (d[i + 3] * alphaFactor) | 0;
    }
  }
  chromaCtx.putImageData(imgData, 0, 0);
  return chromaCanvas;
}

function buildFilterString(
  evalT: ReturnType<typeof evaluateTransform>,
  extraBlurPx = 0
): string {
  const brightness = clamp(evalT.brightness + evalT.exposure * 0.7, 10, 300);
  const contrast = clamp(evalT.contrast + evalT.sharpen * 0.35, 20, 300);
  const blur = evalT.blur + extraBlurPx;
  const hasBrightness = Math.abs(brightness - 100) > 0.2;
  const hasContrast = Math.abs(contrast - 100) > 0.2;
  const hasSat = Math.abs(evalT.saturation - 100) > 0.2;
  const hasGray = evalT.grayscale > 0.2;
  const hasBlur = blur > 0.05;
  if (!hasBrightness && !hasContrast && !hasSat && !hasGray && !hasBlur) return 'none';
  let out = '';
  if (hasBrightness) out += `brightness(${brightness.toFixed(1)}%) `;
  if (hasContrast) out += `contrast(${contrast.toFixed(1)}%) `;
  if (hasSat) out += `saturate(${evalT.saturation.toFixed(1)}%) `;
  if (hasGray) out += `grayscale(${evalT.grayscale.toFixed(1)}%) `;
  if (hasBlur) out += `blur(${blur.toFixed(1)}px)`;
  return out.trim();
}

export interface RenderOptions {
  cropModeClipId?: string | null;
  forceOriginal?: boolean;
  playbackMode?: ProxyPlaybackMode;
  chromaMaxDim?: number;
  scalingMode?: ExportScalingMode;
  lowPerfPlayback?: boolean;
  mediaMap?: Map<string, MediaAsset>;
  renderTracks?: TimelineTrack[];
}

// Cached vignette gradient to prevent reallocating CanvasGradient on every frame
let lastVignetteKey = '';
let lastVignetteGrad: CanvasGradient | null = null;

function getVignetteGradient(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  strength: number
): CanvasGradient {
  const bucket = Math.round(strength * 20) / 20;
  const key = `${width}x${height}x${bucket}`;
  if (lastVignetteKey === key && lastVignetteGrad) {
    return lastVignetteGrad;
  }
  const grad = ctx.createRadialGradient(
    width / 2,
    height / 2,
    Math.min(width, height) * 0.25,
    width / 2,
    height / 2,
    Math.max(width, height) * 0.72
  );
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, `rgba(0,0,0,${bucket})`);
  lastVignetteKey = key;
  lastVignetteGrad = grad;
  return grad;
}

export interface NormalizedRect {
  x: number; // 0..100 (% of canvas width)
  y: number; // 0..100 (% of canvas height)
  width: number; // 0..100 (% of canvas width)
  height: number; // 0..100 (% of canvas height)
}

/**
 * Computes the uncropped fitted rectangle (in canvas percentages 0..100)
 * where a clip's media is displayed when centered for live crop editing.
 */
export function computeFittedMediaBox(
  naturalWidth: number,
  naturalHeight: number,
  canvasWidth: number,
  canvasHeight: number
): NormalizedRect {
  const srcAspect = Math.max(0.01, naturalWidth / Math.max(1, naturalHeight));
  const canvasAspect = Math.max(0.01, canvasWidth / Math.max(1, canvasHeight));
  let dw = canvasWidth;
  let dh = canvasHeight;
  if (srcAspect > canvasAspect) {
    dh = canvasWidth / srcAspect;
  } else {
    dw = canvasHeight * srcAspect;
  }
  return {
    x: ((canvasWidth - dw) / 2 / canvasWidth) * 100,
    y: ((canvasHeight - dh) / 2 / canvasHeight) * 100,
    width: (dw / canvasWidth) * 100,
    height: (dh / canvasHeight) * 100,
  };
}

export function renderFrame(
  ctx: CanvasRenderingContext2D,
  project: ProjectData,
  time: number,
  width: number,
  height: number,
  cache: MediaElementCache,
  options?: RenderOptions
): void {
  const cropModeClipId = options?.cropModeClipId ?? null;
  const forceOriginal = options?.forceOriginal ?? false;
  const playbackMode = options?.playbackMode ?? project.settings.proxy?.playbackMode ?? 'auto';
  const chromaMaxDim = options?.chromaMaxDim ?? 360;
  const scalingMode: ExportScalingMode = options?.scalingMode ?? 'fit';

  ctx.save();
  ctx.fillStyle = project.settings.backgroundColor || '#000000';
  ctx.fillRect(0, 0, width, height);

  let mediaMap = options?.mediaMap;
  if (!mediaMap) {
    mediaMap = new Map<string, MediaAsset>();
    for (let i = 0; i < project.media.length; i++) {
      const m = project.media[i];
      mediaMap.set(m.id, m);
    }
  }

  // Render bottom-to-top: video first, then overlay, then text (respecting track order reversed)
  const renderOrder =
    options?.renderTracks ??
    project.tracks.filter((t) => t.kind !== 'audio' && t.visible).reverse();

  const clips = project.clips;
  for (let ti = 0; ti < renderOrder.length; ti++) {
    const track = renderOrder[ti];
    if (!track.visible || track.kind === 'audio') continue;
    let firstClip: TimelineClip | null = null;
    let activeClips: TimelineClip[] | null = null;
    for (let ci = 0; ci < clips.length; ci++) {
      const c = clips[ci];
      if (c.trackId === track.id && time >= c.startTime && time <= c.startTime + c.duration) {
        if (firstClip === null) {
          firstClip = c;
        } else {
          if (activeClips === null) activeClips = [firstClip];
          activeClips.push(c);
        }
      }
    }
    if (firstClip === null) continue;
    if (activeClips !== null) {
      activeClips.sort((a, b) => a.startTime - b.startTime);
    }

    const clipCount = activeClips ? activeClips.length : 1;
    for (let ai = 0; ai < clipCount; ai++) {
      const clip = activeClips ? activeClips[ai] : firstClip;
      const localTime = clamp(time - clip.startTime, 0, clip.duration);

      if (clip.kind === 'text') {
        if (cropModeClipId) continue; // Keep monitor unobstructed during live crop editing
        drawTextOverlay(ctx, clip, localTime, width, height, {
          lowPerfPlayback: options?.lowPerfPlayback,
        });
        continue;
      }

      if (clip.kind === 'audio') continue;

      const isCropTarget = cropModeClipId === clip.id;
      const evalT = evaluateTransform(clip, localTime);

      // Compute valid animated crop rectangle (percentages 0..100)
      const cxPct = isCropTarget ? 0 : clamp(evalT.cropX, 0, 95);
      const cyPct = isCropTarget ? 0 : clamp(evalT.cropY, 0, 95);
      const cwPct = isCropTarget ? 100 : clamp(evalT.cropWidth, 5, 100 - cxPct);
      const chPct = isCropTarget ? 100 : clamp(evalT.cropHeight, 5, 100 - cyPct);

      // Compute transitions (in / out) — bypassed on crop target for clarity
      let transOpacity = 1;
      let transScale = 1;
      let transOffsetX = 0;
      let transBlur = 0;
      let wipeProgress: number | null = null;
      let overlayFadeColor: string | null = null;
      let overlayFadeAlpha = 0;

      if (!isCropTarget) {
        const tIn = clip.transitionIn;
        if (tIn.type !== 'none' && tIn.duration > 0 && localTime < tIn.duration) {
          const p = clamp(localTime / tIn.duration, 0, 1);
          if (tIn.type === 'crossDissolve') transOpacity *= p;
          else if (tIn.type === 'fadeBlack') {
            overlayFadeColor = '#000000';
            overlayFadeAlpha = Math.max(overlayFadeAlpha, 1 - p);
          } else if (tIn.type === 'fadeWhite') {
            overlayFadeColor = '#ffffff';
            overlayFadeAlpha = Math.max(overlayFadeAlpha, 1 - p);
          } else if (tIn.type === 'wipeLeft') wipeProgress = p;
          else if (tIn.type === 'slideRight') transOffsetX -= (1 - p) * width;
          else if (tIn.type === 'zoomIn') {
            transScale *= 0.65 + 0.35 * p;
            transOpacity *= p;
          } else if (tIn.type === 'blur') {
            transBlur = Math.max(transBlur, (1 - p) * 14);
            transOpacity *= p;
          }
        }

        const rem = clip.duration - localTime;
        const tOut = clip.transitionOut;
        if (tOut.type !== 'none' && tOut.duration > 0 && rem < tOut.duration) {
          const p = clamp(rem / tOut.duration, 0, 1);
          if (tOut.type === 'crossDissolve') transOpacity *= p;
          else if (tOut.type === 'fadeBlack') {
            overlayFadeColor = '#000000';
            overlayFadeAlpha = Math.max(overlayFadeAlpha, 1 - p);
          } else if (tOut.type === 'fadeWhite') {
            overlayFadeColor = '#ffffff';
            overlayFadeAlpha = Math.max(overlayFadeAlpha, 1 - p);
          } else if (tOut.type === 'wipeLeft') wipeProgress = p;
          else if (tOut.type === 'slideRight') transOffsetX += (1 - p) * width;
          else if (tOut.type === 'zoomIn') {
            transScale *= 1 + (1 - p) * 0.4;
            transOpacity *= p;
          } else if (tOut.type === 'blur') {
            transBlur = Math.max(transBlur, (1 - p) * 14);
            transOpacity *= p;
          }
        }
      }

      const effectiveAlpha = isCropTarget ? 1 : clamp(evalT.opacity * transOpacity, 0, 1);
      if (!isCropTarget && effectiveAlpha <= 0.002 && !(overlayFadeColor && overlayFadeAlpha > 0.01)) {
        continue;
      }

      if (effectiveAlpha > 0.002 || isCropTarget) {
        ctx.save();
        if (wipeProgress !== null) {
          ctx.beginPath();
          ctx.rect(0, 0, width * wipeProgress, height);
          ctx.clip();
        }

        const cx = isCropTarget ? width / 2 : width / 2 + (evalT.positionX / 100) * width + transOffsetX;
        const cy = isCropTarget ? height / 2 : height / 2 + (evalT.positionY / 100) * height;
        const flipScaleX = clip.transform.flipH ? -1 : 1;
        const flipScaleY = clip.transform.flipV ? -1 : 1;

        const pivotX = ((evalT.anchorX - 50) / 100) * width;
        const pivotY = ((evalT.anchorY - 50) / 100) * height;
        ctx.globalAlpha = effectiveAlpha;
        ctx.translate(cx + (isCropTarget ? 0 : pivotX), cy + (isCropTarget ? 0 : pivotY));
        ctx.rotate((evalT.rotation * Math.PI) / 180);
        if (isCropTarget) {
          ctx.scale(flipScaleX, flipScaleY);
        } else {
          ctx.scale(evalT.scaleX * transScale * flipScaleX, evalT.scaleY * transScale * flipScaleY);
          ctx.translate(-pivotX, -pivotY);
        }
        const filterStr = buildFilterString(evalT, transBlur);
        if (filterStr !== 'none') {
          ctx.filter = filterStr;
        }

        const baseScale = height / 720;
        const cornerRadiiPct = isCropTarget ? ([0, 0, 0, 0] as [number, number, number, number]) : resolveCornerRadiiPct(clip, evalT);
        const borderWidthPx = Math.max(0, evalT.borderWidth * baseScale);
        const borderOpacity = clamp(evalT.borderOpacity, 0, 1);
        const needsMask = !isCropTarget && hasAnyRoundedCorner(cornerRadiiPct);
        const needsBorder =
          !isCropTarget &&
          shouldDrawClipBorder(
            clip.transform.border,
            clip.transform.cornerBypass,
            borderWidthPx,
            borderOpacity
          );

        const drawBoxBorder = (bw: number, bh: number, radiiPx: [number, number, number, number]) => {
          if (!needsBorder || !clip.transform.border) return;
          if (filterStr !== 'none') ctx.filter = 'none';
          drawRoundedBorder(ctx, -bw / 2, -bh / 2, bw, bh, radiiPx, {
            color: clip.transform.border.color,
            colorAnimTarget: clip.transform.border.colorAnimTarget,
            colorMix: evalT.borderColorMix,
            widthPx: borderWidthPx,
            opacity: borderOpacity,
            style: clip.transform.border.style,
            position: clip.transform.border.position,
          });
        };

        if (clip.kind === 'color') {
          const cw = width * (cwPct / 100);
          const ch = height * (chPct / 100);
          const radiiPx = resolveCornerRadiiPx(cw, ch, cornerRadiiPct);
          if (needsMask) {
            ctx.save();
            clipRoundedRect(ctx, -cw / 2, -ch / 2, cw, ch, radiiPx);
          }
          if (clip.colorGradient) {
            const rad = ((clip.colorGradient.angle ?? 135) * Math.PI) / 180;
            const span = Math.hypot(cw, ch) / 2;
            const dx = Math.cos(rad) * span;
            const dy = Math.sin(rad) * span;
            const grad = ctx.createLinearGradient(-dx, -dy, dx, dy);
            grad.addColorStop(0, clip.colorGradient.start);
            grad.addColorStop(1, clip.colorGradient.end);
            ctx.fillStyle = grad;
          } else {
            ctx.fillStyle = clip.color || '#1e293b';
          }
          ctx.fillRect(-cw / 2, -ch / 2, cw, ch);
          if (needsMask) ctx.restore();
          drawBoxBorder(cw, ch, radiiPx);
        } else if (clip.mediaId) {
          const asset = mediaMap.get(clip.mediaId);
          if (!asset || asset.missing) {
            if (filterStr !== 'none') ctx.filter = 'none';
            ctx.fillStyle = '#1f2430';
            ctx.fillRect(-width / 2, -height / 2, width, height);
            ctx.fillStyle = '#9aa3b2';
            ctx.font = `600 ${Math.max(12, height * 0.04)}px "Plus Jakarta Sans", sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(`Missing media: ${asset?.name || clip.name}`, 0, 0);
          } else {
            let source: CanvasImageSource | null = null;
            let natW = asset.width || width;
            let natH = asset.height || height;

            if (asset.kind === 'video') {
              const video = getOrCreateVideoElement(
                cache,
                clip.id,
                asset,
                playbackMode,
                forceOriginal,
                'auto'
              );
              if (video && video.readyState >= 2) {
                source = video;
                natW = video.videoWidth || natW;
                natH = video.videoHeight || natH;
              }
            } else if (asset.kind === 'image') {
              const img = getOrCreateImageElement(cache, asset);
              if (img && img.complete && img.naturalWidth > 0) {
                source = img;
                natW = img.naturalWidth;
                natH = img.naturalHeight;
              }
            }

            if (source) {
              // Apply live animated crop rect directly on source sampling (zero extra decode!)
              const sx = natW * (cxPct / 100);
              const sy = natH * (cyPct / 100);
              const sw = Math.max(1, natW * (cwPct / 100));
              const sh = Math.max(1, natH * (chPct / 100));

              // Apply scaling mode ('fit', 'fill', or 'crop') consistently for preview & export
              const srcAspect = sw / sh;
              const canvasAspect = width / height;
              let dw = width;
              let dh = height;
              let drawSx = sx;
              let drawSy = sy;
              let drawSw = sw;
              let drawSh = sh;
              if (isCropTarget || scalingMode === 'fit') {
                if (srcAspect > canvasAspect) {
                  dh = width / srcAspect;
                } else {
                  dw = height * srcAspect;
                }
              } else if (scalingMode === 'crop') {
                if (srcAspect > canvasAspect) {
                  const croppedW = sh * canvasAspect;
                  drawSx = sx + (sw - croppedW) / 2;
                  drawSw = Math.max(1, croppedW);
                } else {
                  const croppedH = sw / canvasAspect;
                  drawSy = sy + (sh - croppedH) / 2;
                  drawSh = Math.max(1, croppedH);
                }
              }
              // scalingMode === 'fill' stretches to exact dw = width, dh = height

              const radiiPx = resolveCornerRadiiPx(dw, dh, cornerRadiiPct);
              if (needsMask) {
                ctx.save();
                clipRoundedRect(ctx, -dw / 2, -dh / 2, dw, dh, radiiPx);
              }
              if (clip.effects.chromaKeyEnabled) {
                const keyed = applyChromaKeyToSource(
                  source,
                  drawSx,
                  drawSy,
                  drawSw,
                  drawSh,
                  dw,
                  dh,
                  clip.effects.chromaKeyColor,
                  evalT.chromaKeyTolerance,
                  evalT.chromaKeySoftness,
                  chromaMaxDim
                );
                if (keyed) {
                  ctx.drawImage(keyed, -dw / 2, -dh / 2, dw, dh);
                } else {
                  ctx.drawImage(source, drawSx, drawSy, drawSw, drawSh, -dw / 2, -dh / 2, dw, dh);
                }
              } else {
                ctx.drawImage(source, drawSx, drawSy, drawSw, drawSh, -dw / 2, -dh / 2, dw, dh);
              }
              if (needsMask) ctx.restore();
              drawBoxBorder(dw, dh, radiiPx);
            }
          }
        }

        ctx.restore();
      }

      // Temperature (warm/cool) & Tint (green/magenta) color balance overlays
      if (Math.abs(evalT.temperature) > 1) {
        const tempAmt = clamp(Math.abs(evalT.temperature) / 100, 0, 1) * 0.24;
        ctx.save();
        ctx.globalCompositeOperation = 'soft-light';
        ctx.fillStyle = evalT.temperature > 0
          ? `rgba(255, 145, 40, ${tempAmt})`
          : `rgba(60, 155, 255, ${tempAmt})`;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }
      if (Math.abs(evalT.tint) > 1) {
        const tintAmt = clamp(Math.abs(evalT.tint) / 100, 0, 1) * 0.2;
        ctx.save();
        ctx.globalCompositeOperation = 'soft-light';
        ctx.fillStyle = evalT.tint > 0
          ? `rgba(235, 70, 195, ${tintAmt})`
          : `rgba(55, 215, 110, ${tintAmt})`;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }

      // Cached keyframed vignette overlay per clip
      if (evalT.vignette > 0.2) {
        const strength = clamp(evalT.vignette / 100, 0, 1) * 0.85;
        ctx.save();
        ctx.fillStyle = getVignetteGradient(ctx, width, height, strength);
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }

      if (overlayFadeColor && overlayFadeAlpha > 0.01) {
        ctx.save();
        ctx.globalAlpha = clamp(overlayFadeAlpha, 0, 1);
        ctx.fillStyle = overlayFadeColor;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }
    }
  }

  ctx.restore();
}
