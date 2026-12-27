import {
  createDefaultThumbnailProject,
  defaultThumbnailAdjustments,
  ThumbnailAdjustments,
  ThumbnailExportFormat,
  ThumbnailImageLayer,
  ThumbnailLayer,
  ThumbnailProject,
  ThumbnailShapeLayer,
  ThumbnailTextLayer,
} from '../types/thumbnail';
import { buildCanvasFontString } from './fontManager';
import { applyTextTransform } from './textRenderer';
import { encodeCanvasToFormatBlob } from './frameExtractor';
import { clamp, hexToRgb } from '../utils/format';
import {
  isTauriDesktop,
  pickImageSaveNative,
  pickProjectOpenNative,
  pickProjectSaveNative,
  readProjectFileNative,
  saveBinaryFileNative,
  saveProjectFileNative,
} from '../desktop/tauriBridge';
import { triggerDownload } from '../utils/zip';

export interface ThumbnailLayerBounds {
  layerId: string;
  cx: number;
  cy: number;
  width: number;
  height: number;
  rotation: number;
}

const MAX_IMAGE_CACHE = 18;
const imgCache = new Map<string, { img: HTMLImageElement; lastUsed: number }>();
let cacheTick = 0;

export function clearThumbnailImageCache(): void {
  imgCache.clear();
  cacheTick = 0;
}

export function getOrLoadThumbnailImage(
  src: string,
  onLoad?: () => void
): HTMLImageElement | null {
  if (!src) return null;
  const cached = imgCache.get(src);
  if (cached) {
    cached.lastUsed = ++cacheTick;
    return cached.img.complete && cached.img.naturalWidth > 0 ? cached.img : null;
  }

  if (imgCache.size >= MAX_IMAGE_CACHE) {
    let oldestKey = '';
    let oldestTick = Infinity;
    imgCache.forEach((v, k) => {
      if (v.lastUsed < oldestTick) {
        oldestTick = v.lastUsed;
        oldestKey = k;
      }
    });
    if (oldestKey) imgCache.delete(oldestKey);
  }

  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    onLoad?.();
  };
  img.src = src;
  imgCache.set(src, { img, lastUsed: ++cacheTick });
  return img.complete && img.naturalWidth > 0 ? img : null;
}

function buildCssFilter(adj: ThumbnailAdjustments, extraBlur = 0): string {
  const parts: string[] = [];
  const bright = (adj.brightness / 100) * Math.pow(2, adj.exposure / 100);
  if (Math.abs(bright - 1) > 0.005) parts.push(`brightness(${bright.toFixed(3)})`);
  if (Math.abs(adj.contrast - 100) > 0.5) parts.push(`contrast(${(adj.contrast / 100).toFixed(3)})`);
  if (Math.abs(adj.saturation - 100) > 0.5) parts.push(`saturate(${(adj.saturation / 100).toFixed(3)})`);
  if (adj.grayscale > 0.5) parts.push(`grayscale(${clamp(adj.grayscale, 0, 100).toFixed(1)}%)`);
  if (Math.abs(adj.tint) > 0.5) parts.push(`hue-rotate(${(adj.tint * 0.45).toFixed(1)}deg)`);
  const totalBlur = Math.max(0, adj.blur + extraBlur);
  if (totalBlur > 0.1) parts.push(`blur(${totalBlur.toFixed(1)}px)`);
  return parts.length > 0 ? parts.join(' ') : 'none';
}

function applyConvolutionSharpen(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  amountPct: number
): void {
  const strength = clamp(amountPct / 100, 0, 1) * 0.85;
  if (strength <= 0.01 || w < 4 || h < 4) return;
  // Cap sharpen pass size for responsiveness on 4 GB DDR3 systems
  if (w * h > 1920 * 1080) return;

  const src = ctx.getImageData(0, 0, w, h);
  const dst = ctx.createImageData(w, h);
  const s = src.data;
  const d = dst.data;
  const centerW = 1 + 4 * strength;
  const sideW = -strength;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
        d[idx] = s[idx];
        d[idx + 1] = s[idx + 1];
        d[idx + 2] = s[idx + 2];
        d[idx + 3] = s[idx + 3];
        continue;
      }
      const up = idx - w * 4;
      const dn = idx + w * 4;
      const lf = idx - 4;
      const rt = idx + 4;
      for (let c = 0; c < 3; c++) {
        const val = s[idx + c] * centerW + (s[up + c] + s[dn + c] + s[lf + c] + s[rt + c]) * sideW;
        d[idx + c] = val < 0 ? 0 : val > 255 ? 255 : val;
      }
      d[idx + 3] = s[idx + 3];
    }
  }
  ctx.putImageData(dst, 0, 0);
}

function drawTemperatureOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  temperature: number
): void {
  if (Math.abs(temperature) <= 0.5) return;
  const alpha = (Math.abs(temperature) / 100) * 0.24;
  ctx.save();
  ctx.globalCompositeOperation = 'soft-light';
  ctx.fillStyle = temperature > 0 ? `rgba(255, 165, 70, ${alpha})` : `rgba(80, 165, 255, ${alpha})`;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

function drawVignette(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  strengthPct: number
): void {
  if (strengthPct <= 0.5) return;
  const alpha = clamp(strengthPct / 100, 0, 1) * 0.85;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const outer = Math.hypot(w, h) / 2;
  const grad = ctx.createRadialGradient(cx, cy, outer * 0.35, cx, cy, outer);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, `rgba(0,0,0,${alpha.toFixed(3)})`);
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);
}

function buildLinearGradient(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  angleDeg: number,
  startColor: string,
  endColor: string
): CanvasGradient {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const r = Math.hypot(w, h) / 2;
  const dx = Math.cos(rad) * r;
  const dy = Math.sin(rad) * r;
  const g = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
  g.addColorStop(0, startColor);
  g.addColorStop(1, endColor);
  return g;
}

function traceRoundedBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number
): void {
  const r = Math.max(0, Math.min(Math.min(w, h) / 2, radius));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawFittedImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  fit: 'fit' | 'fill' | 'stretch',
  crop = { x: 0, y: 0, width: 100, height: 100 }
): void {
  const natW = img.naturalWidth || 1;
  const natH = img.naturalHeight || 1;
  const sx = clamp(crop.x / 100, 0, 0.95) * natW;
  const sy = clamp(crop.y / 100, 0, 0.95) * natH;
  const sw = clamp(crop.width / 100, 0.05, 1) * natW;
  const sh = clamp(crop.height / 100, 0.05, 1) * natH;

  if (fit === 'stretch') {
    ctx.drawImage(img, sx, sy, Math.min(sw, natW - sx), Math.min(sh, natH - sy), dx, dy, dw, dh);
    return;
  }
  const srcRatio = sw / Math.max(1, sh);
  const dstRatio = dw / Math.max(1, dh);

  if (fit === 'fit') {
    let rw = dw;
    let rh = dh;
    if (srcRatio > dstRatio) {
      rh = dw / srcRatio;
    } else {
      rw = dh * srcRatio;
    }
    ctx.drawImage(
      img,
      sx,
      sy,
      Math.min(sw, natW - sx),
      Math.min(sh, natH - sy),
      dx + (dw - rw) / 2,
      dy + (dh - rh) / 2,
      rw,
      rh
    );
    return;
  }

  // fill (cover)
  let csx = sx;
  let csy = sy;
  let csw = Math.min(sw, natW - sx);
  let csh = Math.min(sh, natH - sy);
  if (srcRatio > dstRatio) {
    const newW = csh * dstRatio;
    csx += (csw - newW) / 2;
    csw = newW;
  } else {
    const newH = csw / dstRatio;
    csy += (csh - newH) / 2;
    csh = newH;
  }
  ctx.drawImage(img, csx, csy, csw, csh, dx, dy, dw, dh);
}

function measureTextLayer(
  ctx: CanvasRenderingContext2D,
  layer: ThumbnailTextLayer,
  canvasW: number
): { width: number; height: number; lines: string[]; fontPx: number; letterPx: number; linePx: number } {
  const refScale = canvasW / 1280;
  const fontPx = Math.max(8, layer.fontSize * refScale);
  const letterPx = layer.letterSpacing * refScale;
  const linePx = fontPx * Math.max(0.7, layer.lineHeight || 1.08);
  ctx.font = buildCanvasFontString(layer.fontFamily, layer.fontWeight, layer.fontStyle, fontPx);
  const rawText = applyTextTransform(layer.text || ' ', layer.textTransform);
  const lines = rawText.split(/\r?\n/);

  let maxLineW = 40;
  for (const line of lines) {
    let lw = ctx.measureText(line).width;
    if (line.length > 1 && Math.abs(letterPx) > 0.05) {
      lw += (line.length - 1) * letterPx;
    }
    if (lw > maxLineW) maxLineW = lw;
  }
  let totalH = Math.max(fontPx, lines.length * linePx);
  const curveVal = clamp(layer.curve ?? 0, -100, 100);
  if (Math.abs(curveVal) >= 2 && maxLineW > 1) {
    const sweep = (Math.abs(curveVal) / 100) * Math.PI * 0.95;
    const radius = maxLineW / Math.max(0.02, sweep);
    const sag = radius * (1 - Math.cos(sweep / 2));
    totalH += Math.min(sag, maxLineW * 0.6);
  }
  const bgMode = layer.backgroundMode || 'box';
  const padX = layer.backgroundEnabled ? fontPx * (layer.backgroundPaddingX ?? 0.4) * 2 : 0;
  const padY = layer.backgroundEnabled ? fontPx * (layer.backgroundPaddingY ?? 0.18) * 2 : 0;
  let width = maxLineW + padX;
  if (layer.backgroundEnabled && bgMode === 'poster' && (layer.backgroundMinWidthPct ?? 0) > 0) {
    const minW = (clamp(layer.backgroundMinWidthPct || 0, 10, 100) / 100) * canvasW;
    width = Math.max(width, minW);
  }
  return { width, height: totalH + padY, lines, fontPx, letterPx, linePx };
}

function drawSpacedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  letterPx: number,
  mode: 'fill' | 'stroke'
): void {
  if (Math.abs(letterPx) < 0.05) {
    if (mode === 'stroke') ctx.strokeText(text, x, y);
    else ctx.fillText(text, x, y);
    return;
  }
  let cursor = x;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (mode === 'stroke') ctx.strokeText(ch, cursor, y);
    else ctx.fillText(ch, cursor, y);
    cursor += ctx.measureText(ch).width + letterPx;
  }
}

function drawCurvedTextLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  centerX: number,
  centerY: number,
  letterPx: number,
  curveAmount: number,
  mode: 'fill' | 'stroke'
): void {
  if (!text) return;
  const chars = Array.from(text);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const totalWidth =
    widths.reduce((acc, w) => acc + w, 0) + Math.max(0, chars.length - 1) * letterPx;
  if (totalWidth < 1) return;

  // Map curveAmount (-100..100) to total arc sweep in radians (up to ~180°)
  const sweep = (clamp(curveAmount, -100, 100) / 100) * Math.PI * 0.95;
  if (Math.abs(sweep) < 0.02) {
    drawSpacedText(ctx, text, centerX - totalWidth / 2, centerY, letterPx, mode);
    return;
  }

  const radius = totalWidth / sweep; // signed: >0 arches upward (rainbow), <0 arches downward (smile)
  const arcCenterY = centerY + radius;
  let arcPos = -totalWidth / 2;

  ctx.save();
  ctx.textAlign = 'center';
  for (let i = 0; i < chars.length; i++) {
    const cw = widths[i];
    const mid = arcPos + cw / 2;
    const angle = mid / radius;
    ctx.save();
    ctx.translate(centerX, arcCenterY);
    ctx.rotate(angle);
    if (mode === 'stroke') ctx.strokeText(chars[i], 0, -radius);
    else ctx.fillText(chars[i], 0, -radius);
    ctx.restore();
    arcPos += cw + letterPx;
  }
  ctx.restore();
}

export function renderThumbnailProject(
  ctx: CanvasRenderingContext2D,
  project: ThumbnailProject,
  outWidth: number,
  outHeight: number,
  options?: {
    onImageLoaded?: () => void;
    selectedLayerId?: string | null;
    showGuides?: boolean;
    forExport?: boolean;
  }
): ThumbnailLayerBounds[] {
  const bounds: ThumbnailLayerBounds[] = [];
  const bg = project.background;
  const refScale = outWidth / 1280;

  ctx.save();
  ctx.clearRect(0, 0, outWidth, outHeight);

  // 1. Background
  if (bg.mode === 'solid') {
    ctx.fillStyle = bg.color || '#0b0a14';
    ctx.fillRect(0, 0, outWidth, outHeight);
  } else {
    ctx.fillStyle = buildLinearGradient(
      ctx,
      0,
      0,
      outWidth,
      outHeight,
      bg.gradientAngle ?? 135,
      bg.gradientStart || '#120d26',
      bg.gradientEnd || '#2e1065'
    );
    ctx.fillRect(0, 0, outWidth, outHeight);
  }

  if (bg.mode === 'image' && bg.imageSrc) {
    const img = getOrLoadThumbnailImage(bg.imageSrc, options?.onImageLoaded);
    if (img) {
      const adj = bg.adjustments || defaultThumbnailAdjustments();
      ctx.save();
      ctx.filter = buildCssFilter(adj, bg.imageBlur * refScale);
      drawFittedImage(ctx, img, 0, 0, outWidth, outHeight, bg.imageFit || project.fitMode || 'fill');
      ctx.restore();

      if (adj.sharpen > 0.5 && options?.forExport) {
        applyConvolutionSharpen(ctx, outWidth, outHeight, adj.sharpen);
      }
      drawTemperatureOverlay(ctx, outWidth, outHeight, adj.temperature);
      drawVignette(ctx, 0, 0, outWidth, outHeight, adj.vignette);
      if (bg.imageDim > 0.01) {
        ctx.fillStyle = `rgba(0,0,0,${clamp(bg.imageDim, 0, 0.92)})`;
        ctx.fillRect(0, 0, outWidth, outHeight);
      }
    }
  } else if (bg.adjustments?.vignette > 0.5) {
    drawVignette(ctx, 0, 0, outWidth, outHeight, bg.adjustments.vignette);
  }

  // 2. Layers bottom -> top
  for (const layer of project.layers) {
    if (!layer.visible) continue;
    const cx = outWidth / 2 + (layer.x / 100) * outWidth;
    const cy = outHeight / 2 + (layer.y / 100) * outHeight;

    ctx.save();
    ctx.globalAlpha = clamp(layer.opacity, 0, 1);
    ctx.translate(cx, cy);
    ctx.rotate((layer.rotation * Math.PI) / 180);
    ctx.scale((layer.flipH ? -1 : 1) * layer.scale, (layer.flipV ? -1 : 1) * layer.scale);

    if (layer.shadow?.enabled) {
      const rgb = hexToRgb(layer.shadow.color || '#000000');
      ctx.shadowColor = `rgba(${rgb.r},${rgb.g},${rgb.b},${clamp(layer.shadow.opacity, 0, 1)})`;
      ctx.shadowBlur = layer.shadow.blur * refScale;
      ctx.shadowOffsetX = layer.shadow.offsetX * refScale;
      ctx.shadowOffsetY = layer.shadow.offsetY * refScale;
    }

    if (layer.kind === 'image') {
      const imgLayer = layer as ThumbnailImageLayer;
      const img = getOrLoadThumbnailImage(imgLayer.src, options?.onImageLoaded);
      const baseW = outWidth * 0.55;
      const aspect =
        (img?.naturalWidth || imgLayer.naturalWidth || 16) /
        Math.max(1, img?.naturalHeight || imgLayer.naturalHeight || 9);
      const drawW = baseW;
      const drawH = baseW / Math.max(0.1, aspect);

      if (img) {
        const radius =
          imgLayer.border?.radius > 0
            ? (Math.min(drawW, drawH) * clamp(imgLayer.border.radius, 0, 50)) / 100
            : 0;
        ctx.save();
        if (radius > 0) {
          traceRoundedBox(ctx, -drawW / 2, -drawH / 2, drawW, drawH, radius);
          ctx.clip();
        }
        ctx.filter = buildCssFilter(imgLayer.adjustments || defaultThumbnailAdjustments());
        drawFittedImage(ctx, img, -drawW / 2, -drawH / 2, drawW, drawH, imgLayer.fit || 'fit', imgLayer.crop);
        ctx.filter = 'none';
        drawTemperatureOverlay(ctx, drawW, drawH, imgLayer.adjustments?.temperature || 0);
        drawVignette(ctx, -drawW / 2, -drawH / 2, drawW, drawH, imgLayer.adjustments?.vignette || 0);
        ctx.restore();

        if (imgLayer.border?.enabled && imgLayer.border.width > 0) {
          ctx.save();
          ctx.shadowColor = 'transparent';
          ctx.strokeStyle = imgLayer.border.color || '#a855f7';
          ctx.lineWidth = imgLayer.border.width * refScale;
          if (radius > 0) {
            traceRoundedBox(ctx, -drawW / 2, -drawH / 2, drawW, drawH, radius);
            ctx.stroke();
          } else {
            ctx.strokeRect(-drawW / 2, -drawH / 2, drawW, drawH);
          }
          ctx.restore();
        }
      }
      bounds.push({
        layerId: layer.id,
        cx,
        cy,
        width: drawW * layer.scale,
        height: drawH * layer.scale,
        rotation: layer.rotation,
      });
    } else if (layer.kind === 'shape') {
      const sh = layer as ThumbnailShapeLayer;
      const w = (sh.widthPct / 100) * outWidth;
      const h = (sh.heightPct / 100) * outHeight;
      const fill =
        sh.fillMode === 'gradient'
          ? buildLinearGradient(ctx, -w / 2, -h / 2, w, h, sh.gradientAngle, sh.gradientStart, sh.gradientEnd)
          : sh.fillColor || '#7c3aed';
      ctx.fillStyle = fill;

      if (sh.shape === 'rect') {
        ctx.fillRect(-w / 2, -h / 2, w, h);
        if (sh.strokeEnabled && sh.strokeWidth > 0) {
          ctx.strokeStyle = sh.strokeColor;
          ctx.lineWidth = sh.strokeWidth * refScale;
          ctx.strokeRect(-w / 2, -h / 2, w, h);
        }
      } else if (sh.shape === 'rounded' || sh.shape === 'badge') {
        const rad = sh.shape === 'badge' ? Math.min(w, h) / 2 : (Math.min(w, h) * sh.cornerRadius) / 100;
        traceRoundedBox(ctx, -w / 2, -h / 2, w, h, rad);
        ctx.fill();
        if (sh.strokeEnabled && sh.strokeWidth > 0) {
          ctx.strokeStyle = sh.strokeColor;
          ctx.lineWidth = sh.strokeWidth * refScale;
          ctx.stroke();
        }
      } else if (sh.shape === 'circle') {
        ctx.beginPath();
        ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
        ctx.fill();
        if (sh.strokeEnabled && sh.strokeWidth > 0) {
          ctx.strokeStyle = sh.strokeColor;
          ctx.lineWidth = sh.strokeWidth * refScale;
          ctx.stroke();
        }
      } else if (sh.shape === 'triangle') {
        ctx.beginPath();
        ctx.moveTo(0, -h / 2);
        ctx.lineTo(w / 2, h / 2);
        ctx.lineTo(-w / 2, h / 2);
        ctx.closePath();
        ctx.fill();
        if (sh.strokeEnabled && sh.strokeWidth > 0) {
          ctx.strokeStyle = sh.strokeColor;
          ctx.lineWidth = sh.strokeWidth * refScale;
          ctx.stroke();
        }
      } else if (sh.shape === 'arrow') {
        ctx.beginPath();
        ctx.moveTo(-w / 2, -h * 0.22);
        ctx.lineTo(w * 0.08, -h * 0.22);
        ctx.lineTo(w * 0.08, -h / 2);
        ctx.lineTo(w / 2, 0);
        ctx.lineTo(w * 0.08, h / 2);
        ctx.lineTo(w * 0.08, h * 0.22);
        ctx.lineTo(-w / 2, h * 0.22);
        ctx.closePath();
        ctx.fill();
        if (sh.strokeEnabled && sh.strokeWidth > 0) {
          ctx.strokeStyle = sh.strokeColor;
          ctx.lineWidth = sh.strokeWidth * refScale;
          ctx.stroke();
        }
      } else if (sh.shape === 'line') {
        ctx.strokeStyle = sh.strokeEnabled ? sh.strokeColor : sh.fillColor || '#ffffff';
        ctx.lineWidth = Math.max(2, (sh.strokeWidth || 6) * refScale);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-w / 2, 0);
        ctx.lineTo(w / 2, 0);
        ctx.stroke();
      }
      bounds.push({
        layerId: layer.id,
        cx,
        cy,
        width: Math.max(24, w * layer.scale),
        height: Math.max(24, h * layer.scale),
        rotation: layer.rotation,
      });
    } else if (layer.kind === 'text') {
      const tl = layer as ThumbnailTextLayer;
      const m = measureTextLayer(ctx, tl, outWidth);
      ctx.font = buildCanvasFontString(tl.fontFamily, tl.fontWeight, tl.fontStyle, m.fontPx);
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';

      if (tl.backgroundEnabled) {
        const bgMode = tl.backgroundMode || 'box';
        const bgAlpha = clamp(tl.backgroundOpacity, 0, 1);
        const boxW = bgMode === 'banner' ? Math.max(m.width, outWidth) : m.width;
        const boxH = m.height;
        const boxX = -boxW / 2;
        const boxY = -boxH / 2;
        const radius =
          bgMode === 'pill'
            ? boxH / 2
            : bgMode === 'banner'
            ? 0
            : (tl.backgroundRadius ?? 10) * refScale;

        ctx.save();
        if (tl.backgroundShadow) {
          ctx.shadowColor = 'rgba(0,0,0,0.55)';
          ctx.shadowBlur = Math.max(12, 26 * refScale);
          ctx.shadowOffsetX = 0;
          ctx.shadowOffsetY = Math.max(4, 10 * refScale);
        }

        ctx.globalAlpha *= bgAlpha;
        if ((tl.backgroundFillMode || 'solid') === 'gradient') {
          ctx.fillStyle = buildLinearGradient(
            ctx,
            boxX,
            boxY,
            boxW,
            boxH,
            tl.backgroundGradientAngle ?? 135,
            tl.backgroundGradientStart || '#1e1b4b',
            tl.backgroundGradientEnd || '#7c3aed'
          );
        } else {
          const rgb = hexToRgb(tl.backgroundColor || '#000000');
          ctx.fillStyle = `rgb(${rgb.r},${rgb.g},${rgb.b})`;
        }

        traceRoundedBox(ctx, boxX, boxY, boxW, boxH, radius);
        ctx.fill();

        // Clear shadow before border/accent bar
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 0;

        if (bgMode === 'poster') {
          const barW = Math.max(6, Math.round(10 * refScale));
          ctx.save();
          traceRoundedBox(ctx, boxX, boxY, boxW, boxH, radius);
          ctx.clip();
          ctx.fillStyle = tl.backgroundAccentColor || '#ec4899';
          ctx.fillRect(boxX, boxY, barW, boxH);
          ctx.restore();
        }

        if ((tl.backgroundBorderWidth ?? 0) > 0) {
          ctx.strokeStyle = tl.backgroundBorderColor || '#a78bfa';
          ctx.lineWidth = (tl.backgroundBorderWidth || 0) * refScale;
          traceRoundedBox(ctx, boxX, boxY, boxW, boxH, radius);
          ctx.stroke();
        }
        ctx.restore();
      }

      const startY = -((m.lines.length - 1) * m.linePx) / 2;
      const fillStyle =
        tl.fillMode === 'gradient'
          ? buildLinearGradient(
              ctx,
              -m.width / 2,
              -m.height / 2,
              m.width,
              m.height,
              tl.gradientAngle,
              tl.gradientStart,
              tl.gradientEnd
            )
          : tl.color || '#ffffff';

      const curveVal = clamp(tl.curve ?? 0, -100, 100);
      const useCurve = Math.abs(curveVal) >= 2;
      const curveOffsetY = useCurve
        ? (() => {
            const sweep = (curveVal / 100) * Math.PI * 0.95;
            const maxW = Math.max(40, m.width - (tl.backgroundEnabled ? m.fontPx * (tl.backgroundPaddingX ?? 0.4) * 2 : 0));
            const r = maxW / sweep;
            const sag = r * (1 - Math.cos(Math.abs(sweep) / 2));
            return -sag * 0.4;
          })()
        : 0;

      if (tl.glowEnabled) {
        ctx.save();
        ctx.shadowColor = tl.glowColor || '#a855f7';
        ctx.shadowBlur = (tl.glowBlur || 20) * refScale;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 0;
        ctx.fillStyle = fillStyle;
        m.lines.forEach((line, i) => {
          const y = startY + i * m.linePx + curveOffsetY;
          if (useCurve) {
            drawCurvedTextLine(ctx, line, 0, y, m.letterPx, curveVal, 'fill');
          } else {
            let lw = ctx.measureText(line).width;
            if (line.length > 1 && Math.abs(m.letterPx) > 0.05) lw += (line.length - 1) * m.letterPx;
            const x = tl.align === 'left' ? -m.width / 2 + (tl.backgroundEnabled ? m.fontPx * tl.backgroundPaddingX : 0) : tl.align === 'right' ? m.width / 2 - lw - (tl.backgroundEnabled ? m.fontPx * tl.backgroundPaddingX : 0) : -lw / 2;
            drawSpacedText(ctx, line, x, y, m.letterPx, 'fill');
          }
        });
        ctx.restore();
      }

      m.lines.forEach((line, i) => {
        let lw = ctx.measureText(line).width;
        if (line.length > 1 && Math.abs(m.letterPx) > 0.05) lw += (line.length - 1) * m.letterPx;
        const padX = tl.backgroundEnabled ? m.fontPx * tl.backgroundPaddingX : 0;
        const x =
          tl.align === 'left'
            ? -m.width / 2 + padX
            : tl.align === 'right'
            ? m.width / 2 - lw - padX
            : -lw / 2;
        const y = startY + i * m.linePx + curveOffsetY;

        if (tl.strokeEnabled && tl.strokeWidth > 0) {
          ctx.save();
          ctx.lineJoin = 'round';
          ctx.miterLimit = 2;
          ctx.strokeStyle = tl.strokeColor || '#000000';
          ctx.lineWidth = tl.strokeWidth * refScale;
          if (useCurve) {
            drawCurvedTextLine(ctx, line, 0, y, m.letterPx, curveVal, 'stroke');
          } else {
            drawSpacedText(ctx, line, x, y, m.letterPx, 'stroke');
          }
          ctx.restore();
        }
        ctx.fillStyle = fillStyle;
        if (useCurve) {
          drawCurvedTextLine(ctx, line, 0, y, m.letterPx, curveVal, 'fill');
        } else {
          drawSpacedText(ctx, line, x, y, m.letterPx, 'fill');
        }
      });

      bounds.push({
        layerId: layer.id,
        cx,
        cy,
        width: Math.max(40, m.width * layer.scale),
        height: Math.max(24, m.height * layer.scale),
        rotation: layer.rotation,
      });
    }

    ctx.restore();
  }

  // 3. Optional non-exported editor guides
  if (!options?.forExport && options?.showGuides) {
    ctx.save();
    ctx.strokeStyle = 'rgba(167, 139, 250, 0.35)';
    ctx.lineWidth = Math.max(1, outWidth / 640);
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(outWidth / 2, 0);
    ctx.lineTo(outWidth / 2, outHeight);
    ctx.moveTo(0, outHeight / 2);
    ctx.lineTo(outWidth, outHeight / 2);
    ctx.stroke();
    ctx.strokeRect(outWidth * 0.05, outHeight * 0.05, outWidth * 0.9, outHeight * 0.9);
    ctx.restore();
  }

  // 4. Optional non-exported selection box
  if (!options?.forExport && options?.selectedLayerId) {
    const sel = bounds.find((b) => b.layerId === options.selectedLayerId);
    if (sel) {
      ctx.save();
      ctx.translate(sel.cx, sel.cy);
      ctx.rotate((sel.rotation * Math.PI) / 180);
      const hw = sel.width / 2;
      const hh = sel.height / 2;
      ctx.strokeStyle = '#a855f7';
      ctx.lineWidth = Math.max(2, outWidth / 500);
      ctx.strokeRect(-hw, -hh, sel.width, sel.height);
      const hs = Math.max(7, outWidth / 120);
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#7c3aed';
      [
        [-hw, -hh],
        [hw, -hh],
        [hw, hh],
        [-hw, hh],
      ].forEach(([hx, hy]) => {
        ctx.fillRect(hx - hs / 2, hy - hs / 2, hs, hs);
        ctx.strokeRect(hx - hs / 2, hy - hs / 2, hs, hs);
      });
      // Rotation handle above top edge
      const rotY = -hh - Math.max(24, outWidth / 34);
      ctx.beginPath();
      ctx.moveTo(0, -hh);
      ctx.lineTo(0, rotY);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, rotY, hs * 0.65, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  ctx.restore();
  return bounds;
}

export function hitTestThumbnailBounds(
  px: number,
  py: number,
  bounds: ThumbnailLayerBounds[]
): ThumbnailLayerBounds | null {
  for (let i = bounds.length - 1; i >= 0; i--) {
    const b = bounds[i];
    const rad = (-b.rotation * Math.PI) / 180;
    const dx = px - b.cx;
    const dy = py - b.cy;
    const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
    const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
    if (Math.abs(lx) <= b.width / 2 + 8 && Math.abs(ly) <= b.height / 2 + 8) {
      return b;
    }
  }
  return null;
}

export async function waitImagesReadyForExport(project: ThumbnailProject): Promise<void> {
  const urls: string[] = [];
  if (project.background.mode === 'image' && project.background.imageSrc) {
    urls.push(project.background.imageSrc);
  }
  for (const l of project.layers) {
    if (l.kind === 'image' && l.src) urls.push(l.src);
  }
  await Promise.all(
    urls.map(
      (url) =>
        new Promise<void>((res) => {
          const existing = imgCache.get(url)?.img;
          if (existing && existing.complete && existing.naturalWidth > 0) return res();
          const img = new Image();
          img.crossOrigin = 'anonymous';
          const timer = window.setTimeout(() => res(), 5000);
          img.onload = () => {
            window.clearTimeout(timer);
            imgCache.set(url, { img, lastUsed: ++cacheTick });
            res();
          };
          img.onerror = () => {
            window.clearTimeout(timer);
            res();
          };
          img.src = url;
        })
    )
  );
}

export async function exportThumbnailToBlob(
  project: ThumbnailProject,
  format: ThumbnailExportFormat,
  qualityPct = 92
): Promise<{ blob: Blob; ext: string; mime: string; width: number; height: number }> {
  const w = Math.max(16, Math.min(7680, Math.round(project.width)));
  const h = Math.max(16, Math.min(4320, Math.round(project.height)));
  await waitImagesReadyForExport(project);

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { alpha: format === 'png' || format === 'webp' });
  if (!ctx) throw new Error(`Could not initialize ${w}×${h} export canvas.`);

  renderThumbnailProject(ctx, project, w, h, { forExport: true });
  const encoded = await encodeCanvasToFormatBlob(canvas, format, qualityPct);
  canvas.width = 0;
  canvas.height = 0;
  return { ...encoded, width: w, height: h };
}

export async function saveThumbnailImageFile(
  blob: Blob,
  defaultName: string,
  format: ThumbnailExportFormat
): Promise<string | null> {
  const ext = format === 'jpeg' ? 'jpg' : format;
  if (!isTauriDesktop()) {
    triggerDownload(blob, defaultName);
    return defaultName;
  }
  const dest = await pickImageSaveNative(defaultName, ext);
  if (!dest) return null;
  return saveBinaryFileNative(dest, blob);
}

export async function saveThumbnailProjectFile(project: ThumbnailProject): Promise<string | null> {
  const safe: ThumbnailProject = { ...project, updatedAt: new Date().toISOString() };
  const json = JSON.stringify(safe, null, 2);
  const slug =
    (project.name || 'thumbnail')
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'thumbnail';

  if (isTauriDesktop()) {
    const dest = await pickProjectSaveNative(`${slug}.cinethumb`);
    if (!dest) return null;
    await saveProjectFileNative(dest, json);
    return dest;
  }
  const blob = new Blob([json], { type: 'application/json' });
  triggerDownload(blob, `${slug}.cinethumb`);
  return `${slug}.cinethumb`;
}

export function parseThumbnailProjectJson(raw: string): ThumbnailProject {
  const parsed = JSON.parse(raw) as Partial<ThumbnailProject>;
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.layers)) {
    throw new Error('This file is not a valid CineEditor Thumbnail (.cinethumb) project.');
  }
  const base = createDefaultThumbnailProject(parsed.name || 'Thumbnail');
  return {
    ...base,
    ...parsed,
    width: Math.max(16, Math.round(Number(parsed.width) || 1280)),
    height: Math.max(16, Math.round(Number(parsed.height) || 720)),
    background: {
      ...base.background,
      ...(parsed.background || {}),
      adjustments: {
        ...defaultThumbnailAdjustments(),
        ...(parsed.background?.adjustments || {}),
      },
    },
    layers: parsed.layers as ThumbnailLayer[],
  };
}

export async function openThumbnailProjectFile(): Promise<ThumbnailProject | null> {
  if (isTauriDesktop()) {
    const path = await pickProjectOpenNative();
    if (!path) return null;
    const raw = await readProjectFileNative(path);
    return parseThumbnailProjectJson(raw);
  }
  return null;
}

export function validateThumbnailDims(
  rawW: number | string,
  rawH: number | string
): { valid: boolean; error?: string } {
  const w = Number(rawW);
  const h = Number(rawH);
  if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) {
    return { valid: false, error: 'Width and height must be positive whole numbers.' };
  }
  if (w < 64 || h < 64) {
    return { valid: false, error: 'Minimum thumbnail size is 64 × 64 pixels.' };
  }
  if (w > 7680 || h > 4320) {
    return { valid: false, error: 'Maximum supported size is 7680 × 4320 pixels.' };
  }
  return { valid: true };
}
