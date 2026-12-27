import { BorderPosition, BorderStyle, ClipBorder, TimelineClip } from '../types/editor';
import { clamp, hexToRgb } from '../utils/format';

export type CornerRadiiPx = [number, number, number, number]; // [TL, TR, BR, BL]
export type CornerRadiiPct = [number, number, number, number]; // [TL, TR, BR, BL] in 0..50%

/**
 * Evaluates effective [TL, TR, BR, BL] corner radius percentages (0..50%)
 * honoring `cornerBypass` (Before/After compare) and `cornersLinked`.
 */
export function resolveCornerRadiiPct(
  clip: TimelineClip,
  evalT: {
    cornerRadius: number;
    cornerRadiusTL: number;
    cornerRadiusTR: number;
    cornerRadiusBR: number;
    cornerRadiusBL: number;
  }
): CornerRadiiPct {
  if (clip.transform.cornerBypass) return [0, 0, 0, 0];
  const linked = clip.transform.cornersLinked ?? true;
  if (linked) {
    const r = clamp(evalT.cornerRadius, 0, 50);
    return [r, r, r, r];
  }
  return [
    clamp(evalT.cornerRadiusTL, 0, 50),
    clamp(evalT.cornerRadiusTR, 0, 50),
    clamp(evalT.cornerRadiusBR, 0, 50),
    clamp(evalT.cornerRadiusBL, 0, 50),
  ];
}

/**
 * Converts corner radius percentages (0..50%) into pixel radii relative to
 * `min(width, height)` so 50% produces a perfect circle on squares and a smooth
 * pill on rectangles. Enforces CSS Backgrounds & Borders Level 3 proportional
 * clamping so adjacent corners never overlap or distort geometry.
 */
export function resolveCornerRadiiPx(
  width: number,
  height: number,
  radiiPct: CornerRadiiPct
): CornerRadiiPx {
  const minSide = Math.max(0, Math.min(width, height));
  let tl = (clamp(radiiPct[0], 0, 50) / 100) * minSide;
  let tr = (clamp(radiiPct[1], 0, 50) / 100) * minSide;
  let br = (clamp(radiiPct[2], 0, 50) / 100) * minSide;
  let bl = (clamp(radiiPct[3], 0, 50) / 100) * minSide;

  if (width <= 0 || height <= 0) return [0, 0, 0, 0];

  const topSum = tl + tr;
  const rightSum = tr + br;
  const bottomSum = br + bl;
  const leftSum = bl + tl;

  let factor = 1;
  if (topSum > width) factor = Math.min(factor, width / topSum);
  if (bottomSum > width) factor = Math.min(factor, width / bottomSum);
  if (rightSum > height) factor = Math.min(factor, height / rightSum);
  if (leftSum > height) factor = Math.min(factor, height / leftSum);

  if (factor < 1) {
    tl *= factor;
    tr *= factor;
    br *= factor;
    bl *= factor;
  }

  return [tl, tr, br, bl];
}

export function hasAnyRoundedCorner(radiiPct: CornerRadiiPct): boolean {
  return radiiPct[0] > 0.05 || radiiPct[1] > 0.05 || radiiPct[2] > 0.05 || radiiPct[3] > 0.05;
}

export function shouldDrawClipBorder(
  border: ClipBorder | undefined,
  bypass: boolean | undefined,
  widthPx: number,
  opacity: number
): boolean {
  if (bypass || !border || !border.enabled) return false;
  return widthPx > 0.05 && opacity > 0.005;
}

/**
 * Traces a smooth rounded rectangle onto a Canvas2D path or Path2D using exact
 * quadratic/circular corner arcs (compatible with all Chromium/WebView/Node contexts).
 */
export function traceRoundedRect(
  target: Pick<
    CanvasRenderingContext2D,
    'moveTo' | 'lineTo' | 'arcTo' | 'closePath'
  >,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: CornerRadiiPx
): void {
  const [tl, tr, br, bl] = radii;
  target.moveTo(x + tl, y);
  target.lineTo(x + w - tr, y);
  if (tr > 0.01) target.arcTo(x + w, y, x + w, y + tr, tr);
  else target.lineTo(x + w, y);
  target.lineTo(x + w, y + h - br);
  if (br > 0.01) target.arcTo(x + w, y + h, x + w - br, y + h, br);
  else target.lineTo(x + w, y + h);
  target.lineTo(x + bl, y + h);
  if (bl > 0.01) target.arcTo(x, y + h, x, y + h - bl, bl);
  else target.lineTo(x, y + h);
  target.lineTo(x, y + tl);
  if (tl > 0.01) target.arcTo(x, y, x + tl, y, tl);
  else target.lineTo(x, y);
  target.closePath();
}

// Small bounded LRU cache of reusable Path2D rounded-rect masks for Celeron / 4GB systems.
let maxMaskCache = 64;
const pathCache = new Map<string, Path2D>();

export function setCornerMaskCacheLimit(limit: number): void {
  maxMaskCache = Math.max(8, Math.min(256, Math.floor(limit)));
  if (pathCache.size > maxMaskCache) {
    trimCornerMaskCache(maxMaskCache);
  }
}

export function trimCornerMaskCache(keepCount: number): number {
  const target = Math.max(0, Math.floor(keepCount));
  let removed = 0;
  while (pathCache.size > target) {
    const oldest = pathCache.keys().next().value;
    if (oldest === undefined) break;
    pathCache.delete(oldest);
    removed++;
  }
  return removed;
}

export function getCornerMaskCacheSize(): number {
  return pathCache.size;
}

export function clearCornerMaskCache(): void {
  pathCache.clear();
}

export function getCachedRoundedRectPath(
  x: number,
  y: number,
  w: number,
  h: number,
  radii: CornerRadiiPx
): Path2D | null {
  if (typeof Path2D === 'undefined') return null;
  const key = `${x.toFixed(1)}|${y.toFixed(1)}|${w.toFixed(1)}|${h.toFixed(1)}|${radii[0].toFixed(1)}|${radii[1].toFixed(1)}|${radii[2].toFixed(1)}|${radii[3].toFixed(1)}`;
  const hit = pathCache.get(key);
  if (hit) {
    // Refresh recency for lightweight LRU behavior
    pathCache.delete(key);
    pathCache.set(key, hit);
    return hit;
  }
  const path = new Path2D();
  traceRoundedRect(path, x, y, w, h, radii);
  if (pathCache.size >= maxMaskCache) {
    trimCornerMaskCache(maxMaskCache - 1);
  }
  pathCache.set(key, path);
  return path;
}

/**
 * Applies a smooth anti-aliased rounded-rectangle clipping mask on `ctx`.
 */
export function clipRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: CornerRadiiPx
): void {
  const cached = getCachedRoundedRectPath(x, y, w, h, radii);
  if (cached) {
    ctx.clip(cached);
    return;
  }
  ctx.beginPath();
  traceRoundedRect(ctx, x, y, w, h, radii);
  ctx.clip();
}

export interface BorderGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
  radii: CornerRadiiPx;
}

/**
 * Computes exact stroke path rectangle and corner radii so 'inside', 'center',
 * and 'outside' borders hug the rounded clipping shape cleanly without square edges.
 */
export function computeBorderGeometry(
  x: number,
  y: number,
  w: number,
  h: number,
  radii: CornerRadiiPx,
  strokeWidthPx: number,
  position: BorderPosition
): BorderGeometry {
  const half = strokeWidthPx / 2;
  let offset = 0;
  if (position === 'inside') offset = -half;
  else if (position === 'outside') offset = half;

  const bw = Math.max(0.5, w + offset * 2);
  const bh = Math.max(0.5, h + offset * 2);
  const bx = x - offset;
  const by = y - offset;
  const adjusted: CornerRadiiPx = [
    Math.max(0, radii[0] + (radii[0] > 0.05 ? offset : 0)),
    Math.max(0, radii[1] + (radii[1] > 0.05 ? offset : 0)),
    Math.max(0, radii[2] + (radii[2] > 0.05 ? offset : 0)),
    Math.max(0, radii[3] + (radii[3] > 0.05 ? offset : 0)),
  ];
  return { x: bx, y: by, width: bw, height: bh, radii: adjusted };
}

export function mixBorderColor(hexA: string, hexB: string, mixPct: number): string {
  const p = clamp(mixPct / 100, 0, 1);
  if (p <= 0.001) return hexA;
  if (p >= 0.999) return hexB;
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const r = Math.round(a.r + (b.r - a.r) * p);
  const g = Math.round(a.g + (b.g - a.g) * p);
  const bl = Math.round(a.b + (b.b - a.b) * p);
  return `rgb(${r}, ${g}, ${bl})`;
}

export function getBorderDashPattern(style: BorderStyle, strokeWidthPx: number): number[] {
  const w = Math.max(1, strokeWidthPx);
  if (style === 'dashed') return [w * 3, w * 2];
  if (style === 'dotted') return [0.1, w * 2];
  return [];
}

/**
 * Draws a curved border matching the rounded-rectangle mask geometry.
 * Automatically restores lineDash, lineCap, and globalAlpha.
 */
export function drawRoundedBorder(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: CornerRadiiPx,
  border: {
    color: string;
    colorAnimTarget?: string;
    colorMix?: number;
    widthPx: number;
    opacity: number;
    style: BorderStyle;
    position: BorderPosition;
  }
): void {
  if (border.widthPx <= 0.05 || border.opacity <= 0.005) return;
  const geom = computeBorderGeometry(x, y, w, h, radii, border.widthPx, border.position);
  const strokeColor = mixBorderColor(
    border.color,
    border.colorAnimTarget || border.color,
    border.colorMix ?? 0
  );

  ctx.save();
  ctx.globalAlpha *= clamp(border.opacity, 0, 1);
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = border.widthPx;
  ctx.lineJoin = 'round';
  ctx.lineCap = border.style === 'dotted' ? 'round' : 'butt';
  const dash = getBorderDashPattern(border.style, border.widthPx);
  if (dash.length > 0) ctx.setLineDash(dash);

  const cached = getCachedRoundedRectPath(
    geom.x,
    geom.y,
    geom.width,
    geom.height,
    geom.radii
  );
  if (cached) {
    ctx.stroke(cached);
  } else {
    ctx.beginPath();
    traceRoundedRect(ctx, geom.x, geom.y, geom.width, geom.height, geom.radii);
    ctx.stroke();
  }
  ctx.restore();
}
