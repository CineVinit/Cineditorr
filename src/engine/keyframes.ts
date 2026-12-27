import { EasingType, Keyframe, KeyframeProperty, TimelineClip } from '../types/editor';
import { uid } from '../utils/format';
import { applyEasing as applyInterpolation } from './interpolation';

export function applyEasing(
  t: number,
  easing: EasingType,
  bezier?: [number, number, number, number]
): number {
  return applyInterpolation(t, easing, bezier);
}

export function getBasePropertyValue(clip: TimelineClip, prop: KeyframeProperty): number {
  switch (prop) {
    // Transform
    case 'positionX':
      return clip.transform.positionX;
    case 'positionY':
      return clip.transform.positionY;
    case 'scaleX':
      return clip.transform.scaleX;
    case 'scaleY':
      return clip.transform.scaleY;
    case 'rotation':
      return clip.transform.rotation;
    case 'anchorX':
      return clip.transform.anchorX ?? 50;
    case 'anchorY':
      return clip.transform.anchorY ?? 50;
    case 'opacity':
      return clip.transform.opacity;
    // Crop
    case 'cropX':
      return clip.transform.cropX ?? clip.transform.cropLeft ?? 0;
    case 'cropY':
      return clip.transform.cropY ?? clip.transform.cropTop ?? 0;
    case 'cropWidth':
      return (
        clip.transform.cropWidth ??
        Math.max(5, 100 - (clip.transform.cropLeft ?? 0) - (clip.transform.cropRight ?? 0))
      );
    case 'cropHeight':
      return (
        clip.transform.cropHeight ??
        Math.max(5, 100 - (clip.transform.cropTop ?? 0) - (clip.transform.cropBottom ?? 0))
      );
    // Color & FX
    case 'brightness':
      return clip.effects.brightness;
    case 'contrast':
      return clip.effects.contrast;
    case 'saturation':
      return clip.effects.saturation;
    case 'exposure':
      return clip.effects.exposure;
    case 'temperature':
      return clip.effects.temperature ?? 0;
    case 'tint':
      return clip.effects.tint ?? 0;
    case 'grayscale':
      return clip.effects.grayscale;
    case 'blur':
      return clip.effects.blur;
    case 'sharpen':
      return clip.effects.sharpen;
    case 'vignette':
      return clip.effects.vignette;
    case 'chromaKeyTolerance':
      return clip.effects.chromaKeyTolerance;
    case 'chromaKeySoftness':
      return clip.effects.chromaKeySoftness;
    // Audio
    case 'volume':
      return clip.volume;
    case 'pan':
      return clip.pan ?? 0;
    // Text
    case 'fontSize':
      return clip.textStyle?.fontSize ?? 56;
    case 'letterSpacing':
      return clip.textStyle?.letterSpacing ?? 0;
    case 'wordSpacing':
      return clip.textStyle?.wordSpacing ?? 0;
    case 'lineHeight':
      return clip.textStyle?.lineHeight ?? 1.24;
    case 'paragraphSpacing':
      return clip.textStyle?.paragraphSpacing ?? 8;
    case 'strokeWidth':
      return clip.textStyle?.strokeWidth ?? 0;
    case 'shadowOpacity':
      return clip.textStyle?.shadowOpacity ?? 0.65;
    case 'glowOpacity':
      return clip.textStyle?.glowOpacity ?? 0.75;
    case 'textBlur':
      return clip.textStyle?.textBlur ?? 0;
    case 'colorMix':
      return clip.textStyle?.colorMix ?? 0;
    case 'maskProgress':
      return clip.textStyle?.maskProgress ?? 100;
    case 'backgroundOpacity':
      return clip.textStyle?.backgroundOpacity ?? 0.65;
    // Corners & Border
    case 'cornerRadius':
      return clip.transform.cornerRadius ?? 0;
    case 'cornerRadiusTL':
      return clip.transform.cornerRadiusTL ?? clip.transform.cornerRadius ?? 0;
    case 'cornerRadiusTR':
      return clip.transform.cornerRadiusTR ?? clip.transform.cornerRadius ?? 0;
    case 'cornerRadiusBR':
      return clip.transform.cornerRadiusBR ?? clip.transform.cornerRadius ?? 0;
    case 'cornerRadiusBL':
      return clip.transform.cornerRadiusBL ?? clip.transform.cornerRadius ?? 0;
    case 'borderWidth':
      return clip.transform.border?.width ?? 4;
    case 'borderOpacity':
      return clip.transform.border?.opacity ?? 1;
    case 'borderColorMix':
      return clip.transform.border?.colorMix ?? 0;
  }
}

export function isPropertyAnimationEnabled(clip: TimelineClip, prop: KeyframeProperty): boolean {
  return !(clip.disabledAnimationProps && clip.disabledAnimationProps.includes(prop));
}

const sortedKeyframeCache = new WeakMap<Keyframe[], Keyframe[]>();

function getSortedActiveKeyframes(raw: Keyframe[]): Keyframe[] {
  const cached = sortedKeyframeCache.get(raw);
  if (cached) return cached;
  let needsSort = false;
  let hasDisabled = false;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i].enabled === false) hasDisabled = true;
    if (i > 0 && raw[i].time < raw[i - 1].time) needsSort = true;
  }
  let result: Keyframe[];
  if (!hasDisabled && !needsSort) {
    result = raw;
  } else {
    result = hasDisabled ? raw.filter((kf) => kf.enabled !== false) : raw.slice();
    if (needsSort || hasDisabled) {
      result.sort((a, b) => a.time - b.time);
    }
  }
  sortedKeyframeCache.set(raw, result);
  return result;
}

export function evaluateProperty(
  clip: TimelineClip,
  prop: KeyframeProperty,
  localTime: number
): number {
  const disabled = clip.disabledAnimationProps;
  if (disabled && disabled.length > 0 && disabled.includes(prop)) {
    return getBasePropertyValue(clip, prop);
  }
  const raw = clip.keyframes[prop];
  if (!raw || raw.length === 0) {
    return getBasePropertyValue(clip, prop);
  }
  const sorted = getSortedActiveKeyframes(raw);
  const len = sorted.length;
  if (len === 0) {
    return getBasePropertyValue(clip, prop);
  }
  if (localTime <= sorted[0].time) return sorted[0].value;
  if (localTime >= sorted[len - 1].time) return sorted[len - 1].value;

  for (let i = 0; i < len - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (localTime >= a.time && localTime <= b.time) {
      const span = Math.max(0.0001, b.time - a.time);
      const t = (localTime - a.time) / span;
      if (b.easing === 'hold') return a.value;
      const eased = applyInterpolation(t, b.easing || 'linear', b.bezier);
      return a.value + (b.value - a.value) * eased;
    }
  }
  return getBasePropertyValue(clip, prop);
}

/**
 * Single-pass evaluated snapshot of every animatable property for a clip at localTime.
 */
export function evaluateTransform(clip: TimelineClip, localTime: number) {
  return {
    // Transform
    positionX: evaluateProperty(clip, 'positionX', localTime),
    positionY: evaluateProperty(clip, 'positionY', localTime),
    scaleX: evaluateProperty(clip, 'scaleX', localTime),
    scaleY: evaluateProperty(clip, 'scaleY', localTime),
    rotation: evaluateProperty(clip, 'rotation', localTime),
    anchorX: evaluateProperty(clip, 'anchorX', localTime),
    anchorY: evaluateProperty(clip, 'anchorY', localTime),
    opacity: evaluateProperty(clip, 'opacity', localTime),
    // Crop
    cropX: evaluateProperty(clip, 'cropX', localTime),
    cropY: evaluateProperty(clip, 'cropY', localTime),
    cropWidth: evaluateProperty(clip, 'cropWidth', localTime),
    cropHeight: evaluateProperty(clip, 'cropHeight', localTime),
    // Color & FX
    brightness: evaluateProperty(clip, 'brightness', localTime),
    contrast: evaluateProperty(clip, 'contrast', localTime),
    saturation: evaluateProperty(clip, 'saturation', localTime),
    exposure: evaluateProperty(clip, 'exposure', localTime),
    temperature: evaluateProperty(clip, 'temperature', localTime),
    tint: evaluateProperty(clip, 'tint', localTime),
    grayscale: evaluateProperty(clip, 'grayscale', localTime),
    blur: evaluateProperty(clip, 'blur', localTime),
    sharpen: evaluateProperty(clip, 'sharpen', localTime),
    vignette: evaluateProperty(clip, 'vignette', localTime),
    chromaKeyTolerance: evaluateProperty(clip, 'chromaKeyTolerance', localTime),
    chromaKeySoftness: evaluateProperty(clip, 'chromaKeySoftness', localTime),
    // Audio
    volume: evaluateProperty(clip, 'volume', localTime),
    pan: evaluateProperty(clip, 'pan', localTime),
    // Text
    fontSize: evaluateProperty(clip, 'fontSize', localTime),
    letterSpacing: evaluateProperty(clip, 'letterSpacing', localTime),
    wordSpacing: evaluateProperty(clip, 'wordSpacing', localTime),
    lineHeight: evaluateProperty(clip, 'lineHeight', localTime),
    paragraphSpacing: evaluateProperty(clip, 'paragraphSpacing', localTime),
    strokeWidth: evaluateProperty(clip, 'strokeWidth', localTime),
    shadowOpacity: evaluateProperty(clip, 'shadowOpacity', localTime),
    glowOpacity: evaluateProperty(clip, 'glowOpacity', localTime),
    textBlur: evaluateProperty(clip, 'textBlur', localTime),
    colorMix: evaluateProperty(clip, 'colorMix', localTime),
    maskProgress: evaluateProperty(clip, 'maskProgress', localTime),
    backgroundOpacity: evaluateProperty(clip, 'backgroundOpacity', localTime),
    // Corners & Border
    cornerRadius: evaluateProperty(clip, 'cornerRadius', localTime),
    cornerRadiusTL: evaluateProperty(clip, 'cornerRadiusTL', localTime),
    cornerRadiusTR: evaluateProperty(clip, 'cornerRadiusTR', localTime),
    cornerRadiusBR: evaluateProperty(clip, 'cornerRadiusBR', localTime),
    cornerRadiusBL: evaluateProperty(clip, 'cornerRadiusBL', localTime),
    borderWidth: evaluateProperty(clip, 'borderWidth', localTime),
    borderOpacity: evaluateProperty(clip, 'borderOpacity', localTime),
    borderColorMix: evaluateProperty(clip, 'borderColorMix', localTime),
  };
}

export function upsertKeyframe(
  list: Keyframe[] | undefined,
  kf: Keyframe,
  tolerance = 0.04
): Keyframe[] {
  const next = list ? [...list] : [];
  const idx = next.findIndex((item) => Math.abs(item.time - kf.time) <= tolerance);
  if (idx >= 0) {
    next[idx] = {
      ...next[idx],
      value: kf.value,
      easing: kf.easing,
      bezier: kf.bezier ?? next[idx].bezier,
      enabled: kf.enabled ?? next[idx].enabled ?? true,
    };
  } else {
    next.push({ ...kf, enabled: kf.enabled ?? true });
  }
  return next.sort((a, b) => a.time - b.time);
}

export function reversePropertyKeyframes(list: Keyframe[] | undefined, duration: number): Keyframe[] {
  if (!list || list.length === 0) return [];
  return list
    .map((kf) => ({ ...kf, time: Number(Math.max(0, Math.min(duration, duration - kf.time)).toFixed(3)) }))
    .sort((a, b) => a.time - b.time);
}

export function getAllKeyframeTimes(clip: TimelineClip): number[] {
  const times: number[] = [];
  for (const [prop, kfs] of Object.entries(clip.keyframes)) {
    if (!kfs || !isPropertyAnimationEnabled(clip, prop as KeyframeProperty)) continue;
    for (const kf of kfs) {
      if (kf.enabled === false) continue;
      if (!times.some((t) => Math.abs(t - kf.time) < 0.02)) {
        times.push(kf.time);
      }
    }
  }
  return times.sort((a, b) => a - b);
}

export function getAnimatedPropertiesOnClip(clip: TimelineClip): KeyframeProperty[] {
  return (Object.keys(clip.keyframes) as KeyframeProperty[]).filter(
    (k) => (clip.keyframes[k]?.length || 0) > 0
  );
}

export const KEYFRAME_TIME_TOLERANCE = 0.06;

export type PropertyKeyframeVisualState = 'disabled' | 'active' | 'animated' | 'inactive';

export interface PropertyKeyframeInfo {
  state: PropertyKeyframeVisualState;
  count: number;
  atKeyframe: boolean;
  isArmed: boolean;
  isEnabled: boolean;
  prevTime: number | null;
  nextTime: number | null;
}

export function findKeyframeAtTime(
  list: Keyframe[] | undefined,
  localTime: number,
  tolerance = KEYFRAME_TIME_TOLERANCE
): Keyframe | undefined {
  if (!list || list.length === 0) return undefined;
  return list.find((kf) => Math.abs(kf.time - localTime) <= tolerance);
}

export function removeKeyframeAtTime(
  list: Keyframe[] | undefined,
  localTime: number,
  tolerance = KEYFRAME_TIME_TOLERANCE
): Keyframe[] {
  if (!list || list.length === 0) return [];
  const target = findKeyframeAtTime(list, localTime, tolerance);
  if (!target) return list;
  return list.filter((kf) => kf.id !== target.id);
}

export function getPreviousKeyframeTime(
  list: Keyframe[] | undefined,
  localTime: number,
  tolerance = KEYFRAME_TIME_TOLERANCE
): number | null {
  if (!list || list.length === 0) return null;
  let best: number | null = null;
  for (const kf of list) {
    if (kf.time < localTime - tolerance) {
      if (best === null || kf.time > best) best = kf.time;
    }
  }
  return best;
}

export function getNextKeyframeTime(
  list: Keyframe[] | undefined,
  localTime: number,
  tolerance = KEYFRAME_TIME_TOLERANCE
): number | null {
  if (!list || list.length === 0) return null;
  let best: number | null = null;
  for (const kf of list) {
    if (kf.time > localTime + tolerance) {
      if (best === null || kf.time < best) best = kf.time;
    }
  }
  return best;
}

export function getPropertyKeyframeInfo(
  clip: TimelineClip,
  prop: KeyframeProperty,
  localTime: number,
  tolerance = KEYFRAME_TIME_TOLERANCE
): PropertyKeyframeInfo {
  const list = clip.keyframes[prop] || [];
  const isEnabled = isPropertyAnimationEnabled(clip, prop);
  const isArmed = Boolean(clip.armedAnimationProps?.includes(prop));
  const atKeyframe = Boolean(findKeyframeAtTime(list, localTime, tolerance));
  const prevTime = getPreviousKeyframeTime(list, localTime, tolerance);
  const nextTime = getNextKeyframeTime(list, localTime, tolerance);

  let state: PropertyKeyframeVisualState;
  if (!isEnabled) {
    state = 'disabled';
  } else if (atKeyframe) {
    state = 'active';
  } else if (list.length > 0 || isArmed) {
    state = 'animated';
  } else {
    state = 'inactive';
  }

  return {
    state,
    count: list.length,
    atKeyframe,
    isArmed,
    isEnabled,
    prevTime,
    nextTime,
  };
}

/**
 * Toggles a single keyframe at localTime on the existing Universal Keyframe Engine:
 * - If a keyframe exists at localTime, removes ONLY that keyframe (preserving all others).
 * - Otherwise, inserts a keyframe at localTime with the current evaluated value and arms auto-keyframe.
 */
export function toggleKeyframeAtPlayhead(
  clip: TimelineClip,
  prop: KeyframeProperty,
  localTime: number,
  easing: EasingType = 'easeInOut',
  autoArm = true,
  tolerance = KEYFRAME_TIME_TOLERANCE
): { clip: TimelineClip; action: 'added' | 'removed' | 'disabled' } {
  if (!isPropertyAnimationEnabled(clip, prop)) {
    return { clip, action: 'disabled' };
  }
  const snappedTime = Number(localTime.toFixed(3));
  const existingList = clip.keyframes[prop] || [];
  const armed = clip.armedAnimationProps || [];

  if (findKeyframeAtTime(existingList, snappedTime, tolerance)) {
    const nextList = removeKeyframeAtTime(existingList, snappedTime, tolerance);
    const nextKfs = { ...clip.keyframes };
    if (nextList.length > 0) {
      nextKfs[prop] = nextList;
    } else {
      delete nextKfs[prop];
    }
    const nextArmed = nextList.length === 0 ? armed.filter((p) => p !== prop) : armed;
    return {
      clip: { ...clip, keyframes: nextKfs, armedAnimationProps: nextArmed },
      action: 'removed',
    };
  }

  const currentValue = evaluateProperty(clip, prop, snappedTime);
  const nextList = upsertKeyframe(existingList, {
    id: uid('kf'),
    time: snappedTime,
    value: currentValue,
    easing,
    enabled: true,
  });
  const nextArmed =
    autoArm && !armed.includes(prop) ? [...armed, prop] : armed;
  return {
    clip: {
      ...clip,
      keyframes: { ...clip.keyframes, [prop]: nextList },
      armedAnimationProps: nextArmed,
    },
    action: 'added',
  };
}

export interface AnimationPreset {
  id: string;
  name: string;
  description: string;
  appliesTo: 'visual' | 'text' | 'audio' | 'any';
  build: (duration: number) => Partial<Record<KeyframeProperty, Keyframe[]>>;
}

export const ANIMATION_PRESETS: AnimationPreset[] = [
  {
    id: 'ken-burns-in',
    name: 'Slow Zoom In',
    description: '100% → 125% smooth cinematic push',
    appliesTo: 'visual',
    build: (d) => ({
      scaleX: [
        { id: uid('kf'), time: 0, value: 1, easing: 'smooth', enabled: true },
        { id: uid('kf'), time: d, value: 1.25, easing: 'smooth', enabled: true },
      ],
      scaleY: [
        { id: uid('kf'), time: 0, value: 1, easing: 'smooth', enabled: true },
        { id: uid('kf'), time: d, value: 1.25, easing: 'smooth', enabled: true },
      ],
    }),
  },
  {
    id: 'ken-burns-out',
    name: 'Slow Zoom Out',
    description: '128% → 100% reveal pullback',
    appliesTo: 'visual',
    build: (d) => ({
      scaleX: [
        { id: uid('kf'), time: 0, value: 1.28, easing: 'easeOut', enabled: true },
        { id: uid('kf'), time: d, value: 1, easing: 'easeOut', enabled: true },
      ],
      scaleY: [
        { id: uid('kf'), time: 0, value: 1.28, easing: 'easeOut', enabled: true },
        { id: uid('kf'), time: d, value: 1, easing: 'easeOut', enabled: true },
      ],
    }),
  },
  {
    id: 'fade-in-out',
    name: 'Fade In & Out',
    description: 'Smooth opacity dip at start and end',
    appliesTo: 'any',
    build: (d) => {
      const f = Math.min(0.6, d * 0.25);
      return {
        opacity: [
          { id: uid('kf'), time: 0, value: 0, easing: 'easeOut', enabled: true },
          { id: uid('kf'), time: f, value: 1, easing: 'easeOut', enabled: true },
          { id: uid('kf'), time: Math.max(f + 0.1, d - f), value: 1, easing: 'linear', enabled: true },
          { id: uid('kf'), time: d, value: 0, easing: 'easeIn', enabled: true },
        ],
      };
    },
  },
  {
    id: 'slide-in-left',
    name: 'Slide In Left',
    description: 'Glides in from left edge with ease-out',
    appliesTo: 'any',
    build: (d) => ({
      positionX: [
        { id: uid('kf'), time: 0, value: -65, easing: 'easeOut', enabled: true },
        { id: uid('kf'), time: Math.min(0.75, d * 0.4), value: 0, easing: 'easeOut', enabled: true },
      ],
    }),
  },
  {
    id: 'blur-reveal',
    name: 'Focus Blur Reveal',
    description: 'Opens blurred and pulls sharp',
    appliesTo: 'visual',
    build: (d) => ({
      blur: [
        { id: uid('kf'), time: 0, value: 12, easing: 'easeOut', enabled: true },
        { id: uid('kf'), time: Math.min(1.0, d * 0.45), value: 0, easing: 'easeOut', enabled: true },
      ],
    }),
  },
  {
    id: 'crop-zoom-center',
    name: 'Animated Crop Zoom',
    description: 'Crops smoothly into center region',
    appliesTo: 'visual',
    build: (d) => ({
      cropX: [
        { id: uid('kf'), time: 0, value: 0, easing: 'easeInOut', enabled: true },
        { id: uid('kf'), time: d, value: 15, easing: 'easeInOut', enabled: true },
      ],
      cropY: [
        { id: uid('kf'), time: 0, value: 0, easing: 'easeInOut', enabled: true },
        { id: uid('kf'), time: d, value: 15, easing: 'easeInOut', enabled: true },
      ],
      cropWidth: [
        { id: uid('kf'), time: 0, value: 100, easing: 'easeInOut', enabled: true },
        { id: uid('kf'), time: d, value: 70, easing: 'easeInOut', enabled: true },
      ],
      cropHeight: [
        { id: uid('kf'), time: 0, value: 100, easing: 'easeInOut', enabled: true },
        { id: uid('kf'), time: d, value: 70, easing: 'easeInOut', enabled: true },
      ],
    }),
  },
  {
    id: 'volume-swell',
    name: 'Audio Swell',
    description: 'Gentle fade in to 100% and fade out',
    appliesTo: 'audio',
    build: (d) => {
      const f = Math.min(1.2, d * 0.3);
      return {
        volume: [
          { id: uid('kf'), time: 0, value: 0, easing: 'easeOut', enabled: true },
          { id: uid('kf'), time: f, value: 1, easing: 'easeOut', enabled: true },
          { id: uid('kf'), time: Math.max(f + 0.1, d - f), value: 1, easing: 'linear', enabled: true },
          { id: uid('kf'), time: d, value: 0, easing: 'easeIn', enabled: true },
        ],
      };
    },
  },
];
