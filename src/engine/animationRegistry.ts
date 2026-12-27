import { KeyframeProperty, TimelineClip } from '../types/editor';

export type AnimationGroup = 'Transform' | 'Crop' | 'Corners' | 'Color & FX' | 'Audio' | 'Text';

export interface AnimatablePropertyDef {
  key: KeyframeProperty;
  label: string;
  group: AnimationGroup;
  min: number;
  max: number;
  step: number;
  unit: string;
  defaultValue: number;
  supports: ('visual' | 'text' | 'audio')[];
}

export const ANIMATABLE_PROPERTIES: AnimatablePropertyDef[] = [
  // Transform
  { key: 'positionX', label: 'Position X', group: 'Transform', min: -100, max: 100, step: 1, unit: '%', defaultValue: 0, supports: ['visual', 'text'] },
  { key: 'positionY', label: 'Position Y', group: 'Transform', min: -100, max: 100, step: 1, unit: '%', defaultValue: 0, supports: ['visual', 'text'] },
  { key: 'scaleX', label: 'Scale X', group: 'Transform', min: 0.1, max: 4, step: 0.05, unit: '×', defaultValue: 1, supports: ['visual', 'text'] },
  { key: 'scaleY', label: 'Scale Y', group: 'Transform', min: 0.1, max: 4, step: 0.05, unit: '×', defaultValue: 1, supports: ['visual', 'text'] },
  { key: 'rotation', label: 'Rotation', group: 'Transform', min: -360, max: 360, step: 1, unit: '°', defaultValue: 0, supports: ['visual', 'text'] },
  { key: 'anchorX', label: 'Anchor X', group: 'Transform', min: 0, max: 100, step: 1, unit: '%', defaultValue: 50, supports: ['visual', 'text'] },
  { key: 'anchorY', label: 'Anchor Y', group: 'Transform', min: 0, max: 100, step: 1, unit: '%', defaultValue: 50, supports: ['visual', 'text'] },
  { key: 'opacity', label: 'Opacity', group: 'Transform', min: 0, max: 1, step: 0.02, unit: '', defaultValue: 1, supports: ['visual', 'text'] },

  // Crop
  { key: 'cropX', label: 'Crop X', group: 'Crop', min: 0, max: 95, step: 0.5, unit: '%', defaultValue: 0, supports: ['visual'] },
  { key: 'cropY', label: 'Crop Y', group: 'Crop', min: 0, max: 95, step: 0.5, unit: '%', defaultValue: 0, supports: ['visual'] },
  { key: 'cropWidth', label: 'Crop Width', group: 'Crop', min: 5, max: 100, step: 0.5, unit: '%', defaultValue: 100, supports: ['visual'] },
  { key: 'cropHeight', label: 'Crop Height', group: 'Crop', min: 5, max: 100, step: 0.5, unit: '%', defaultValue: 100, supports: ['visual'] },

  // Corners & Curved Border (visual clips + text backgrounds)
  { key: 'cornerRadius', label: 'Corner Radius', group: 'Corners', min: 0, max: 50, step: 0.5, unit: '%', defaultValue: 0, supports: ['visual', 'text'] },
  { key: 'cornerRadiusTL', label: 'Top-Left', group: 'Corners', min: 0, max: 50, step: 0.5, unit: '%', defaultValue: 0, supports: ['visual', 'text'] },
  { key: 'cornerRadiusTR', label: 'Top-Right', group: 'Corners', min: 0, max: 50, step: 0.5, unit: '%', defaultValue: 0, supports: ['visual', 'text'] },
  { key: 'cornerRadiusBR', label: 'Bottom-Right', group: 'Corners', min: 0, max: 50, step: 0.5, unit: '%', defaultValue: 0, supports: ['visual', 'text'] },
  { key: 'cornerRadiusBL', label: 'Bottom-Left', group: 'Corners', min: 0, max: 50, step: 0.5, unit: '%', defaultValue: 0, supports: ['visual', 'text'] },
  { key: 'borderWidth', label: 'Border Width', group: 'Corners', min: 0, max: 40, step: 0.5, unit: 'px', defaultValue: 4, supports: ['visual', 'text'] },
  { key: 'borderOpacity', label: 'Border Opacity', group: 'Corners', min: 0, max: 1, step: 0.02, unit: '', defaultValue: 1, supports: ['visual', 'text'] },
  { key: 'borderColorMix', label: 'Border Color Shift', group: 'Corners', min: 0, max: 100, step: 1, unit: '%', defaultValue: 0, supports: ['visual', 'text'] },

  // Video & Color Effects
  { key: 'brightness', label: 'Brightness', group: 'Color & FX', min: 20, max: 200, step: 1, unit: '%', defaultValue: 100, supports: ['visual'] },
  { key: 'contrast', label: 'Contrast', group: 'Color & FX', min: 20, max: 200, step: 1, unit: '%', defaultValue: 100, supports: ['visual'] },
  { key: 'saturation', label: 'Saturation', group: 'Color & FX', min: 0, max: 200, step: 1, unit: '%', defaultValue: 100, supports: ['visual'] },
  { key: 'exposure', label: 'Exposure', group: 'Color & FX', min: -100, max: 100, step: 1, unit: '', defaultValue: 0, supports: ['visual'] },
  { key: 'temperature', label: 'Temperature', group: 'Color & FX', min: -100, max: 100, step: 1, unit: '', defaultValue: 0, supports: ['visual'] },
  { key: 'tint', label: 'Tint', group: 'Color & FX', min: -100, max: 100, step: 1, unit: '', defaultValue: 0, supports: ['visual'] },
  { key: 'grayscale', label: 'Grayscale', group: 'Color & FX', min: 0, max: 100, step: 1, unit: '%', defaultValue: 0, supports: ['visual'] },
  { key: 'blur', label: 'Blur', group: 'Color & FX', min: 0, max: 20, step: 0.5, unit: 'px', defaultValue: 0, supports: ['visual'] },
  { key: 'sharpen', label: 'Sharpen', group: 'Color & FX', min: 0, max: 100, step: 1, unit: '%', defaultValue: 0, supports: ['visual'] },
  { key: 'vignette', label: 'Vignette', group: 'Color & FX', min: 0, max: 100, step: 1, unit: '%', defaultValue: 0, supports: ['visual'] },
  { key: 'chromaKeyTolerance', label: 'Chroma Tolerance', group: 'Color & FX', min: 5, max: 95, step: 1, unit: '%', defaultValue: 38, supports: ['visual'] },
  { key: 'chromaKeySoftness', label: 'Chroma Edge', group: 'Color & FX', min: 0, max: 50, step: 1, unit: '%', defaultValue: 12, supports: ['visual'] },

  // Audio
  { key: 'volume', label: 'Volume', group: 'Audio', min: 0, max: 2, step: 0.05, unit: '×', defaultValue: 1, supports: ['audio'] },
  { key: 'pan', label: 'Balance (L/R)', group: 'Audio', min: -1, max: 1, step: 0.05, unit: '', defaultValue: 0, supports: ['audio'] },

  // Text
  { key: 'fontSize', label: 'Font Size', group: 'Text', min: 16, max: 220, step: 1, unit: 'px', defaultValue: 56, supports: ['text'] },
  { key: 'letterSpacing', label: 'Letter Spacing', group: 'Text', min: -6, max: 40, step: 0.5, unit: 'px', defaultValue: 0, supports: ['text'] },
  { key: 'wordSpacing', label: 'Word Spacing', group: 'Text', min: -8, max: 48, step: 0.5, unit: 'px', defaultValue: 0, supports: ['text'] },
  { key: 'lineHeight', label: 'Line Spacing', group: 'Text', min: 0.75, max: 3, step: 0.05, unit: '×', defaultValue: 1.24, supports: ['text'] },
  { key: 'paragraphSpacing', label: 'Para Spacing', group: 'Text', min: 0, max: 80, step: 1, unit: 'px', defaultValue: 8, supports: ['text'] },
  { key: 'strokeWidth', label: 'Outline Width', group: 'Text', min: 0, max: 16, step: 0.5, unit: 'px', defaultValue: 0, supports: ['text'] },
  { key: 'shadowOpacity', label: 'Shadow Opacity', group: 'Text', min: 0, max: 1, step: 0.05, unit: '', defaultValue: 0.65, supports: ['text'] },
  { key: 'glowOpacity', label: 'Glow Opacity', group: 'Text', min: 0, max: 1, step: 0.05, unit: '', defaultValue: 0.75, supports: ['text'] },
  { key: 'textBlur', label: 'Text Blur', group: 'Text', min: 0, max: 20, step: 0.5, unit: 'px', defaultValue: 0, supports: ['text'] },
  { key: 'colorMix', label: 'Color Shift', group: 'Text', min: 0, max: 100, step: 1, unit: '%', defaultValue: 0, supports: ['text'] },
  { key: 'maskProgress', label: 'Reveal Mask', group: 'Text', min: 0, max: 100, step: 1, unit: '%', defaultValue: 100, supports: ['text'] },
  { key: 'backgroundOpacity', label: 'BG Opacity', group: 'Text', min: 0, max: 1, step: 0.05, unit: '', defaultValue: 0.65, supports: ['text'] },
];

export const PROPERTY_MAP: Record<KeyframeProperty, AnimatablePropertyDef> =
  Object.fromEntries(ANIMATABLE_PROPERTIES.map((d) => [d.key, d])) as Record<
    KeyframeProperty,
    AnimatablePropertyDef
  >;

export function getPropertiesForClip(clip: TimelineClip): AnimatablePropertyDef[] {
  const isText = clip.kind === 'text';
  const isVisual = clip.kind === 'video' || clip.kind === 'image' || clip.kind === 'color';
  const isAudioCapable = clip.kind === 'video' || clip.kind === 'audio';

  return ANIMATABLE_PROPERTIES.filter((def) => {
    if (isText && def.supports.includes('text')) return true;
    if (isVisual && def.supports.includes('visual')) return true;
    if (isAudioCapable && def.supports.includes('audio')) return true;
    return false;
  });
}

export function formatPropertyValue(prop: KeyframeProperty, value: number): string {
  const def = PROPERTY_MAP[prop];
  if (!def) return String(Number(value.toFixed(2)));
  const decimals = def.step >= 1 ? 0 : def.step >= 0.1 ? 1 : 2;
  return `${value.toFixed(decimals)}${def.unit}`;
}
