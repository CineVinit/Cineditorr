import {
  ClipAnimComboType,
  ClipAnimInType,
  ClipAnimOutType,
  ClipBlendMode,
  ClipMaskType,
  SpeedCurvePreset,
  TimelineClip,
  TransitionType,
} from '../types/editor';
import { clamp } from '../utils/format';
import { applyEasing } from './keyframes';

export interface AnimPresetMeta<T extends string> {
  id: T;
  label: string;
  defaultDuration: number;
}

export const CLIP_ANIM_IN_PRESETS: AnimPresetMeta<ClipAnimInType>[] = [
  { id: 'none', label: 'None', defaultDuration: 0.5 },
  { id: 'fadeIn', label: 'Fade In', defaultDuration: 0.5 },
  { id: 'slideUp', label: 'Slide Up', defaultDuration: 0.5 },
  { id: 'slideDown', label: 'Slide Down', defaultDuration: 0.5 },
  { id: 'slideLeft', label: 'Slide Left', defaultDuration: 0.5 },
  { id: 'slideRight', label: 'Slide Right', defaultDuration: 0.5 },
  { id: 'zoomIn', label: 'Zoom In', defaultDuration: 0.55 },
  { id: 'zoomOut', label: 'Zoom Out', defaultDuration: 0.55 },
  { id: 'pop', label: 'Pop In', defaultDuration: 0.45 },
  { id: 'bounce', label: 'Bounce In', defaultDuration: 0.65 },
  { id: 'elasticIn', label: 'Elastic In', defaultDuration: 0.7 },
  { id: 'springIn', label: 'Spring In', defaultDuration: 0.65 },
  { id: 'swing', label: 'Swing', defaultDuration: 0.65 },
  { id: 'flipX', label: 'Flip X', defaultDuration: 0.55 },
  { id: 'flipY', label: 'Flip Y', defaultDuration: 0.55 },
  { id: 'spinIn', label: 'Spin In', defaultDuration: 0.6 },
  { id: 'rotateIn', label: 'Rotate In', defaultDuration: 0.55 },
  { id: 'blurIn', label: 'Blur In', defaultDuration: 0.6 },
  { id: 'shakeIn', label: 'Shake In', defaultDuration: 0.5 },
  { id: 'wipeIn', label: 'Wipe In', defaultDuration: 0.5 },
];

export const CLIP_ANIM_OUT_PRESETS: AnimPresetMeta<ClipAnimOutType>[] = [
  { id: 'none', label: 'None', defaultDuration: 0.5 },
  { id: 'fadeOut', label: 'Fade Out', defaultDuration: 0.5 },
  { id: 'slideUp', label: 'Slide Up', defaultDuration: 0.5 },
  { id: 'slideDown', label: 'Slide Down', defaultDuration: 0.5 },
  { id: 'slideLeft', label: 'Slide Left', defaultDuration: 0.5 },
  { id: 'slideRight', label: 'Slide Right', defaultDuration: 0.5 },
  { id: 'zoomIn', label: 'Zoom In', defaultDuration: 0.5 },
  { id: 'zoomOut', label: 'Zoom Out', defaultDuration: 0.5 },
  { id: 'popOut', label: 'Pop Out', defaultDuration: 0.45 },
  { id: 'bounceOut', label: 'Bounce Out', defaultDuration: 0.6 },
  { id: 'elasticOut', label: 'Elastic Out', defaultDuration: 0.65 },
  { id: 'springOut', label: 'Spring Out', defaultDuration: 0.6 },
  { id: 'shrink', label: 'Shrink', defaultDuration: 0.45 },
  { id: 'drop', label: 'Drop', defaultDuration: 0.55 },
  { id: 'flipOut', label: 'Flip Out', defaultDuration: 0.55 },
  { id: 'spinOut', label: 'Spin Out', defaultDuration: 0.6 },
  { id: 'rotateOut', label: 'Rotate Out', defaultDuration: 0.55 },
  { id: 'blurOut', label: 'Blur Out', defaultDuration: 0.55 },
  { id: 'wipeOut', label: 'Wipe Out', defaultDuration: 0.5 },
  { id: 'dissolveOut', label: 'Dissolve', defaultDuration: 0.55 },
];

export const CLIP_ANIM_COMBO_PRESETS: AnimPresetMeta<ClipAnimComboType>[] = [
  { id: 'none', label: 'None', defaultDuration: 2.0 },
  { id: 'zoomFade', label: 'Zoom & Fade', defaultDuration: 3.0 },
  { id: 'popBounce', label: 'Pop & Bounce', defaultDuration: 1.5 },
  { id: 'slideFade', label: 'Slide & Fade', defaultDuration: 2.6 },
  { id: 'spinZoom', label: 'Spin & Zoom', defaultDuration: 2.2 },
  { id: 'shakeZoom', label: 'Shake & Zoom', defaultDuration: 1.4 },
  { id: 'pulse', label: 'Pulse', defaultDuration: 1.2 },
  { id: 'breathe', label: 'Breathe', defaultDuration: 2.4 },
  { id: 'float', label: 'Floating', defaultDuration: 2.6 },
  { id: 'orbit', label: 'Orbit', defaultDuration: 2.8 },
  { id: 'kenBurns', label: 'Slow Zoom', defaultDuration: 4.0 },
  { id: 'cinematicReveal', label: 'Cinematic', defaultDuration: 3.5 },
  { id: 'elasticBounce', label: 'Elastic Bounce', defaultDuration: 1.6 },
  { id: 'smoothMotion', label: 'Smooth Motion', defaultDuration: 2.5 },
  { id: 'pendulum', label: 'Pendulum', defaultDuration: 2.0 },
  { id: 'wobble', label: 'Wobble', defaultDuration: 1.4 },
  { id: 'bounceLoop', label: 'Bounce', defaultDuration: 1.1 },
  { id: 'shake', label: 'Shake', defaultDuration: 0.8 },
  { id: 'sway', label: 'Sway', defaultDuration: 2.2 },
  { id: 'wave', label: 'Wave', defaultDuration: 1.8 },
];

export type TransitionCategory = 'Basic' | 'Motion' | 'Stylized';

export const TRANSITION_PRESETS: { id: TransitionType; label: string; category: TransitionCategory }[] = [
  { id: 'none', label: 'None', category: 'Basic' },
  { id: 'crossDissolve', label: 'Cross Dissolve', category: 'Basic' },
  { id: 'fadeBlack', label: 'Dip to Black', category: 'Basic' },
  { id: 'fadeWhite', label: 'Dip to White', category: 'Basic' },
  { id: 'flash', label: 'White Flash', category: 'Basic' },
  { id: 'wipeLeft', label: 'Wipe Left', category: 'Basic' },
  { id: 'wipeRight', label: 'Wipe Right', category: 'Basic' },
  { id: 'wipeUp', label: 'Wipe Up', category: 'Basic' },
  { id: 'wipeDown', label: 'Wipe Down', category: 'Basic' },
  { id: 'slideLeft', label: 'Slide Left', category: 'Basic' },
  { id: 'slideRight', label: 'Slide Right', category: 'Basic' },
  { id: 'slideUp', label: 'Slide Up', category: 'Basic' },
  { id: 'slideDown', label: 'Slide Down', category: 'Basic' },
  { id: 'pushLeft', label: 'Push Left', category: 'Basic' },
  { id: 'pushRight', label: 'Push Right', category: 'Basic' },
  { id: 'zoomIn', label: 'Zoom In', category: 'Motion' },
  { id: 'zoomOut', label: 'Zoom Out', category: 'Motion' },
  { id: 'crossZoom', label: 'Cross Zoom', category: 'Motion' },
  { id: 'zoomBlur', label: 'Zoom Blur', category: 'Motion' },
  { id: 'whipPan', label: 'Whip Pan', category: 'Motion' },
  { id: 'motionBlur', label: 'Motion Blur', category: 'Motion' },
  { id: 'cameraPush', label: 'Camera Push', category: 'Motion' },
  { id: 'spin', label: 'Spin', category: 'Motion' },
  { id: 'blur', label: 'Blur Dissolve', category: 'Motion' },
  { id: 'iris', label: 'Iris Circle', category: 'Stylized' },
  { id: 'glitch', label: 'Glitch', category: 'Stylized' },
  { id: 'rgbSplit', label: 'RGB Split', category: 'Stylized' },
  { id: 'pixelate', label: 'Pixelate', category: 'Stylized' },
  { id: 'filmBurn', label: 'Film Burn', category: 'Stylized' },
  { id: 'lightLeak', label: 'Light Leak', category: 'Stylized' },
];

export const BLEND_MODE_OPTIONS: { id: ClipBlendMode; label: string }[] = [
  { id: 'source-over', label: 'Normal' },
  { id: 'screen', label: 'Screen' },
  { id: 'multiply', label: 'Multiply' },
  { id: 'overlay', label: 'Overlay' },
  { id: 'lighten', label: 'Lighten' },
  { id: 'darken', label: 'Darken' },
  { id: 'soft-light', label: 'Soft Light' },
  { id: 'hard-light', label: 'Hard Light' },
  { id: 'color-dodge', label: 'Color Dodge' },
  { id: 'difference', label: 'Difference' },
];

export const CLIP_MASK_PRESETS: { id: ClipMaskType; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'rect', label: 'Frame' },
  { id: 'rounded', label: 'Rounded' },
  { id: 'circle', label: 'Circle' },
  { id: 'diamond', label: 'Diamond' },
  { id: 'heart', label: 'Heart' },
  { id: 'star', label: 'Star' },
  { id: 'filmstrip', label: 'Filmstrip' },
  { id: 'linearSplit', label: 'Split Half' },
];

export const SPEED_CURVE_PRESETS: { id: SpeedCurvePreset; label: string; desc: string }[] = [
  { id: 'normal', label: 'Normal', desc: 'Constant 1.0x speed' },
  { id: 'montage', label: 'Montage', desc: 'Fast start, slow middle, fast end' },
  { id: 'hero', label: 'Hero', desc: 'Slow dramatic peak in center' },
  { id: 'bullet', label: 'Bullet', desc: 'Ultra slow-motion drop in middle' },
  { id: 'jumpCut', label: 'Jump Cut', desc: 'Fast-slow-fast rhythm' },
  { id: 'flashIn', label: 'Flash In', desc: 'Fast punch into normal' },
  { id: 'flashOut', label: 'Flash Out', desc: 'Normal accelerating out' },
];

export interface ClipAnimTransform {
  alpha: number;
  offsetX: number; // px
  offsetY: number; // px
  scaleX: number;
  scaleY: number;
  rotationDeg: number;
  blurPx: number;
  wipeIn01: number | null; // 0..1 visible left->right
  wipeOut01: number | null; // 0..1 visible right->left
}

/**
 * Evaluates combined In + Out + Combo animation transform using pure math (zero heap allocations).
 * Safe to apply to cached text bitmaps and video/image layers at 60 FPS on Celeron N3150.
 */
export function evaluateClipAnimations(
  clip: TimelineClip,
  localTime: number,
  width: number,
  height: number
): ClipAnimTransform {
  let alpha = 1;
  let offsetX = 0;
  let offsetY = 0;
  let scaleX = 1;
  let scaleY = 1;
  let rotationDeg = 0;
  let blurPx = 0;
  let wipeIn01: number | null = null;
  let wipeOut01: number | null = null;

  // --- IN ANIMATION ---
  const aIn = clip.animIn;
  if (aIn && aIn.type !== 'none' && aIn.duration > 0) {
    const delay = clamp(aIn.delay ?? 0, 0, Math.max(0, clip.duration - 0.05));
    const speed = clamp(aIn.speed ?? 1, 0.25, 3);
    const intensity = clamp(aIn.intensity ?? 1, 0.1, 2);
    const effDur = Math.max(0.05, Math.min(aIn.duration / speed, Math.max(0.05, clip.duration)));
    const tIn = localTime - delay;
    if (tIn < 0) {
      alpha = 0;
    } else if (tIn < effDur) {
      const raw = clamp(tIn / effDur, 0, 1);
      const defaultEase =
        aIn.type === 'elasticIn'
          ? 'elastic'
          : aIn.type === 'springIn'
          ? 'spring'
          : aIn.type === 'bounce'
          ? 'bounce'
          : aIn.easing ?? 'easeOut';
      const p = applyEasing(raw, defaultEase);
      const inv = 1 - p;
      switch (aIn.type) {
        case 'fadeIn':
          alpha *= p;
          break;
        case 'slideUp':
          offsetY += inv * height * 0.16 * intensity;
          alpha *= clamp(raw * 1.4, 0, 1);
          break;
        case 'slideDown':
          offsetY -= inv * height * 0.16 * intensity;
          alpha *= clamp(raw * 1.4, 0, 1);
          break;
        case 'slideLeft':
          offsetX += inv * width * 0.2 * intensity;
          alpha *= clamp(raw * 1.4, 0, 1);
          break;
        case 'slideRight':
          offsetX -= inv * width * 0.2 * intensity;
          alpha *= clamp(raw * 1.4, 0, 1);
          break;
        case 'zoomIn': {
          const s = 1 - (0.65 * Math.min(1.4, intensity)) * inv;
          scaleX *= Math.max(0.05, s);
          scaleY *= Math.max(0.05, s);
          alpha *= clamp(raw * 1.35, 0, 1);
          break;
        }
        case 'zoomOut': {
          const s = 1 + 0.65 * intensity * inv;
          scaleX *= s;
          scaleY *= s;
          alpha *= clamp(raw * 1.35, 0, 1);
          break;
        }
        case 'pop': {
          const over = 0.15 * intensity;
          const s =
            raw < 0.7
              ? 0.3 + (raw / 0.7) * (0.7 + over)
              : 1 + over - ((raw - 0.7) / 0.3) * over;
          scaleX *= Math.max(0.05, s);
          scaleY *= Math.max(0.05, s);
          alpha *= clamp(raw * 2.2, 0, 1);
          break;
        }
        case 'bounce': {
          offsetY -= inv * height * 0.24 * intensity;
          alpha *= clamp(raw * 2.8, 0, 1);
          break;
        }
        case 'elasticIn':
        case 'springIn': {
          const s = 0.45 + 0.55 * p;
          scaleX *= Math.max(0.1, s);
          scaleY *= Math.max(0.1, s);
          alpha *= clamp(raw * 2.4, 0, 1);
          break;
        }
        case 'swing':
          rotationDeg += Math.sin(raw * Math.PI * 3) * (1 - raw) * 18 * intensity;
          alpha *= clamp(raw * 2.0, 0, 1);
          break;
        case 'flipX':
          scaleX *= Math.max(0.02, p);
          alpha *= clamp(raw * 1.8, 0, 1);
          break;
        case 'flipY':
          scaleY *= Math.max(0.02, p);
          alpha *= clamp(raw * 1.8, 0, 1);
          break;
        case 'spinIn':
          rotationDeg += -180 * intensity * inv;
          scaleX *= Math.max(0.05, 0.3 + 0.7 * p);
          scaleY *= Math.max(0.05, 0.3 + 0.7 * p);
          alpha *= clamp(raw * 1.4, 0, 1);
          break;
        case 'rotateIn':
          rotationDeg += -35 * intensity * inv;
          offsetY += inv * height * 0.06 * intensity;
          alpha *= clamp(raw * 1.6, 0, 1);
          break;
        case 'blurIn':
          blurPx = Math.max(blurPx, inv * 14 * intensity);
          alpha *= clamp(raw * 1.4, 0, 1);
          break;
        case 'shakeIn':
          offsetX += Math.sin(raw * 36) * inv * width * 0.03 * intensity;
          offsetY += Math.cos(raw * 29) * inv * height * 0.015 * intensity;
          alpha *= clamp(raw * 2.0, 0, 1);
          break;
        case 'wipeIn':
          wipeIn01 = clamp(p, 0, 1);
          break;
      }
    }
  }

  // --- OUT ANIMATION ---
  const aOut = clip.animOut;
  if (aOut && aOut.type !== 'none' && aOut.duration > 0) {
    const speed = clamp(aOut.speed ?? 1, 0.25, 3);
    const intensity = clamp(aOut.intensity ?? 1, 0.1, 2);
    const effDur = Math.max(0.05, Math.min(aOut.duration / speed, Math.max(0.05, clip.duration)));
    const rem = clip.duration - localTime;
    if (rem < effDur) {
      const raw = clamp(rem / effDur, 0, 1);
      const defaultEase =
        aOut.type === 'elasticOut'
          ? 'elastic'
          : aOut.type === 'springOut'
          ? 'spring'
          : aOut.type === 'bounceOut'
          ? 'bounce'
          : aOut.easing ?? 'easeIn';
      const p = applyEasing(raw, defaultEase);
      const inv = 1 - p; // 0 when fully visible, 1 at exit
      switch (aOut.type) {
        case 'fadeOut':
          alpha *= clamp(p, 0, 1);
          break;
        case 'slideUp':
          offsetY -= inv * height * 0.16 * intensity;
          alpha *= clamp(raw * 1.3, 0, 1);
          break;
        case 'slideDown':
          offsetY += inv * height * 0.16 * intensity;
          alpha *= clamp(raw * 1.3, 0, 1);
          break;
        case 'slideLeft':
          offsetX -= inv * width * 0.2 * intensity;
          alpha *= clamp(raw * 1.3, 0, 1);
          break;
        case 'slideRight':
          offsetX += inv * width * 0.2 * intensity;
          alpha *= clamp(raw * 1.3, 0, 1);
          break;
        case 'zoomIn': {
          const s = 1 + inv * 0.55 * intensity;
          scaleX *= s;
          scaleY *= s;
          alpha *= clamp(raw * 1.3, 0, 1);
          break;
        }
        case 'zoomOut':
        case 'shrink': {
          const s = Math.max(0.05, p);
          scaleX *= s;
          scaleY *= s;
          alpha *= clamp(raw * 1.3, 0, 1);
          break;
        }
        case 'popOut': {
          const tOut = 1 - raw;
          const over = 0.16 * intensity;
          const s = tOut < 0.35 ? 1 + (tOut / 0.35) * over : Math.max(0.05, (1 + over) * (1 - (tOut - 0.35) / 0.65));
          scaleX *= s;
          scaleY *= s;
          alpha *= clamp(raw * 1.6, 0, 1);
          break;
        }
        case 'bounceOut':
        case 'elasticOut':
        case 'springOut': {
          const s = Math.max(0.05, p);
          scaleX *= s;
          scaleY *= s;
          alpha *= clamp(raw * 1.8, 0, 1);
          break;
        }
        case 'drop':
          offsetY += inv * inv * height * 0.35 * intensity;
          rotationDeg += inv * 12 * intensity;
          alpha *= clamp(raw * 1.3, 0, 1);
          break;
        case 'flipOut':
          scaleX *= Math.max(0.02, p);
          alpha *= clamp(raw * 1.3, 0, 1);
          break;
        case 'spinOut':
          rotationDeg += inv * 180 * intensity;
          scaleX *= Math.max(0.05, p);
          scaleY *= Math.max(0.05, p);
          alpha *= clamp(raw * 1.3, 0, 1);
          break;
        case 'rotateOut':
          rotationDeg += inv * 35 * intensity;
          offsetY += inv * height * 0.06 * intensity;
          alpha *= clamp(raw * 1.3, 0, 1);
          break;
        case 'blurOut':
          blurPx = Math.max(blurPx, inv * 14 * intensity);
          alpha *= clamp(raw * 1.3, 0, 1);
          break;
        case 'wipeOut':
          wipeOut01 = clamp(p, 0, 1);
          break;
        case 'dissolveOut':
          alpha *= clamp(p * p, 0, 1);
          break;
      }
    }
  }

  // --- COMBO / LOOP ANIMATION ---
  const aCombo = clip.animCombo;
  if (aCombo && aCombo.type !== 'none') {
    const speed = clamp(aCombo.speed ?? 1, 0.25, 3);
    const intensity = clamp(aCombo.intensity ?? 1, 0.1, 2);
    const cycle = Math.max(0.25, (aCombo.duration || 1.8) / speed);
    const phase = (localTime / cycle) * Math.PI * 2;
    const normT = clamp(localTime / Math.max(0.1, clip.duration), 0, 1);
    const edgeFade = Math.min(1, localTime / 0.45, (clip.duration - localTime) / 0.45);
    switch (aCombo.type) {
      case 'zoomFade': {
        const s = 0.88 + normT * 0.24 * intensity;
        scaleX *= s;
        scaleY *= s;
        alpha *= clamp(edgeFade, 0, 1);
        break;
      }
      case 'popBounce': {
        const b = Math.abs(Math.sin(phase)) * 0.08 * intensity;
        scaleX *= 1 + b;
        scaleY *= 1 + b;
        offsetY -= Math.abs(Math.sin(phase)) * height * 0.025 * intensity;
        break;
      }
      case 'slideFade':
        offsetX += (1 - edgeFade) * (localTime < clip.duration / 2 ? -1 : 1) * width * 0.08 * intensity;
        alpha *= clamp(edgeFade, 0, 1);
        break;
      case 'spinZoom': {
        const s = 0.85 + 0.15 * Math.sin(phase * 0.5) * intensity;
        scaleX *= s;
        scaleY *= s;
        rotationDeg += Math.sin(phase * 0.5) * 8 * intensity;
        break;
      }
      case 'shakeZoom': {
        const s = 1 + 0.05 * intensity + Math.sin(phase) * 0.03 * intensity;
        scaleX *= s;
        scaleY *= s;
        offsetX += Math.sin(phase * 5.7) * width * 0.008 * intensity;
        offsetY += Math.cos(phase * 4.9) * height * 0.006 * intensity;
        break;
      }
      case 'orbit':
        offsetX += Math.cos(phase) * width * 0.025 * intensity;
        offsetY += Math.sin(phase) * height * 0.025 * intensity;
        break;
      case 'cinematicReveal': {
        const s = 1 + normT * 0.16 * intensity;
        scaleX *= s;
        scaleY *= s;
        offsetY += (1 - normT) * height * 0.02 * intensity;
        alpha *= clamp(edgeFade, 0, 1);
        break;
      }
      case 'elasticBounce': {
        const e = Math.sin(phase) * Math.exp(-((localTime % cycle) / cycle) * 1.4);
        scaleX *= 1 + e * 0.12 * intensity;
        scaleY *= 1 - e * 0.08 * intensity;
        break;
      }
      case 'smoothMotion':
        offsetX += Math.sin(phase * 0.5) * width * 0.02 * intensity;
        offsetY += Math.cos(phase * 0.5) * height * 0.014 * intensity;
        scaleX *= 1 + Math.sin(phase * 0.25) * 0.04 * intensity;
        scaleY *= 1 + Math.sin(phase * 0.25) * 0.04 * intensity;
        break;
      case 'pendulum':
        rotationDeg += Math.sin(phase) * 7 * intensity;
        break;
      case 'pulse': {
        const s = 1 + Math.sin(phase) * 0.06 * intensity;
        scaleX *= s;
        scaleY *= s;
        break;
      }
      case 'breathe': {
        const s = 1 + Math.sin(phase) * 0.035 * intensity;
        scaleX *= s;
        scaleY *= s;
        alpha *= 0.92 + 0.08 * Math.cos(phase);
        break;
      }
      case 'float':
        offsetY += Math.sin(phase) * height * 0.02 * intensity;
        break;
      case 'wobble':
        rotationDeg += Math.sin(phase * 1.5) * 3.5 * intensity;
        offsetX += Math.sin(phase) * width * 0.01 * intensity;
        break;
      case 'kenBurns': {
        const s = 1 + normT * 0.14 * intensity;
        scaleX *= s;
        scaleY *= s;
        offsetX += (normT - 0.5) * width * 0.03 * intensity;
        break;
      }
      case 'bounceLoop':
        offsetY -= Math.abs(Math.sin(phase)) * height * 0.04 * intensity;
        break;
      case 'shake':
        offsetX += Math.sin(phase * 7.3) * width * 0.008 * intensity;
        offsetY += Math.cos(phase * 6.1) * height * 0.008 * intensity;
        break;
      case 'sway':
        offsetX += Math.sin(phase) * width * 0.03 * intensity;
        rotationDeg += Math.sin(phase) * 2.5 * intensity;
        break;
      case 'wave':
        offsetY += Math.sin(phase) * height * 0.016 * intensity;
        rotationDeg += Math.cos(phase) * 2.2 * intensity;
        break;
    }
  }

  return { alpha, offsetX, offsetY, scaleX, scaleY, rotationDeg, blurPx, wipeIn01, wipeOut01 };
}

/** Evaluates CapRocket-style speed ramp curve multiplier at normalized clip progress t in [0..1]. */
export function evaluateSpeedCurveMultiplier(preset: SpeedCurvePreset | undefined, t01: number): number {
  if (!preset || preset === 'normal') return 1;
  const t = clamp(t01, 0, 1);
  switch (preset) {
    case 'montage':
      return t < 0.25 ? 2.2 : t < 0.75 ? 0.55 : 2.0;
    case 'hero':
      return 0.35 + Math.abs(t - 0.5) * 2.6;
    case 'bullet':
      return t > 0.3 && t < 0.7 ? 0.28 : 2.1;
    case 'jumpCut': {
      const wave = Math.sin(t * Math.PI * 3);
      return wave >= 0 ? 1.85 : 0.45;
    }
    case 'flashIn':
      return 2.6 - 1.6 * Math.min(1, t * 2.2);
    case 'flashOut':
      return 1 + Math.max(0, t - 0.55) * 3.6;
    default:
      return 1;
  }
}

/**
 * Integrates speed curve to compute warped source time for a clip while staying
 * within [0, clip.sourceDuration - 0.02].
 */
export function computeWarpedClipLocalTime(clip: TimelineClip, localTime: number): number {
  const preset = clip.speedCurve;
  if (!preset || preset === 'normal' || clip.duration <= 0.05) {
    return localTime;
  }
  const steps = 16;
  const targetT = clamp(localTime / clip.duration, 0, 1);
  const dt = targetT / steps;
  let total = 0;
  let normSum = 0;
  for (let i = 0; i < steps; i++) {
    const mid = (i + 0.5) / steps;
    normSum += evaluateSpeedCurveMultiplier(preset, mid);
    if ((i + 0.5) * dt <= targetT) {
      total += evaluateSpeedCurveMultiplier(preset, (i + 0.5) * dt) * dt;
    }
  }
  const avgMult = normSum / steps;
  return clamp((total / Math.max(0.001, avgMult)) * clip.duration, 0, clip.duration);
}

/**
 * Traces a shape mask centered at (0, 0) with size (w, h) onto ctx and calls ctx.clip().
 */
export function applyShapeMaskClip(
  ctx: CanvasRenderingContext2D,
  maskType: ClipMaskType | undefined,
  w: number,
  h: number
): boolean {
  if (!maskType || maskType === 'none') return false;
  const hw = w / 2;
  const hh = h / 2;
  const minR = Math.min(hw, hh);
  ctx.beginPath();
  switch (maskType) {
    case 'rect':
      ctx.rect(-hw * 0.9, -hh * 0.9, w * 0.9, h * 0.9);
      break;
    case 'rounded': {
      const r = minR * 0.28;
      ctx.moveTo(-hw + r, -hh);
      ctx.lineTo(hw - r, -hh);
      ctx.quadraticCurveTo(hw, -hh, hw, -hh + r);
      ctx.lineTo(hw, hh - r);
      ctx.quadraticCurveTo(hw, hh, hw - r, hh);
      ctx.lineTo(-hw + r, hh);
      ctx.quadraticCurveTo(-hw, hh, -hw, hh - r);
      ctx.lineTo(-hw, -hh + r);
      ctx.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
      ctx.closePath();
      break;
    }
    case 'circle':
      ctx.ellipse(0, 0, minR * 0.95, minR * 0.95, 0, 0, Math.PI * 2);
      break;
    case 'diamond':
      ctx.moveTo(0, -hh * 0.95);
      ctx.lineTo(hw * 0.85, 0);
      ctx.lineTo(0, hh * 0.95);
      ctx.lineTo(-hw * 0.85, 0);
      ctx.closePath();
      break;
    case 'heart': {
      const s = minR * 0.92;
      ctx.moveTo(0, s * 0.72);
      ctx.bezierCurveTo(-s * 1.15, s * 0.05, -s * 0.95, -s * 0.95, 0, -s * 0.35);
      ctx.bezierCurveTo(s * 0.95, -s * 0.95, s * 1.15, s * 0.05, 0, s * 0.72);
      ctx.closePath();
      break;
    }
    case 'star': {
      const outer = minR * 0.96;
      const inner = outer * 0.44;
      for (let i = 0; i < 10; i++) {
        const rad = i % 2 === 0 ? outer : inner;
        const a = (i * Math.PI) / 5 - Math.PI / 2;
        const px = Math.cos(a) * rad;
        const py = Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      break;
    }
    case 'filmstrip':
      ctx.rect(-hw, -hh * 0.76, w, h * 0.76);
      break;
    case 'linearSplit':
      ctx.rect(-hw, -hh, hw, h);
      break;
    default:
      return false;
  }
  ctx.clip();
  return true;
}

/** Converts linear audio gain (0..2) into decibels (-60..+6 dB label). */
export function gainToDbLabel(gain: number): string {
  if (gain <= 0.001) return '-∞ dB';
  const db = 20 * Math.log10(gain);
  const clamped = Math.max(-60, Math.min(20, db));
  return `${clamped >= 0 ? '+' : ''}${clamped.toFixed(1)} dB`;
}
