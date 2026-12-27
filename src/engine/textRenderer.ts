import {
  EasingType,
  Keyframe,
  KeyframeProperty,
  KineticOrder,
  TextStyle,
  TimelineClip,
} from '../types/editor';
import { clamp, hexToRgb, uid } from '../utils/format';
import { applyEasing, evaluateTransform } from './keyframes';
import { buildCanvasFontString } from './fontManager';
import {
  CornerRadiiPx,
  drawRoundedBorder,
  hasAnyRoundedCorner,
  resolveCornerRadiiPct,
  resolveCornerRadiiPx,
  shouldDrawClipBorder,
  traceRoundedRect,
} from './cornerMask';
import { evaluateClipAnimations } from './clipAnimations';

interface TextBitmapCacheEntry {
  canvas: HTMLCanvasElement;
  drawOffsetX: number;
  drawOffsetY: number;
  lastUsed: number;
}

let maxTextCache = 24;
const textBitmapCache = new Map<string, TextBitmapCacheEntry>();
let cacheTick = 0;

export function setTextBitmapCacheLimit(limit: number): void {
  maxTextCache = Math.max(4, Math.min(96, Math.floor(limit)));
  if (textBitmapCache.size > maxTextCache) {
    trimTextBitmapCache(maxTextCache);
  }
}

export function trimTextBitmapCache(keepCount: number): number {
  const target = Math.max(0, Math.floor(keepCount));
  let removed = 0;
  while (textBitmapCache.size > target) {
    let oldestKey = '';
    let oldestTick = Infinity;
    textBitmapCache.forEach((v, k) => {
      if (v.lastUsed < oldestTick) {
        oldestTick = v.lastUsed;
        oldestKey = k;
      }
    });
    if (!oldestKey) break;
    const entry = textBitmapCache.get(oldestKey);
    if (entry) {
      entry.canvas.width = 0;
      entry.canvas.height = 0;
    }
    textBitmapCache.delete(oldestKey);
    removed++;
  }
  return removed;
}

export function getTextBitmapCacheStats(): { count: number; approxBytes: number; limit: number } {
  let approxBytes = 0;
  textBitmapCache.forEach((entry) => {
    approxBytes += entry.canvas.width * entry.canvas.height * 4;
  });
  return { count: textBitmapCache.size, approxBytes, limit: maxTextCache };
}

export function clearTextBitmapCache(): void {
  textBitmapCache.forEach((entry) => {
    entry.canvas.width = 0;
    entry.canvas.height = 0;
  });
  textBitmapCache.clear();
  cacheTick = 0;
}

function getCacheEntry(key: string): TextBitmapCacheEntry | undefined {
  const entry = textBitmapCache.get(key);
  if (entry) {
    entry.lastUsed = ++cacheTick;
  }
  return entry;
}

function setCacheEntry(key: string, entry: Omit<TextBitmapCacheEntry, 'lastUsed'>): void {
  if (textBitmapCache.size >= maxTextCache) {
    trimTextBitmapCache(maxTextCache - 1);
  }
  textBitmapCache.set(key, { ...entry, lastUsed: ++cacheTick });
}

function mixHexColors(hexA: string, hexB: string, t: number): string {
  const p = clamp(t, 0, 1);
  if (p <= 0.001) return hexA;
  if (p >= 0.999) return hexB;
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const r = Math.round(a.r + (b.r - a.r) * p);
  const g = Math.round(a.g + (b.g - a.g) * p);
  const bl = Math.round(a.b + (b.b - a.b) * p);
  return `rgb(${r}, ${g}, ${bl})`;
}

export function applyTextTransform(
  text: string,
  transform?: TextStyle['textTransform']
): string {
  if (!transform || transform === 'none') return text;
  if (transform === 'uppercase') return text.toUpperCase();
  if (transform === 'lowercase') return text.toLowerCase();
  return text.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function computeOrderIndex(index: number, count: number, order: KineticOrder): number {
  if (count <= 1) return 0;
  switch (order) {
    case 'reverse':
      return count - 1 - index;
    case 'center': {
      const mid = (count - 1) / 2;
      return Math.abs(index - mid) * 2;
    }
    case 'random': {
      // Deterministic hash so frames stay stable during scrubbing & export
      const x = Math.sin((index + 1) * 12.9898 + count * 78.233) * 43758.5453;
      return (x - Math.floor(x)) * (count - 1);
    }
    case 'forward':
    default:
      return index;
  }
}

function buildFillStyle(
  ctx: CanvasRenderingContext2D,
  style: TextStyle,
  solidColor: string,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number
): string | CanvasGradient {
  if (style.fillMode !== 'gradient') return solidColor;
  const start = style.gradientStart || solidColor;
  const end = style.gradientEnd || '#a855f7';
  const angleRad = ((style.gradientAngle ?? 90) * Math.PI) / 180;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const span = Math.max(20, Math.hypot(maxX - minX, maxY - minY) / 2);
  const dx = Math.cos(angleRad) * span;
  const dy = Math.sin(angleRad) * span;
  const grad = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
  grad.addColorStop(0, start);
  grad.addColorStop(1, end);
  return grad;
}

function applyCanvasTextSpacing(
  ctx: CanvasRenderingContext2D,
  letterSpacingPx: number,
  wordSpacingPx: number,
  kerning: boolean
) {
  const ext = ctx as CanvasRenderingContext2D & {
    letterSpacing?: string;
    wordSpacing?: string;
    fontKerning?: 'auto' | 'normal' | 'none';
  };
  if ('letterSpacing' in ext) {
    ext.letterSpacing = `${letterSpacingPx.toFixed(2)}px`;
  }
  if ('wordSpacing' in ext) {
    ext.wordSpacing = `${wordSpacingPx.toFixed(2)}px`;
  }
  if ('fontKerning' in ext) {
    ext.fontKerning = kerning ? 'normal' : 'none';
  }
}

interface TextLineLayout {
  text: string;
  y: number;
  width: number;
  paragraphBreakAfter: boolean;
}

function computeLineLayouts(
  ctx: CanvasRenderingContext2D,
  rawLines: string[],
  fontSize: number,
  lineHeightMult: number,
  paraGapPx: number
): { lines: TextLineLayout[]; totalHeight: number; maxWidth: number } {
  const lineH = fontSize * clamp(lineHeightMult, 0.75, 3);
  const items: TextLineLayout[] = [];
  let cursorY = 0;
  let maxWidth = 0;
  for (let i = 0; i < rawLines.length; i++) {
    const text = rawLines[i];
    const w = Math.max(0, ctx.measureText(text).width);
    if (w > maxWidth) maxWidth = w;
    const isParaBreak = i < rawLines.length - 1 && (text.trim() === '' || rawLines[i + 1].trim() === '');
    items.push({ text, y: cursorY + lineH / 2, width: w, paragraphBreakAfter: isParaBreak });
    cursorY += lineH + (i < rawLines.length - 1 && text.trim() === '' ? paraGapPx * 0.5 : i < rawLines.length - 1 ? paraGapPx : 0);
  }
  const totalHeight = Math.max(lineH, cursorY);
  const offset = -totalHeight / 2;
  for (let i = 0; i < items.length; i++) {
    items[i].y += offset;
  }
  return { lines: items, totalHeight, maxWidth: Math.max(40, maxWidth) };
}

function getMaskClipRect(
  progress01: number,
  direction: NonNullable<TextStyle['maskDirection']>,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number
): [number, number, number, number] {
  const p = clamp(progress01, 0, 1);
  switch (direction) {
    case 'right':
      return [boxX + boxW * (1 - p), boxY, boxW * p, boxH];
    case 'top':
      return [boxX, boxY, boxW, boxH * p];
    case 'bottom':
      return [boxX, boxY + boxH * (1 - p), boxW, boxH * p];
    case 'center': {
      const w = boxW * p;
      return [boxX + (boxW - w) / 2, boxY, w, boxH];
    }
    case 'left':
    default:
      return [boxX, boxY, boxW * p, boxH];
  }
}

export interface DrawTextOptions {
  lowPerfPlayback?: boolean;
}

/**
 * Renders a text clip with full typography styling, keyframed properties,
 * kinetic word/character animations, subtitle word highlighting, and offscreen
 * bitmap caching for static/settled frames on low-end PCs.
 */
export function drawTextOverlay(
  ctx: CanvasRenderingContext2D,
  clip: TimelineClip,
  localTime: number,
  width: number,
  height: number,
  options?: DrawTextOptions
): void {
  const style = clip.textStyle;
  if (!style || !style.text) return;

  const lowPerf = Boolean(options?.lowPerfPlayback);
  const evalT = evaluateTransform(clip, localTime);
  const baseScale = height / 720;

  const animDuration = Math.max(0.05, Math.min(clip.duration, style.animationDuration ?? 0.5));
  const animDelay = clamp(style.animationDelay ?? 0, 0, Math.max(0, clip.duration - 0.05));
  const animEasing: EasingType = style.animationEasing ?? 'easeOut';
  const animDir = style.animationDirection ?? 'both';
  const activeTime = localTime - animDelay;

  let alpha = evalT.opacity;
  let animOffsetX = 0;
  let animOffsetY = 0;
  let animScale = 1;
  let extraLetterSpacing = 0;
  let maskProgress01 = clamp(evalT.maskProgress / 100, 0, 1);
  let typewriterChars: number | null = null;

  const calcEnterP = () => {
    if (activeTime <= 0) return 0;
    if (activeTime >= animDuration) return 1;
    return applyEasing(activeTime / animDuration, animEasing);
  };
  const calcExitP = () => {
    const rem = clip.duration - localTime;
    if (rem >= animDuration) return 1;
    if (rem <= 0) return 0;
    return applyEasing(rem / animDuration, animEasing);
  };

  const enterP = animDir === 'out' ? 1 : calcEnterP();
  const exitP = animDir === 'in' ? 1 : calcExitP();
  const isKineticBlock =
    style.animation === 'wordReveal' ||
    style.animation === 'charReveal' ||
    style.kineticMode === 'word' ||
    style.kineticMode === 'char';

  // Block-level preset animation (skipped if pure kinetic mode overrides it unless block preset is tracking/typewriter/mask)
  if (!isKineticBlock || style.animation === 'trackingExpand' || style.animation === 'maskReveal' || style.animation === 'typewriter') {
    switch (style.animation) {
      case 'fade':
      case 'fadeInOut':
        alpha *= Math.min(enterP, exitP);
        break;
      case 'slideUp':
        animOffsetY += (1 - enterP) * (height * 0.08) - (1 - exitP) * (height * 0.06);
        alpha *= Math.min(enterP, exitP);
        break;
      case 'slideDown':
        animOffsetY -= (1 - enterP) * (height * 0.08) - (1 - exitP) * (height * 0.06);
        alpha *= Math.min(enterP, exitP);
        break;
      case 'slideLeft':
        animOffsetX += (1 - enterP) * (width * 0.09) - (1 - exitP) * (width * 0.07);
        alpha *= Math.min(enterP, exitP);
        break;
      case 'slideRight':
        animOffsetX -= (1 - enterP) * (width * 0.09) - (1 - exitP) * (width * 0.07);
        alpha *= Math.min(enterP, exitP);
        break;
      case 'zoomIn':
        animScale *= 0.6 + 0.4 * enterP;
        alpha *= Math.min(enterP, exitP);
        break;
      case 'zoomOut':
        animScale *= 1.35 - 0.35 * enterP;
        alpha *= Math.min(enterP, exitP);
        break;
      case 'pop': {
        const overshoot = enterP < 1 ? 0.55 + 0.52 * enterP : 1;
        animScale *= overshoot > 1 && enterP > 0.7 ? 1 + (1 - enterP) * 0.25 : overshoot;
        alpha *= clamp(Math.min(enterP * 1.4, exitP), 0, 1);
        break;
      }
      case 'trackingExpand':
        extraLetterSpacing = (1 - enterP) * 18;
        alpha *= Math.min(enterP, exitP);
        break;
      case 'maskReveal':
        maskProgress01 *= Math.min(enterP, exitP);
        break;
      case 'typewriter': {
        const fullText = applyTextTransform(style.text, style.textTransform);
        const typeSpan = Math.max(0.2, style.animationDuration ?? Math.min(2.2, clip.duration * 0.75));
        const p = clamp(activeTime / typeSpan, 0, 1);
        typewriterChars = Math.max(0, Math.round(p * fullText.length));
        break;
      }
      case 'none':
      default:
        break;
    }
  }

  // Apply CapRocket-style In / Out / Combo animations on top of the cached bitmap!
  const clipAnim = evaluateClipAnimations(clip, localTime, width, height);
  alpha *= clipAnim.alpha;
  animOffsetX += clipAnim.offsetX;
  animOffsetY += clipAnim.offsetY;
  if (clipAnim.wipeIn01 !== null) {
    maskProgress01 = Math.min(maskProgress01, clipAnim.wipeIn01);
  } else if (clipAnim.wipeOut01 !== null) {
    maskProgress01 = Math.min(maskProgress01, clipAnim.wipeOut01);
  }

  // Transition opacity fade support
  if (clip.transitionIn.type !== 'none' && clip.transitionIn.duration > 0 && localTime < clip.transitionIn.duration) {
    alpha *= clamp(localTime / clip.transitionIn.duration, 0, 1);
  }
  const rem = clip.duration - localTime;
  if (clip.transitionOut.type !== 'none' && clip.transitionOut.duration > 0 && rem < clip.transitionOut.duration) {
    alpha *= clamp(rem / clip.transitionOut.duration, 0, 1);
  }

  if (alpha <= 0.002 || maskProgress01 <= 0.002) return;

  const fontSize = Math.max(10, evalT.fontSize * baseScale);
  const cx = width / 2 + (evalT.positionX / 100) * width + animOffsetX;
  const cy = height / 2 + (evalT.positionY / 100) * height + animOffsetY;
  const pivotX = ((evalT.anchorX - 50) / 100) * (width * 0.4);
  const pivotY = ((evalT.anchorY - 50) / 100) * (height * 0.2);

  const fontStr = buildCanvasFontString(
    style.fontFamily,
    style.fontWeight,
    style.fontStyle ?? 'normal',
    fontSize
  );
  const letterSpPx = (evalT.letterSpacing + extraLetterSpacing) * baseScale;
  const wordSpPx = evalT.wordSpacing * baseScale;
  const paraGapPx = evalT.paragraphSpacing * baseScale;
  const kerning = style.kerning ?? true;

  const transformedFull = applyTextTransform(style.text, style.textTransform);
  const displayText =
    typewriterChars !== null ? transformedFull.slice(0, typewriterChars) : transformedFull;
  if (!displayText && typewriterChars !== null) return;

  const solidColor = mixHexColors(
    style.color,
    style.colorAnimTarget || style.color,
    evalT.colorMix / 100
  );

  // Determine whether subtitle word highlight is currently active
  const hasWordTimings = Boolean(style.wordTimings && style.wordTimings.length > 0);
  let activeWordIdx = -1;
  if (hasWordTimings && style.wordTimings) {
    for (let i = 0; i < style.wordTimings.length; i++) {
      const wt = style.wordTimings[i];
      if (localTime >= wt.start && localTime <= wt.end) {
        activeWordIdx = i;
        break;
      }
    }
  }

  // Decide kinetic unit rendering mode (gracefully degrade >160 chars to word mode on low-end playback)
  let effectiveKinetic: 'block' | 'word' | 'char' =
    style.kineticMode && style.kineticMode !== 'block'
      ? style.kineticMode
      : style.animation === 'wordReveal'
      ? 'word'
      : style.animation === 'charReveal'
      ? 'char'
      : 'block';

  if (lowPerf && effectiveKinetic === 'char' && displayText.length > 160) {
    effectiveKinetic = 'word';
  }

  const effectiveBlur = lowPerf ? 0 : Math.max(0, (evalT.textBlur + clipAnim.blurPx) * baseScale);
  const useShadow = style.shadow && evalT.shadowOpacity > 0.01 && !lowPerf;
  const useGlow = Boolean(style.glowEnabled && evalT.glowOpacity > 0.01 && !lowPerf);

  // Attempt offscreen bitmap cache for non-kinetic, non-word-highlight, non-typewriter static frames
  const canUseBitmapCache =
    effectiveKinetic === 'block' &&
    activeWordIdx === -1 &&
    typewriterChars === null &&
    maskProgress01 >= 0.999 &&
    !hasWordTimings;

  const cacheKey = canUseBitmapCache
    ? [
        clip.id,
        displayText,
        fontStr,
        style.align,
        letterSpPx.toFixed(1),
        wordSpPx.toFixed(1),
        evalT.lineHeight.toFixed(2),
        paraGapPx.toFixed(1),
        kerning ? 1 : 0,
        solidColor,
        style.fillMode || 'solid',
        style.gradientStart || '',
        style.gradientEnd || '',
        style.gradientAngle ?? 90,
        style.strokeColor,
        evalT.strokeWidth.toFixed(1),
        useShadow ? 1 : 0,
        style.shadowColor || '#000',
        style.shadowBlur ?? 10,
        style.shadowOffsetX ?? 0,
        style.shadowOffsetY ?? 3,
        evalT.shadowOpacity.toFixed(2),
        useGlow ? 1 : 0,
        style.glowColor || '#a855f7',
        style.glowBlur ?? 18,
        evalT.glowOpacity.toFixed(2),
        effectiveBlur.toFixed(1),
        style.backgroundEnabled ? 1 : 0,
        style.backgroundColor,
        evalT.backgroundOpacity.toFixed(2),
        style.backgroundPaddingX ?? 0.45,
        style.backgroundPaddingY ?? 0.25,
        style.backgroundRadius ?? 10,
        style.backgroundMode || 'box',
        style.backgroundFillMode || 'solid',
        style.backgroundGradientStart || '',
        style.backgroundGradientEnd || '',
        style.backgroundGradientAngle ?? 135,
        style.backgroundAccentColor || '',
        style.backgroundShadow ? 1 : 0,
        style.backgroundMinWidthPct ?? 0,
        style.backgroundBorderColor || '',
        style.backgroundBorderWidth ?? 0,
        clip.transform.cornerBypass ? 1 : 0,
        clip.transform.cornersLinked === false ? 0 : 1,
        evalT.cornerRadius.toFixed(1),
        evalT.cornerRadiusTL.toFixed(1),
        evalT.cornerRadiusTR.toFixed(1),
        evalT.cornerRadiusBR.toFixed(1),
        evalT.cornerRadiusBL.toFixed(1),
        clip.transform.border?.enabled ? 1 : 0,
        clip.transform.border?.color || '',
        clip.transform.border?.colorAnimTarget || '',
        evalT.borderColorMix.toFixed(1),
        evalT.borderWidth.toFixed(1),
        evalT.borderOpacity.toFixed(2),
        clip.transform.border?.style || 'solid',
        clip.transform.border?.position || 'inside',
        lowPerf ? 1 : 0,
      ].join('|')
    : '';

  ctx.save();
  ctx.globalAlpha = clamp(alpha, 0, 1);
  if (style.blendMode && style.blendMode !== 'source-over') {
    ctx.globalCompositeOperation = style.blendMode;
  }
  ctx.translate(cx + pivotX, cy + pivotY);
  ctx.rotate(((evalT.rotation + clipAnim.rotationDeg) * Math.PI) / 180);
  ctx.scale(evalT.scaleX * animScale * clipAnim.scaleX, evalT.scaleY * animScale * clipAnim.scaleY);
  ctx.translate(-pivotX, -pivotY);

  if (canUseBitmapCache) {
    const cached = getCacheEntry(cacheKey);
    if (cached) {
      ctx.drawImage(cached.canvas, cached.drawOffsetX, cached.drawOffsetY);
      ctx.restore();
      return;
    }
  }

  // Prepare typography metrics on ctx (or scratch offscreen canvas when caching)
  const measureAndRender = (
    targetCtx: CanvasRenderingContext2D,
    translateX: number,
    translateY: number
  ) => {
    targetCtx.save();
    targetCtx.translate(translateX, translateY);
    targetCtx.font = fontStr;
    targetCtx.textBaseline = 'middle';
    targetCtx.textAlign = style.align;
    applyCanvasTextSpacing(targetCtx, letterSpPx, wordSpPx, kerning);

    const rawLines = displayText.split('\n');
    const layout = computeLineLayouts(targetCtx, rawLines, fontSize, evalT.lineHeight, paraGapPx);
    const padX = fontSize * (style.backgroundPaddingX ?? 0.45);
    const padY = fontSize * (style.backgroundPaddingY ?? 0.25);

    let boxX = -layout.maxWidth / 2 - padX;
    if (style.align === 'left') boxX = -padX;
    if (style.align === 'right') boxX = -layout.maxWidth - padX;
    const boxY = -layout.totalHeight / 2 - padY;
    const boxW = layout.maxWidth + padX * 2;
    const boxH = layout.totalHeight + padY * 2;

    if (maskProgress01 < 0.999) {
      const [mx, my, mw, mh] = getMaskClipRect(
        maskProgress01,
        style.maskDirection ?? 'left',
        boxX - 24 * baseScale,
        boxY - 24 * baseScale,
        boxW + 48 * baseScale,
        boxH + 48 * baseScale
      );
      targetCtx.beginPath();
      targetCtx.rect(mx, my, mw, mh);
      targetCtx.clip();
    }

    const bgMode = style.backgroundMode || 'box';
    const minPosterW =
      bgMode === 'banner'
        ? width * 0.96
        : bgMode === 'poster'
        ? Math.max(layout.maxWidth + padX * 2, width * clamp((style.backgroundMinWidthPct ?? 62) / 100, 0.2, 0.98))
        : (style.backgroundMinWidthPct ?? 0) > 0
        ? Math.max(layout.maxWidth + padX * 2, width * clamp((style.backgroundMinWidthPct ?? 0) / 100, 0.1, 0.98))
        : layout.maxWidth + padX * 2;
    const posterBoxW = Math.max(layout.maxWidth + padX * 2, minPosterW);
    const posterExtraY = bgMode === 'poster' ? padY * 0.45 : 0;
    const posterBoxH = layout.totalHeight + padY * 2 + posterExtraY * 2;
    let posterBoxX = -posterBoxW / 2;
    if (style.align === 'left' && bgMode !== 'banner') posterBoxX = -padX;
    if (style.align === 'right' && bgMode !== 'banner') posterBoxX = -posterBoxW + padX;
    const posterBoxY = -posterBoxH / 2;

    if (style.backgroundEnabled) {
      const textRadiiPct = resolveCornerRadiiPct(clip, evalT);
      const useCustomRadii =
        hasAnyRoundedCorner(textRadiiPct) || Boolean(clip.transform.cornerBypass);
      const bgRadiiPx: CornerRadiiPx = clip.transform.cornerBypass
        ? [0, 0, 0, 0]
        : bgMode === 'pill'
        ? [posterBoxH / 2, posterBoxH / 2, posterBoxH / 2, posterBoxH / 2]
        : bgMode === 'banner'
        ? [0, 0, 0, 0]
        : useCustomRadii
        ? resolveCornerRadiiPx(posterBoxW, posterBoxH, textRadiiPct)
        : (() => {
            const r = Math.min(
              Math.max(0, (style.backgroundRadius ?? (bgMode === 'poster' ? 18 : 10)) * baseScale),
              Math.min(posterBoxW, posterBoxH) / 2
            );
            return [r, r, r, r] as CornerRadiiPx;
          })();
      targetCtx.save();
      if (!lowPerf && (style.backgroundBlur ?? 0) > 0) {
        targetCtx.filter = `blur(${((style.backgroundBlur ?? 0) * baseScale * 0.25).toFixed(1)}px)`;
      }
      if (!lowPerf && style.backgroundShadow) {
        targetCtx.shadowColor = 'rgba(0,0,0,0.48)';
        targetCtx.shadowBlur = 20 * baseScale;
        targetCtx.shadowOffsetX = 0;
        targetCtx.shadowOffsetY = 8 * baseScale;
      }
      const bgAlpha = clamp(evalT.backgroundOpacity, 0, 1);
      if (style.backgroundFillMode === 'gradient') {
        const startRgb = hexToRgb(style.backgroundGradientStart || style.backgroundColor || '#1e1b4b');
        const endRgb = hexToRgb(style.backgroundGradientEnd || '#7c3aed');
        const rad = (((style.backgroundGradientAngle ?? 135) - 90) * Math.PI) / 180;
        const cxG = posterBoxX + posterBoxW / 2;
        const cyG = posterBoxY + posterBoxH / 2;
        const rG = Math.hypot(posterBoxW, posterBoxH) / 2;
        const grad = targetCtx.createLinearGradient(
          cxG - Math.cos(rad) * rG,
          cyG - Math.sin(rad) * rG,
          cxG + Math.cos(rad) * rG,
          cyG + Math.sin(rad) * rG
        );
        grad.addColorStop(0, `rgba(${startRgb.r}, ${startRgb.g}, ${startRgb.b}, ${bgAlpha})`);
        grad.addColorStop(1, `rgba(${endRgb.r}, ${endRgb.g}, ${endRgb.b}, ${bgAlpha})`);
        targetCtx.fillStyle = grad;
      } else {
        const rgb = hexToRgb(style.backgroundColor);
        targetCtx.fillStyle = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${bgAlpha})`;
      }
      targetCtx.beginPath();
      traceRoundedRect(targetCtx, posterBoxX, posterBoxY, posterBoxW, posterBoxH, bgRadiiPx);
      targetCtx.fill();

      // Poster accent stripe along the left or bottom edge
      if (bgMode === 'poster' && style.backgroundAccentColor) {
        targetCtx.shadowColor = 'transparent';
        targetCtx.shadowBlur = 0;
        targetCtx.save();
        targetCtx.clip();
        targetCtx.fillStyle = style.backgroundAccentColor;
        const stripeW = Math.max(4, 8 * baseScale);
        targetCtx.fillRect(posterBoxX, posterBoxY, stripeW, posterBoxH);
        targetCtx.restore();
      }
      targetCtx.restore();

      // Poster background border stroke (dedicated control, independent of video border)
      if ((style.backgroundBorderWidth ?? 0) > 0.2) {
        targetCtx.save();
        targetCtx.strokeStyle = style.backgroundBorderColor || '#a855f7';
        targetCtx.lineWidth = (style.backgroundBorderWidth ?? 2) * baseScale;
        targetCtx.beginPath();
        traceRoundedRect(targetCtx, posterBoxX, posterBoxY, posterBoxW, posterBoxH, bgRadiiPx);
        targetCtx.stroke();
        targetCtx.restore();
      }

      const borderWidthPx = Math.max(0, evalT.borderWidth * baseScale);
      const borderOpacity = clamp(evalT.borderOpacity, 0, 1);
      if (
        shouldDrawClipBorder(
          clip.transform.border,
          clip.transform.cornerBypass,
          borderWidthPx,
          borderOpacity
        ) &&
        clip.transform.border
      ) {
        drawRoundedBorder(targetCtx, posterBoxX, posterBoxY, posterBoxW, posterBoxH, bgRadiiPx, {
          color: clip.transform.border.color,
          colorAnimTarget: clip.transform.border.colorAnimTarget,
          colorMix: evalT.borderColorMix,
          widthPx: borderWidthPx,
          opacity: borderOpacity,
          style: clip.transform.border.style,
          position: clip.transform.border.position,
        });
      }
    }

    if (!lowPerf && effectiveBlur > 0.1) {
      targetCtx.filter = `blur(${effectiveBlur.toFixed(1)}px)`;
    }

    const fill = buildFillStyle(
      targetCtx,
      style,
      solidColor,
      boxX,
      boxX + boxW,
      boxY,
      boxY + boxH
    );

    const drawSingleTextPass = (
      str: string,
      x: number,
      y: number,
      overrideFill?: string | CanvasGradient
    ) => {
      // Optional glow pass (rendered first behind stroke/fill)
      if (useGlow) {
        const gc = hexToRgb(style.glowColor || '#a855f7');
        targetCtx.save();
        targetCtx.shadowColor = `rgba(${gc.r}, ${gc.g}, ${gc.b}, ${clamp(evalT.glowOpacity, 0, 1)})`;
        targetCtx.shadowBlur = (style.glowBlur ?? 18) * baseScale;
        targetCtx.shadowOffsetX = 0;
        targetCtx.shadowOffsetY = 0;
        targetCtx.fillStyle = overrideFill ?? fill;
        targetCtx.fillText(str, x, y);
        targetCtx.restore();
      }
      if (useShadow) {
        const sc = hexToRgb(style.shadowColor || '#000000');
        targetCtx.shadowColor = `rgba(${sc.r}, ${sc.g}, ${sc.b}, ${clamp(evalT.shadowOpacity, 0, 1)})`;
        targetCtx.shadowBlur = (style.shadowBlur ?? 10) * baseScale;
        targetCtx.shadowOffsetX = (style.shadowOffsetX ?? 0) * baseScale;
        targetCtx.shadowOffsetY = (style.shadowOffsetY ?? 3) * baseScale;
      } else {
        targetCtx.shadowColor = 'transparent';
        targetCtx.shadowBlur = 0;
      }
      if (evalT.strokeWidth > 0.05) {
        targetCtx.strokeStyle = style.strokeColor;
        targetCtx.lineWidth = evalT.strokeWidth * baseScale * 2;
        targetCtx.lineJoin = 'round';
        targetCtx.strokeText(str, x, y);
      }
      targetCtx.fillStyle = overrideFill ?? fill;
      targetCtx.fillText(str, x, y);
    };

    if (effectiveKinetic === 'block' && !hasWordTimings) {
      for (let i = 0; i < layout.lines.length; i++) {
        const line = layout.lines[i];
        drawSingleTextPass(line.text, 0, line.y);
      }
    } else if (effectiveKinetic === 'block' && hasWordTimings) {
      // Subtitle word-by-word color highlighting
      let wordGlobalIdx = 0;
      const highlightColor = style.activeWordColor || '#facc15';
      for (let li = 0; li < layout.lines.length; li++) {
        const line = layout.lines[li];
        const parts = line.text.split(/(\s+)/);
        let startX = -line.width / 2;
        if (style.align === 'left') startX = 0;
        if (style.align === 'right') startX = -line.width;
        let cursorX = startX;
        targetCtx.textAlign = 'left';
        for (let pi = 0; pi < parts.length; pi++) {
          const part = parts[pi];
          const w = targetCtx.measureText(part).width;
          if (part.trim() !== '') {
            const wt = style.wordTimings?.[wordGlobalIdx];
            const isActiveWord = wordGlobalIdx === activeWordIdx;
            const wordFill = isActiveWord ? wt?.color || highlightColor : undefined;
            drawSingleTextPass(part, cursorX, line.y, wordFill);
            wordGlobalIdx++;
          }
          cursorX += w;
        }
      }
    } else {
      // Kinetic Word or Character independent animation
      const stagger = clamp(style.kineticStagger ?? (effectiveKinetic === 'word' ? 0.08 : 0.04), 0.01, 0.5);
      const order: KineticOrder = style.kineticOrder ?? 'forward';
      const kineticEffect = style.kineticEffect ?? (style.animation === 'charReveal' ? 'slideUp' : 'fade');
      const unitDuration = Math.max(0.12, Math.min(clip.duration, animDuration));

      // Count total animated units across all lines for deterministic stagger ordering
      let totalUnits = 0;
      const lineTokens = layout.lines.map((line) => {
        const tokens =
          effectiveKinetic === 'word'
            ? line.text.split(/(\s+)/).filter((t) => t.length > 0)
            : Array.from(line.text);
        tokens.forEach((t) => {
          if (t.trim() !== '') totalUnits++;
        });
        return tokens;
      });

      let unitIdx = 0;
      targetCtx.textAlign = 'left';
      for (let li = 0; li < layout.lines.length; li++) {
        const line = layout.lines[li];
        const tokens = lineTokens[li];
        let startX = -line.width / 2;
        if (style.align === 'left') startX = 0;
        if (style.align === 'right') startX = -line.width;
        let cursorX = startX;

        for (let ti = 0; ti < tokens.length; ti++) {
          const tok = tokens[ti];
          const w = targetCtx.measureText(tok).width;
          if (tok.trim() === '') {
            cursorX += w;
            continue;
          }
          const orderSlot = computeOrderIndex(unitIdx, totalUnits, order);
          const uStart = animDelay + orderSlot * stagger;
          const uTime = localTime - uStart;
          const rawP = clamp(uTime / unitDuration, 0, 1);
          const p = applyEasing(rawP, animEasing);
          const exitMult = animDir === 'in' ? 1 : exitP;

          let uAlpha = p * exitMult;
          let uOffsetY = 0;
          let uScale = 1;
          let uOffsetX = 0;
          if (kineticEffect === 'slideUp') uOffsetY = (1 - p) * (fontSize * 0.65);
          else if (kineticEffect === 'slideDown') uOffsetY = -(1 - p) * (fontSize * 0.65);
          else if (kineticEffect === 'pop') uScale = 0.45 + 0.55 * p + (p > 0.6 && p < 1 ? (1 - p) * 0.35 : 0);
          else if (kineticEffect === 'zoom') uScale = 1.6 - 0.6 * p;
          else if (kineticEffect === 'tracking') uOffsetX = (1 - p) * (fontSize * 0.4) * (unitIdx - (totalUnits - 1) / 2) * 0.2;

          if (uAlpha > 0.005) {
            targetCtx.save();
            targetCtx.globalAlpha *= clamp(uAlpha, 0, 1);
            targetCtx.translate(cursorX + w / 2 + uOffsetX, line.y + uOffsetY);
            targetCtx.scale(uScale, uScale);
            targetCtx.translate(-(cursorX + w / 2), -line.y);
            drawSingleTextPass(tok, cursorX, line.y);
            targetCtx.restore();
          }
          unitIdx++;
          cursorX += w;
        }
      }
    }

    targetCtx.restore();
  };

  if (canUseBitmapCache && typeof document !== 'undefined') {
    // Measure bounds first to allocate a tightly fitted offscreen bitmap
    ctx.save();
    ctx.font = fontStr;
    applyCanvasTextSpacing(ctx, letterSpPx, wordSpPx, kerning);
    const layout = computeLineLayouts(ctx, displayText.split('\n'), fontSize, evalT.lineHeight, paraGapPx);
    ctx.restore();

    const padX = fontSize * (style.backgroundPaddingX ?? 0.45);
    const padY = fontSize * (style.backgroundPaddingY ?? 0.25);
    const bleed = Math.ceil(
      Math.max(
        16 * baseScale,
        (evalT.strokeWidth * 2 + (useShadow ? style.shadowBlur ?? 10 : 0) + (useGlow ? style.glowBlur ?? 18 : 0) + effectiveBlur * 2) * baseScale + 12
      )
    );
    const bgMode = style.backgroundMode || 'box';
    const minPosterW =
      style.backgroundEnabled && bgMode === 'banner'
        ? width * 0.96
        : style.backgroundEnabled && bgMode === 'poster'
        ? Math.max(layout.maxWidth + padX * 2, width * clamp((style.backgroundMinWidthPct ?? 62) / 100, 0.2, 0.98))
        : style.backgroundEnabled && (style.backgroundMinWidthPct ?? 0) > 0
        ? Math.max(layout.maxWidth + padX * 2, width * clamp((style.backgroundMinWidthPct ?? 0) / 100, 0.1, 0.98))
        : layout.maxWidth + padX * 2;
    const posterExtraY = style.backgroundEnabled && bgMode === 'poster' ? padY * 0.45 : 0;
    const boxW = Math.ceil(Math.max(layout.maxWidth + padX * 2, minPosterW));
    const boxH = Math.ceil(layout.totalHeight + padY * 2 + posterExtraY * 2);
    const maxOffW = lowPerf ? 1024 : 2048;
    const maxOffH = lowPerf ? 576 : 1024;
    const offW = Math.min(maxOffW, boxW + bleed * 2);
    const offH = Math.min(maxOffH, boxH + bleed * 2);

    let boxX = -boxW / 2;
    if (style.align === 'left' && !(style.backgroundEnabled && bgMode === 'banner')) boxX = -padX;
    if (style.align === 'right' && !(style.backgroundEnabled && bgMode === 'banner')) boxX = -boxW + padX;
    const boxY = -boxH / 2;

    const offscreen = document.createElement('canvas');
    offscreen.width = offW;
    offscreen.height = offH;
    const offCtx = offscreen.getContext('2d');
    if (offCtx && offW <= maxOffW && offH <= maxOffH) {
      const originX = -boxX + bleed;
      const originY = -boxY + bleed;
      measureAndRender(offCtx, originX, originY);
      setCacheEntry(cacheKey, {
        canvas: offscreen,
        drawOffsetX: -originX,
        drawOffsetY: -originY,
      });
      ctx.drawImage(offscreen, -originX, -originY);
      ctx.restore();
      return;
    }
  }

  measureAndRender(ctx, 0, 0);
  ctx.restore();
}

/**
 * Converts a clip's current text animation preset into explicit, editable keyframes
 * on CineEditor's existing Universal Keyframe Engine (never creating a separate engine).
 */
export function convertTextAnimationToKeyframes(
  clip: TimelineClip
): Partial<Record<KeyframeProperty, Keyframe[]>> {
  const style = clip.textStyle;
  if (!style) return {};
  const d = Math.max(0.2, clip.duration);
  const animDur = clamp(style.animationDuration ?? 0.5, 0.1, d);
  const delay = clamp(style.animationDelay ?? 0, 0, Math.max(0, d - 0.1));
  const endIn = Math.min(d, delay + animDur);
  const startOut = Math.max(endIn, d - animDur);
  const easing: EasingType = style.animationEasing ?? 'easeOut';
  const baseOpacity = clip.transform.opacity;
  const baseX = clip.transform.positionX;
  const baseY = clip.transform.positionY;
  const baseSX = clip.transform.scaleX;
  const baseSY = clip.transform.scaleY;
  const baseTracking = style.letterSpacing;

  const mk = (time: number, value: number, ease: EasingType = easing): Keyframe => ({
    id: uid('kf'),
    time: Number(time.toFixed(3)),
    value,
    easing: ease,
    enabled: true,
  });

  switch (style.animation) {
    case 'slideUp':
      return {
        positionY: [mk(delay, baseY + 12), mk(endIn, baseY), mk(startOut, baseY), mk(d, baseY - 8)],
        opacity: [mk(delay, 0), mk(endIn, baseOpacity), mk(startOut, baseOpacity), mk(d, 0)],
      };
    case 'slideDown':
      return {
        positionY: [mk(delay, baseY - 12), mk(endIn, baseY), mk(startOut, baseY), mk(d, baseY + 8)],
        opacity: [mk(delay, 0), mk(endIn, baseOpacity), mk(startOut, baseOpacity), mk(d, 0)],
      };
    case 'slideLeft':
      return {
        positionX: [mk(delay, baseX + 16), mk(endIn, baseX), mk(startOut, baseX), mk(d, baseX - 12)],
        opacity: [mk(delay, 0), mk(endIn, baseOpacity), mk(startOut, baseOpacity), mk(d, 0)],
      };
    case 'slideRight':
      return {
        positionX: [mk(delay, baseX - 16), mk(endIn, baseX), mk(startOut, baseX), mk(d, baseX + 12)],
        opacity: [mk(delay, 0), mk(endIn, baseOpacity), mk(startOut, baseOpacity), mk(d, 0)],
      };
    case 'zoomIn':
    case 'pop':
      return {
        scaleX: [mk(delay, baseSX * 0.55), mk(endIn, baseSX)],
        scaleY: [mk(delay, baseSY * 0.55), mk(endIn, baseSY)],
        opacity: [mk(delay, 0), mk(endIn, baseOpacity)],
      };
    case 'zoomOut':
      return {
        scaleX: [mk(delay, baseSX * 1.4), mk(endIn, baseSX)],
        scaleY: [mk(delay, baseSY * 1.4), mk(endIn, baseSY)],
        opacity: [mk(delay, 0), mk(endIn, baseOpacity)],
      };
    case 'trackingExpand':
      return {
        letterSpacing: [mk(delay, baseTracking + 18), mk(endIn, baseTracking)],
        opacity: [mk(delay, 0), mk(endIn, baseOpacity)],
      };
    case 'maskReveal':
      return {
        maskProgress: [mk(delay, 0), mk(endIn, 100), mk(startOut, 100), mk(d, 0)],
      };
    case 'fade':
    case 'fadeInOut':
    default:
      return {
        opacity: [mk(delay, 0), mk(endIn, baseOpacity), mk(startOut, baseOpacity), mk(d, 0)],
      };
  }
}
