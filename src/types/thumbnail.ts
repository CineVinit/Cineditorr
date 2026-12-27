export type ThumbnailResolutionPreset = 'youtube' | 'fullhd' | 'square' | 'vertical' | 'custom';
export type ThumbnailFitMode = 'fit' | 'fill' | 'stretch';
export type ThumbnailExportFormat = 'png' | 'jpeg' | 'webp' | 'bmp';
export type ThumbnailShapeKind = 'rect' | 'rounded' | 'circle' | 'arrow' | 'badge' | 'triangle' | 'line';

export interface ThumbnailAdjustments {
  brightness: number; // 0..200 (100 default)
  contrast: number; // 0..200 (100 default)
  saturation: number; // 0..200 (100 default)
  exposure: number; // -100..100 (0 default)
  temperature: number; // -100..100 (0 default)
  tint: number; // -100..100 (0 default)
  grayscale: number; // 0..100 (0 default)
  blur: number; // 0..20 (0 default)
  sharpen: number; // 0..100 (0 default)
  vignette: number; // 0..100 (0 default)
}

export interface ThumbnailBorder {
  enabled: boolean;
  color: string;
  width: number; // px relative to canvas
  radius: number; // 0..50 (%)
}

export interface ThumbnailShadow {
  enabled: boolean;
  color: string;
  blur: number;
  offsetX: number;
  offsetY: number;
  opacity: number; // 0..1
}

export interface ThumbnailCrop {
  x: number; // 0..95 (%)
  y: number; // 0..95 (%)
  width: number; // 5..100 (%)
  height: number; // 5..100 (%)
}

export interface ThumbnailLayerBase {
  id: string;
  name: string;
  kind: 'image' | 'text' | 'shape';
  visible: boolean;
  locked: boolean;
  opacity: number; // 0..1
  x: number; // % of canvas width from center (-100..100)
  y: number; // % of canvas height from center (-100..100)
  scale: number; // 0.1..5
  rotation: number; // degrees (-360..360)
  flipH: boolean;
  flipV: boolean;
  shadow: ThumbnailShadow;
}

export interface ThumbnailImageLayer extends ThumbnailLayerBase {
  kind: 'image';
  src: string; // dataURL, objectURL, or asset URL
  naturalWidth: number;
  naturalHeight: number;
  fit: ThumbnailFitMode;
  crop: ThumbnailCrop;
  border: ThumbnailBorder;
  adjustments: ThumbnailAdjustments;
  sourceTimestamp?: number;
  sourceMediaName?: string;
}

export interface ThumbnailTextLayer extends ThumbnailLayerBase {
  kind: 'text';
  text: string;
  fontFamily: string;
  fontSize: number; // px relative to 1280px reference width
  fontWeight: 400 | 500 | 600 | 700;
  fontStyle: 'normal' | 'italic';
  align: 'left' | 'center' | 'right';
  letterSpacing: number; // px relative to 1280px reference width
  lineHeight: number; // multiplier
  textTransform: 'none' | 'uppercase' | 'lowercase' | 'capitalize';
  color: string;
  fillMode: 'solid' | 'gradient';
  gradientStart: string;
  gradientEnd: string;
  gradientAngle: number;
  strokeEnabled: boolean;
  strokeColor: string;
  strokeWidth: number;
  backgroundEnabled: boolean;
  backgroundColor: string;
  backgroundOpacity: number;
  backgroundPaddingX: number;
  backgroundPaddingY: number;
  backgroundRadius: number;
  glowEnabled: boolean;
  glowColor: string;
  glowBlur: number;
}

export interface ThumbnailShapeLayer extends ThumbnailLayerBase {
  kind: 'shape';
  shape: ThumbnailShapeKind;
  widthPct: number; // % of canvas width
  heightPct: number; // % of canvas height
  fillMode: 'solid' | 'gradient';
  fillColor: string;
  gradientStart: string;
  gradientEnd: string;
  gradientAngle: number;
  strokeEnabled: boolean;
  strokeColor: string;
  strokeWidth: number;
  cornerRadius: number; // 0..50 (%)
}

export type ThumbnailLayer = ThumbnailImageLayer | ThumbnailTextLayer | ThumbnailShapeLayer;

export interface ThumbnailBackground {
  mode: 'solid' | 'gradient' | 'image';
  color: string;
  gradientStart: string;
  gradientEnd: string;
  gradientAngle: number;
  imageSrc?: string;
  imageFit: ThumbnailFitMode;
  imageDim: number; // 0..0.9 dark overlay
  imageBlur: number; // 0..20
  adjustments: ThumbnailAdjustments;
}

export interface ThumbnailProject {
  formatVersion: '1.0';
  id: string;
  name: string;
  updatedAt: string;
  preset: ThumbnailResolutionPreset;
  width: number;
  height: number;
  lockAspect: boolean;
  fitMode: ThumbnailFitMode;
  background: ThumbnailBackground;
  layers: ThumbnailLayer[]; // index 0 = bottom, last = top
}

export const THUMBNAIL_PRESETS: Record<
  Exclude<ThumbnailResolutionPreset, 'custom'>,
  { label: string; width: number; height: number }
> = {
  youtube: { label: 'YouTube Thumbnail', width: 1280, height: 720 },
  fullhd: { label: 'Full HD', width: 1920, height: 1080 },
  square: { label: 'Square', width: 1080, height: 1080 },
  vertical: { label: 'Vertical', width: 1080, height: 1920 },
};

export function defaultThumbnailAdjustments(): ThumbnailAdjustments {
  return {
    brightness: 100,
    contrast: 100,
    saturation: 100,
    exposure: 0,
    temperature: 0,
    tint: 0,
    grayscale: 0,
    blur: 0,
    sharpen: 0,
    vignette: 0,
  };
}

export function defaultThumbnailShadow(enabled = false): ThumbnailShadow {
  return {
    enabled,
    color: '#000000',
    blur: 18,
    offsetX: 0,
    offsetY: 6,
    opacity: 0.72,
  };
}

export function defaultThumbnailCrop(): ThumbnailCrop {
  return { x: 0, y: 0, width: 100, height: 100 };
}

export function defaultThumbnailBorder(): ThumbnailBorder {
  return { enabled: false, color: '#a855f7', width: 6, radius: 4 };
}

export function createDefaultThumbnailProject(name = 'Untitled Thumbnail'): ThumbnailProject {
  return {
    formatVersion: '1.0',
    id: `thumb-${Date.now()}`,
    name,
    updatedAt: new Date().toISOString(),
    preset: 'youtube',
    width: 1280,
    height: 720,
    lockAspect: true,
    fitMode: 'fill',
    background: {
      mode: 'gradient',
      color: '#0b0a14',
      gradientStart: '#120d26',
      gradientEnd: '#2e1065',
      gradientAngle: 135,
      imageFit: 'fill',
      imageDim: 0,
      imageBlur: 0,
      adjustments: defaultThumbnailAdjustments(),
    },
    layers: [],
  };
}
