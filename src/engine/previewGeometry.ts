import {
  ExportScalingMode,
  GuideSettings,
  MediaAsset,
  ProjectData,
  TimelineClip,
  TimelineTrack,
} from '../types/editor';
import { clamp } from '../utils/format';
import { evaluateTransform } from './keyframes';
import { buildCanvasFontString } from './fontManager';
import { applyTextTransform } from './textRenderer';

export interface Point2D {
  x: number; // % of canvas width (0..100)
  y: number; // % of canvas height (0..100)
}

export interface RectPct {
  x: number; // % of canvas width (left)
  y: number; // % of canvas height (top)
  width: number; // % of canvas width
  height: number; // % of canvas height
}

/**
 * Exact oriented bounding box (OBB) geometry for a visible visual clip on the preview canvas.
 * Mirrors the exact transform order used by `renderer.ts` and `textRenderer.ts`:
 *   translate(cx + pivotX, cy + pivotY) -> rotate(rotationDeg) -> scale(scaleX, scaleY) -> translate(-pivotX, -pivotY)
 * Stored in canvas pixels for exact rotation math, plus precomputed normalized % corners (0..100)
 * for resolution-independent SVG/DOM rendering.
 */
export interface ClipVisualGeometry {
  clipId: string;
  trackId: string;
  trackName: string;
  name: string;
  kind: TimelineClip['kind'];
  canvasW: number;
  canvasH: number;
  // Unscaled content box in local coords relative to (cx, cy) before anchor pivot / rotation / scale
  localLeft: number;
  localTop: number;
  localWidth: number;
  localHeight: number;
  // Transform center & anchor pivot in canvas px
  cx: number;
  cy: number;
  pivotX: number;
  pivotY: number;
  rotationDeg: number;
  scaleX: number; // includes transition/animation scale, excludes flip sign
  scaleY: number;
  flipH: boolean;
  flipV: boolean;
  // Evaluated base transform values (useful for live HUD & delta math)
  evalPosX: number;
  evalPosY: number;
  evalScaleX: number;
  evalScaleY: number;
  evalRotation: number;
  evalAnchorX: number;
  evalAnchorY: number;
  opacity: number;
  locked: boolean;
  // Precomputed transformed world corners in canvas % (0..100): [TL, TR, BR, BL]
  cornersPct: [Point2D, Point2D, Point2D, Point2D];
  // Edge midpoints in canvas % (0..100): [T, R, B, L]
  edgesPct: [Point2D, Point2D, Point2D, Point2D];
  // Anchor pivot point in canvas % (0..100)
  anchorPct: Point2D;
  // Center of the oriented bounding box in canvas % (0..100)
  boxCenterPct: Point2D;
  // Axis-aligned bounding box in canvas % for fast broadphase & marquee intersection
  aabbPct: RectPct;
  // Display dimensions in canvas % (approx rotated-unaware scaled width/height)
  scaledWidthPct: number;
  scaledHeightPct: number;
}

export type TextMeasureFn = (
  textLines: string[],
  fontStr: string,
  fontSizePx: number,
  letterSpacingPx: number,
  wordSpacingPx: number,
  kerning: boolean
) => number[];

// Reusable offscreen measurement context for exact text hit-testing without allocating per frame
let cachedMeasureCtx: CanvasRenderingContext2D | null | undefined;

function getBrowserMeasureCtx(): CanvasRenderingContext2D | null {
  if (cachedMeasureCtx !== undefined) return cachedMeasureCtx;
  if (typeof document === 'undefined') {
    cachedMeasureCtx = null;
    return null;
  }
  const c = document.createElement('canvas');
  cachedMeasureCtx = c.getContext('2d');
  return cachedMeasureCtx;
}

export function defaultMeasureTextLines(
  textLines: string[],
  fontStr: string,
  fontSizePx: number,
  letterSpacingPx: number,
  wordSpacingPx: number,
  kerning: boolean
): number[] {
  const ctx = getBrowserMeasureCtx();
  if (!ctx) {
    // Deterministic fallback for headless Node unit tests (approx 0.56em average glyph advance)
    return textLines.map((line) =>
      Math.max(
        40,
        line.length * (fontSizePx * 0.56 + Math.max(-2, letterSpacingPx)) +
          (line.split(/\s+/).length - 1) * wordSpacingPx
      )
    );
  }
  ctx.save();
  ctx.font = fontStr;
  const ext = ctx as CanvasRenderingContext2D & {
    letterSpacing?: string;
    wordSpacing?: string;
    fontKerning?: 'auto' | 'normal' | 'none';
  };
  if ('letterSpacing' in ext) ext.letterSpacing = `${letterSpacingPx.toFixed(2)}px`;
  if ('wordSpacing' in ext) ext.wordSpacing = `${wordSpacingPx.toFixed(2)}px`;
  if ('fontKerning' in ext) ext.fontKerning = kerning ? 'normal' : 'none';
  const widths = textLines.map((line) => Math.max(0, ctx.measureText(line).width));
  ctx.restore();
  return widths;
}

/**
 * Forward transforms a point in unscaled local coordinates (relative to clip cx, cy)
 * into canvas pixel coordinates.
 */
export function localToCanvasPx(
  lx: number,
  ly: number,
  geom: Pick<
    ClipVisualGeometry,
    'cx' | 'cy' | 'pivotX' | 'pivotY' | 'rotationDeg' | 'scaleX' | 'scaleY' | 'flipH' | 'flipV'
  >
): Point2D {
  const fx = geom.flipH ? -1 : 1;
  const fy = geom.flipV ? -1 : 1;
  const sx = Math.max(0.01, Math.abs(geom.scaleX)) * fx;
  const sy = Math.max(0.01, Math.abs(geom.scaleY)) * fy;
  const shiftedX = (lx - geom.pivotX) * sx;
  const shiftedY = (ly - geom.pivotY) * sy;
  const rad = (geom.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: geom.cx + geom.pivotX + shiftedX * cos - shiftedY * sin,
    y: geom.cy + geom.pivotY + shiftedX * sin + shiftedY * cos,
  };
}

/**
 * Inverse transforms a canvas pixel coordinate into unscaled local coordinates
 * (relative to clip cx, cy). O(1), zero pixel scanning.
 */
export function canvasPxToLocal(
  px: number,
  py: number,
  geom: Pick<
    ClipVisualGeometry,
    'cx' | 'cy' | 'pivotX' | 'pivotY' | 'rotationDeg' | 'scaleX' | 'scaleY' | 'flipH' | 'flipV'
  >
): Point2D {
  const dx = px - (geom.cx + geom.pivotX);
  const dy = py - (geom.cy + geom.pivotY);
  const rad = (-geom.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rx = dx * cos - dy * sin;
  const ry = dx * sin + dy * cos;
  const fx = geom.flipH ? -1 : 1;
  const fy = geom.flipV ? -1 : 1;
  const sx = Math.max(0.01, Math.abs(geom.scaleX)) * fx;
  const sy = Math.max(0.01, Math.abs(geom.scaleY)) * fy;
  return {
    x: rx / sx + geom.pivotX,
    y: ry / sy + geom.pivotY,
  };
}

export function computeClipGeometry(
  clip: TimelineClip,
  track: TimelineTrack,
  time: number,
  canvasW: number,
  canvasH: number,
  mediaMap: Map<string, MediaAsset>,
  options?: {
    scalingMode?: ExportScalingMode;
    measureText?: TextMeasureFn;
  }
): ClipVisualGeometry | null {
  if (!track.visible || track.kind === 'audio' || clip.kind === 'audio') return null;
  if (time < clip.startTime || time > clip.startTime + clip.duration) return null;

  const localTime = clamp(time - clip.startTime, 0, clip.duration);
  const evalT = evaluateTransform(clip, localTime);
  const scalingMode: ExportScalingMode = options?.scalingMode ?? 'fit';
  const measureText = options?.measureText ?? defaultMeasureTextLines;

  let localLeft = 0;
  let localTop = 0;
  let localWidth = canvasW;
  let localHeight = canvasH;
  let cx = canvasW / 2 + (evalT.positionX / 100) * canvasW;
  let cy = canvasH / 2 + (evalT.positionY / 100) * canvasH;
  let pivotX = 0;
  let pivotY = 0;
  let effectiveAlpha = clamp(evalT.opacity, 0, 1);
  let transScale = 1;
  let transOffsetX = 0;
  let flipH = clip.transform.flipH;
  let flipV = clip.transform.flipV;

  if (clip.kind === 'text') {
    const style = clip.textStyle;
    if (!style || !style.text) return null;
    const baseScale = canvasH / 720;
    const fontSize = Math.max(10, evalT.fontSize * baseScale);
    const letterSpPx = evalT.letterSpacing * baseScale;
    const wordSpPx = evalT.wordSpacing * baseScale;
    const paraGapPx = evalT.paragraphSpacing * baseScale;
    const kerning = style.kerning ?? true;
    const lineH = fontSize * clamp(evalT.lineHeight, 0.75, 3);
    const fontStr = buildCanvasFontString(
      style.fontFamily,
      style.fontWeight,
      style.fontStyle ?? 'normal',
      fontSize
    );

    const transformedFull = applyTextTransform(style.text, style.textTransform);
    const rawLines = transformedFull.split('\n');
    const widths = measureText(rawLines, fontStr, fontSize, letterSpPx, wordSpPx, kerning);
    let maxW = 40;
    let totalH = 0;
    for (let i = 0; i < rawLines.length; i++) {
      if (widths[i] > maxW) maxW = widths[i];
      totalH +=
        lineH +
        (i < rawLines.length - 1 && rawLines[i].trim() === ''
          ? paraGapPx * 0.5
          : i < rawLines.length - 1
          ? paraGapPx
          : 0);
    }
    totalH = Math.max(lineH, totalH);
    const padX = fontSize * (style.backgroundPaddingX ?? 0.45);
    const padY = fontSize * (style.backgroundPaddingY ?? 0.25);

    localWidth = maxW + padX * 2;
    localHeight = totalH + padY * 2;
    localLeft = -maxW / 2 - padX;
    if (style.align === 'left') localLeft = -padX;
    if (style.align === 'right') localLeft = -maxW - padX;
    localTop = -totalH / 2 - padY;

    pivotX = ((evalT.anchorX - 50) / 100) * (canvasW * 0.4);
    pivotY = ((evalT.anchorY - 50) / 100) * (canvasH * 0.2);
    flipH = false;
    flipV = false;

    if (
      clip.transitionIn.type !== 'none' &&
      clip.transitionIn.duration > 0 &&
      localTime < clip.transitionIn.duration
    ) {
      effectiveAlpha *= clamp(localTime / clip.transitionIn.duration, 0, 1);
    }
    const rem = clip.duration - localTime;
    if (clip.transitionOut.type !== 'none' && clip.transitionOut.duration > 0 && rem < clip.transitionOut.duration) {
      effectiveAlpha *= clamp(rem / clip.transitionOut.duration, 0, 1);
    }
  } else {
    // Video, image, or color matte
    const cxPct = clamp(evalT.cropX, 0, 95);
    const cyPct = clamp(evalT.cropY, 0, 95);
    const cwPct = clamp(evalT.cropWidth, 5, 100 - cxPct);
    const chPct = clamp(evalT.cropHeight, 5, 100 - cyPct);

    // Match transition offsets & scale from renderer.ts
    const tIn = clip.transitionIn;
    if (tIn.type !== 'none' && tIn.duration > 0 && localTime < tIn.duration) {
      const p = clamp(localTime / tIn.duration, 0, 1);
      if (tIn.type === 'crossDissolve' || tIn.type === 'blur') effectiveAlpha *= p;
      else if (tIn.type === 'slideRight') transOffsetX -= (1 - p) * canvasW;
      else if (tIn.type === 'zoomIn') {
        transScale *= 0.65 + 0.35 * p;
        effectiveAlpha *= p;
      }
    }
    const rem = clip.duration - localTime;
    const tOut = clip.transitionOut;
    if (tOut.type !== 'none' && tOut.duration > 0 && rem < tOut.duration) {
      const p = clamp(rem / tOut.duration, 0, 1);
      if (tOut.type === 'crossDissolve' || tOut.type === 'blur') effectiveAlpha *= p;
      else if (tOut.type === 'slideRight') transOffsetX += (1 - p) * canvasW;
      else if (tOut.type === 'zoomIn') {
        transScale *= 1 + (1 - p) * 0.4;
        effectiveAlpha *= p;
      }
    }

    cx += transOffsetX;
    pivotX = ((evalT.anchorX - 50) / 100) * canvasW;
    pivotY = ((evalT.anchorY - 50) / 100) * canvasH;

    if (clip.kind === 'color') {
      localWidth = canvasW * (cwPct / 100);
      localHeight = canvasH * (chPct / 100);
    } else if (clip.mediaId) {
      const asset = mediaMap.get(clip.mediaId);
      const natW = asset && !asset.missing && asset.width > 0 ? asset.width : canvasW;
      const natH = asset && !asset.missing && asset.height > 0 ? asset.height : canvasH;
      const sw = Math.max(1, natW * (cwPct / 100));
      const sh = Math.max(1, natH * (chPct / 100));
      const srcAspect = sw / sh;
      const canvasAspect = canvasW / canvasH;
      let dw = canvasW;
      let dh = canvasH;
      if (scalingMode === 'fit') {
        if (srcAspect > canvasAspect) {
          dh = canvasW / srcAspect;
        } else {
          dw = canvasH * srcAspect;
        }
      }
      localWidth = dw;
      localHeight = dh;
    }
    localLeft = -localWidth / 2;
    localTop = -localHeight / 2;
  }

  if (effectiveAlpha <= 0.005) return null;

  const baseGeom = {
    cx,
    cy,
    pivotX,
    pivotY,
    rotationDeg: evalT.rotation,
    scaleX: evalT.scaleX * transScale,
    scaleY: evalT.scaleY * transScale,
    flipH,
    flipV,
  };

  const toPct = (pt: Point2D): Point2D => ({
    x: (pt.x / Math.max(1, canvasW)) * 100,
    y: (pt.y / Math.max(1, canvasH)) * 100,
  });

  const tl = localToCanvasPx(localLeft, localTop, baseGeom);
  const tr = localToCanvasPx(localLeft + localWidth, localTop, baseGeom);
  const br = localToCanvasPx(localLeft + localWidth, localTop + localHeight, baseGeom);
  const bl = localToCanvasPx(localLeft, localTop + localHeight, baseGeom);

  const midT = localToCanvasPx(localLeft + localWidth / 2, localTop, baseGeom);
  const midR = localToCanvasPx(localLeft + localWidth, localTop + localHeight / 2, baseGeom);
  const midB = localToCanvasPx(localLeft + localWidth / 2, localTop + localHeight, baseGeom);
  const midL = localToCanvasPx(localLeft, localTop + localHeight / 2, baseGeom);

  const centerLocal = localToCanvasPx(localLeft + localWidth / 2, localTop + localHeight / 2, baseGeom);

  const cornersPct: [Point2D, Point2D, Point2D, Point2D] = [
    toPct(tl),
    toPct(tr),
    toPct(br),
    toPct(bl),
  ];
  const edgesPct: [Point2D, Point2D, Point2D, Point2D] = [
    toPct(midT),
    toPct(midR),
    toPct(midB),
    toPct(midL),
  ];

  const xs = cornersPct.map((c) => c.x);
  const ys = cornersPct.map((c) => c.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);

  return {
    clipId: clip.id,
    trackId: track.id,
    trackName: track.name,
    name: clip.name,
    kind: clip.kind,
    canvasW,
    canvasH,
    localLeft,
    localTop,
    localWidth,
    localHeight,
    ...baseGeom,
    evalPosX: evalT.positionX,
    evalPosY: evalT.positionY,
    evalScaleX: evalT.scaleX,
    evalScaleY: evalT.scaleY,
    evalRotation: evalT.rotation,
    evalAnchorX: evalT.anchorX,
    evalAnchorY: evalT.anchorY,
    opacity: effectiveAlpha,
    locked: track.locked,
    cornersPct,
    edgesPct,
    anchorPct: toPct({ x: cx + pivotX, y: cy + pivotY }),
    boxCenterPct: toPct(centerLocal),
    aabbPct: {
      x: minX,
      y: minY,
      width: maxX - minX,
      height: maxY - minY,
    },
    scaledWidthPct: ((localWidth * Math.abs(baseGeom.scaleX)) / Math.max(1, canvasW)) * 100,
    scaledHeightPct: ((localHeight * Math.abs(baseGeom.scaleY)) / Math.max(1, canvasH)) * 100,
  };
}

/**
 * Returns geometries for all visible visual clips at `time` ordered TOPMOST-FIRST
 * (exact reverse of `renderer.ts` draw order, so index 0 is the topmost visual layer).
 */
export function computeVisibleClipGeometries(
  project: ProjectData,
  time: number,
  canvasW: number,
  canvasH: number,
  mediaMap?: Map<string, MediaAsset>,
  options?: {
    scalingMode?: ExportScalingMode;
    measureText?: TextMeasureFn;
  }
): ClipVisualGeometry[] {
  const map =
    mediaMap ??
    new Map<string, MediaAsset>(project.media.map((m) => [m.id, m]));

  // renderer.ts draws visible non-audio tracks reversed (bottom-to-top).
  // So iterating project.tracks in natural order (top-to-bottom) gives topmost-first!
  const out: ClipVisualGeometry[] = [];
  for (let ti = 0; ti < project.tracks.length; ti++) {
    const track = project.tracks[ti];
    if (!track.visible || track.kind === 'audio') continue;

    // Within a single track, renderer.ts sorts active clips by ascending startTime, so last drawn is topmost.
    const activeClips = project.clips
      .filter((c) => c.trackId === track.id && c.kind !== 'audio' && time >= c.startTime && time <= c.startTime + c.duration)
      .sort((a, b) => b.startTime - a.startTime);

    for (let ci = 0; ci < activeClips.length; ci++) {
      const geom = computeClipGeometry(activeClips[ci], track, time, canvasW, canvasH, map, options);
      if (geom) out.push(geom);
    }
  }
  return out;
}

/**
 * Exact O(1) hit-test against a clip's oriented bounding box in canvas percentage coords (0..100).
 * Optional `padPct` makes tiny thin text/overlays easier to grab.
 */
export function pointInOrientedBox(
  pctX: number,
  pctY: number,
  geom: ClipVisualGeometry,
  padPct = 0.6
): boolean {
  const px = (pctX / 100) * geom.canvasW;
  const py = (pctY / 100) * geom.canvasH;
  const local = canvasPxToLocal(px, py, geom);
  const padX = ((padPct / 100) * geom.canvasW) / Math.max(0.1, Math.abs(geom.scaleX));
  const padY = ((padPct / 100) * geom.canvasH) / Math.max(0.1, Math.abs(geom.scaleY));
  return (
    local.x >= geom.localLeft - padX &&
    local.x <= geom.localLeft + geom.localWidth + padX &&
    local.y >= geom.localTop - padY &&
    local.y <= geom.localTop + geom.localHeight + padY
  );
}

/**
 * Returns ALL overlapping visible clips under the pointer location, ordered topmost-first.
 */
export function hitTestPreviewPoint(
  pctX: number,
  pctY: number,
  geometries: ClipVisualGeometry[],
  padPct = 0.6
): ClipVisualGeometry[] {
  const hits: ClipVisualGeometry[] = [];
  for (let i = 0; i < geometries.length; i++) {
    const g = geometries[i];
    if (pointInOrientedBox(pctX, pctY, g, padPct)) {
      hits.push(g);
    }
  }
  return hits;
}

/**
 * Checks whether a drag-selection marquee rectangle (in canvas %) overlaps a clip's AABB.
 */
export function rectsIntersect(marquee: RectPct, geom: ClipVisualGeometry): boolean {
  const b = geom.aabbPct;
  return (
    marquee.x < b.x + b.width &&
    marquee.x + marquee.width > b.x &&
    marquee.y < b.y + b.height &&
    marquee.y + marquee.height > b.y
  );
}

export interface SnapResult {
  posX: number;
  posY: number;
  guideX: number | null; // canvas % line (0..100)
  guideY: number | null; // canvas % line (0..100)
}

/**
 * Magnetic snap helper for direct preview dragging.
 * Operates in clip positionX/positionY offsets (-100..100 from canvas center).
 */
export function applyCanvasSnap(
  posX: number,
  posY: number,
  guides: GuideSettings,
  marginX = 5,
  marginY = 5,
  thresholdPct = 2.0
): SnapResult {
  let nextX = clamp(posX, -100, 100);
  let nextY = clamp(posY, -100, 100);
  let guideX: number | null = null;
  let guideY: number | null = null;

  const targetsX = [
    ...(guides.snapToCenter ? [0] : []),
    ...(guides.snapToGuides ? [-50 + marginX, 50 - marginX, -16.67, 16.67, -33.33, 33.33] : []),
  ];
  const targetsY = [
    ...(guides.snapToCenter ? [0] : []),
    ...(guides.snapToGuides ? [-50 + marginY, 50 - marginY, -16.67, 16.67, -33.33, 33.33] : []),
  ];

  for (const t of targetsX) {
    if (Math.abs(nextX - t) <= thresholdPct) {
      nextX = t;
      guideX = 50 + t;
      break;
    }
  }
  for (const t of targetsY) {
    if (Math.abs(nextY - t) <= thresholdPct) {
      nextY = t;
      guideY = 50 + t;
      break;
    }
  }

  return { posX: nextX, posY: nextY, guideX, guideY };
}

/**
 * Computes pointer rotation angle in degrees around the clip's anchor pivot.
 * Supports Shift modifier to snap rotation to 15° increments.
 */
export function computeRotationFromPointer(
  anchorPct: Point2D,
  pointerPct: Point2D,
  canvasW: number,
  canvasH: number,
  startAnchorAngleDeg: number,
  startRotationDeg: number,
  shiftSnap: boolean
): number {
  const dx = ((pointerPct.x - anchorPct.x) / 100) * canvasW;
  const dy = ((pointerPct.y - anchorPct.y) / 100) * canvasH;
  const curAngle = (Math.atan2(dy, dx) * 180) / Math.PI;
  let next = startRotationDeg + (curAngle - startAnchorAngleDeg);
  if (shiftSnap) {
    next = Math.round(next / 15) * 15;
  }
  // Normalize to [-360, 360] keeping continuous feel
  while (next > 180) next -= 360;
  while (next < -180) next += 360;
  return Number(next.toFixed(1));
}
