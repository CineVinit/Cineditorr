import {
  defaultThumbnailAdjustments,
  defaultThumbnailShadow,
  ThumbnailLayer,
  ThumbnailProject,
} from '../types/thumbnail';
import { uid } from '../utils/format';

export interface ThumbnailTemplateDef {
  id: string;
  name: string;
  category: string;
  accent: string;
  previewBg: string;
  build: (base: ThumbnailProject) => Partial<ThumbnailProject>;
}

function textLayer(partial: {
  name: string;
  text: string;
  x?: number;
  y?: number;
  rotation?: number;
  fontFamily: string;
  fontSize: number;
  fontWeight?: 400 | 500 | 600 | 700;
  fontStyle?: 'normal' | 'italic';
  align?: 'left' | 'center' | 'right';
  letterSpacing?: number;
  lineHeight?: number;
  textTransform?: 'none' | 'uppercase' | 'lowercase' | 'capitalize';
  color?: string;
  fillMode?: 'solid' | 'gradient';
  gradientStart?: string;
  gradientEnd?: string;
  gradientAngle?: number;
  strokeEnabled?: boolean;
  strokeColor?: string;
  strokeWidth?: number;
  backgroundEnabled?: boolean;
  backgroundColor?: string;
  backgroundOpacity?: number;
  backgroundPaddingX?: number;
  backgroundPaddingY?: number;
  backgroundRadius?: number;
  glowEnabled?: boolean;
  glowColor?: string;
  glowBlur?: number;
  shadow?: boolean;
}): ThumbnailLayer {
  return {
    id: uid('tl'),
    name: partial.name,
    kind: 'text',
    visible: true,
    locked: false,
    opacity: 1,
    x: partial.x ?? 0,
    y: partial.y ?? 0,
    scale: 1,
    rotation: partial.rotation ?? 0,
    flipH: false,
    flipV: false,
    shadow: defaultThumbnailShadow(partial.shadow ?? true),
    text: partial.text,
    fontFamily: partial.fontFamily,
    fontSize: partial.fontSize,
    fontWeight: partial.fontWeight ?? 700,
    fontStyle: partial.fontStyle ?? 'normal',
    align: partial.align ?? 'center',
    letterSpacing: partial.letterSpacing ?? 0,
    lineHeight: partial.lineHeight ?? 1.05,
    textTransform: partial.textTransform ?? 'none',
    color: partial.color ?? '#ffffff',
    fillMode: partial.fillMode ?? 'solid',
    gradientStart: partial.gradientStart ?? '#ffffff',
    gradientEnd: partial.gradientEnd ?? '#a855f7',
    gradientAngle: partial.gradientAngle ?? 90,
    strokeEnabled: partial.strokeEnabled ?? false,
    strokeColor: partial.strokeColor ?? '#000000',
    strokeWidth: partial.strokeWidth ?? 8,
    backgroundEnabled: partial.backgroundEnabled ?? false,
    backgroundColor: partial.backgroundColor ?? '#7c3aed',
    backgroundOpacity: partial.backgroundOpacity ?? 0.92,
    backgroundPaddingX: partial.backgroundPaddingX ?? 0.4,
    backgroundPaddingY: partial.backgroundPaddingY ?? 0.18,
    backgroundRadius: partial.backgroundRadius ?? 12,
    glowEnabled: partial.glowEnabled ?? false,
    glowColor: partial.glowColor ?? '#a855f7',
    glowBlur: partial.glowBlur ?? 24,
  };
}

function shapeLayer(partial: {
  name: string;
  shape: 'rect' | 'rounded' | 'circle' | 'arrow' | 'badge' | 'triangle' | 'line';
  x?: number;
  y?: number;
  widthPct: number;
  heightPct: number;
  rotation?: number;
  opacity?: number;
  fillMode?: 'solid' | 'gradient';
  fillColor?: string;
  gradientStart?: string;
  gradientEnd?: string;
  gradientAngle?: number;
  strokeEnabled?: boolean;
  strokeColor?: string;
  strokeWidth?: number;
  cornerRadius?: number;
  shadow?: boolean;
}): ThumbnailLayer {
  return {
    id: uid('ts'),
    name: partial.name,
    kind: 'shape',
    visible: true,
    locked: false,
    opacity: partial.opacity ?? 1,
    x: partial.x ?? 0,
    y: partial.y ?? 0,
    scale: 1,
    rotation: partial.rotation ?? 0,
    flipH: false,
    flipV: false,
    shadow: defaultThumbnailShadow(partial.shadow ?? false),
    shape: partial.shape,
    widthPct: partial.widthPct,
    heightPct: partial.heightPct,
    fillMode: partial.fillMode ?? 'solid',
    fillColor: partial.fillColor ?? '#7c3aed',
    gradientStart: partial.gradientStart ?? '#7c3aed',
    gradientEnd: partial.gradientEnd ?? '#ec4899',
    gradientAngle: partial.gradientAngle ?? 135,
    strokeEnabled: partial.strokeEnabled ?? false,
    strokeColor: partial.strokeColor ?? '#ffffff',
    strokeWidth: partial.strokeWidth ?? 6,
    cornerRadius: partial.cornerRadius ?? 12,
  };
}

export const THUMBNAIL_TEMPLATES: ThumbnailTemplateDef[] = [
  {
    id: 'youtube-gaming',
    name: 'YouTube Gaming',
    category: 'Gaming',
    accent: '#facc15',
    previewBg: 'linear-gradient(135deg, #1a0b2e 0%, #4c1d95 55%, #dc2626 100%)',
    build: (base) => ({
      background: {
        ...base.background,
        mode: base.background.imageSrc ? 'image' : 'gradient',
        gradientStart: '#140826',
        gradientEnd: '#6b21a8',
        gradientAngle: 135,
        adjustments: { ...defaultThumbnailAdjustments(), contrast: 122, saturation: 128, vignette: 35 },
      },
      layers: [
        shapeLayer({
          name: 'Accent Bar',
          shape: 'rounded',
          x: -24,
          y: 26,
          widthPct: 46,
          heightPct: 16,
          rotation: -3,
          fillMode: 'gradient',
          gradientStart: '#dc2626',
          gradientEnd: '#991b1b',
          cornerRadius: 10,
          shadow: true,
        }),
        textLayer({
          name: 'Main Title',
          text: 'INSANE\nCLUTCH!',
          x: -22,
          y: -12,
          rotation: -4,
          fontFamily: 'Impact',
          fontSize: 136,
          align: 'left',
          textTransform: 'uppercase',
          fillMode: 'gradient',
          gradientStart: '#fef08a',
          gradientEnd: '#f97316',
          gradientAngle: 90,
          strokeEnabled: true,
          strokeColor: '#000000',
          strokeWidth: 14,
          glowEnabled: true,
          glowColor: '#f59e0b',
          glowBlur: 18,
        }),
        textLayer({
          name: 'Tagline',
          text: 'RANKED HIGHLIGHTS',
          x: -24,
          y: 26,
          rotation: -3,
          fontFamily: 'Oswald',
          fontSize: 44,
          letterSpacing: 3,
          color: '#ffffff',
          shadow: false,
        }),
      ],
    }),
  },
  {
    id: 'cinematic',
    name: 'Cinematic',
    category: 'Film',
    accent: '#e2e8f0',
    previewBg: 'linear-gradient(160deg, #09090d 0%, #1e1b2e 60%, #0f172a 100%)',
    build: (base) => ({
      background: {
        ...base.background,
        mode: base.background.imageSrc ? 'image' : 'gradient',
        gradientStart: '#07070c',
        gradientEnd: '#1e1b2e',
        gradientAngle: 150,
        imageDim: base.background.imageSrc ? 0.25 : 0,
        adjustments: { ...defaultThumbnailAdjustments(), contrast: 118, saturation: 88, vignette: 55 },
      },
      layers: [
        shapeLayer({
          name: 'Letterbox Top',
          shape: 'rect',
          x: 0,
          y: -46,
          widthPct: 102,
          heightPct: 10,
          fillColor: '#000000',
        }),
        shapeLayer({
          name: 'Letterbox Bottom',
          shape: 'rect',
          x: 0,
          y: 46,
          widthPct: 102,
          heightPct: 10,
          fillColor: '#000000',
        }),
        textLayer({
          name: 'Film Title',
          text: 'THE LAST FRAME',
          x: 0,
          y: 2,
          fontFamily: 'Playfair Display',
          fontSize: 98,
          fontWeight: 700,
          letterSpacing: 12,
          color: '#f8fafc',
          shadow: true,
        }),
        textLayer({
          name: 'Subtitle',
          text: 'A SHORT FILM · 2026',
          x: 0,
          y: 20,
          fontFamily: 'DM Sans',
          fontSize: 28,
          fontWeight: 500,
          letterSpacing: 9,
          color: '#cbd5e1',
          shadow: false,
        }),
      ],
    }),
  },
  {
    id: 'documentary',
    name: 'Documentary',
    category: 'Story',
    accent: '#fbbf24',
    previewBg: 'linear-gradient(135deg, #111827 0%, #292524 65%, #78350f 100%)',
    build: (base) => ({
      background: {
        ...base.background,
        mode: base.background.imageSrc ? 'image' : 'gradient',
        gradientStart: '#0c0f14',
        gradientEnd: '#29221a',
        gradientAngle: 135,
        imageDim: base.background.imageSrc ? 0.3 : 0,
        adjustments: { ...defaultThumbnailAdjustments(), contrast: 115, temperature: 12, vignette: 48 },
      },
      layers: [
        shapeLayer({
          name: 'Vertical Rule',
          shape: 'rect',
          x: -40,
          y: 4,
          widthPct: 1.2,
          heightPct: 50,
          fillColor: '#f59e0b',
        }),
        textLayer({
          name: 'Chapter Tag',
          text: 'UNTOLD HISTORY',
          x: -16,
          y: -18,
          fontFamily: 'JetBrains Mono',
          fontSize: 26,
          fontWeight: 600,
          align: 'left',
          letterSpacing: 5,
          color: '#fbbf24',
          shadow: false,
        }),
        textLayer({
          name: 'Headline',
          text: 'How Empires\nVanish Overnight',
          x: -8,
          y: 6,
          fontFamily: 'Lora',
          fontSize: 80,
          fontWeight: 700,
          align: 'left',
          lineHeight: 1.12,
          color: '#fafaf9',
          shadow: true,
        }),
      ],
    }),
  },
  {
    id: 'educational',
    name: 'Educational',
    category: 'Learn',
    accent: '#38bdf8',
    previewBg: 'linear-gradient(135deg, #0c1b33 0%, #1e3a8a 60%, #0284c7 100%)',
    build: (base) => ({
      background: {
        ...base.background,
        mode: base.background.imageSrc ? 'image' : 'gradient',
        gradientStart: '#0a1426',
        gradientEnd: '#1e3a8a',
        gradientAngle: 130,
        imageDim: base.background.imageSrc ? 0.2 : 0,
      },
      layers: [
        shapeLayer({
          name: 'Badge Pill',
          shape: 'badge',
          x: -28,
          y: -28,
          widthPct: 24,
          heightPct: 10,
          fillColor: '#0ea5e9',
          cornerRadius: 40,
          shadow: true,
        }),
        textLayer({
          name: 'Badge Text',
          text: 'EXPLAINED',
          x: -28,
          y: -28,
          fontFamily: 'Montserrat',
          fontSize: 28,
          fontWeight: 700,
          letterSpacing: 2,
          color: '#ffffff',
          shadow: false,
        }),
        textLayer({
          name: 'Main Topic',
          text: '5 RULES OF\nGREAT DESIGN',
          x: -14,
          y: 5,
          fontFamily: 'Montserrat',
          fontSize: 92,
          fontWeight: 700,
          align: 'left',
          lineHeight: 1.05,
          color: '#f8fafc',
          strokeEnabled: true,
          strokeColor: '#0f172a',
          strokeWidth: 8,
        }),
      ],
    }),
  },
  {
    id: 'movie-commentary',
    name: 'Movie Commentary',
    category: 'Analysis',
    accent: '#f43f5e',
    previewBg: 'linear-gradient(135deg, #16090f 0%, #4c0519 60%, #1e1b4b 100%)',
    build: (base) => ({
      background: {
        ...base.background,
        mode: base.background.imageSrc ? 'image' : 'gradient',
        gradientStart: '#14080e',
        gradientEnd: '#4c0519',
        gradientAngle: 145,
        imageDim: base.background.imageSrc ? 0.28 : 0,
        adjustments: { ...defaultThumbnailAdjustments(), contrast: 120, vignette: 45 },
      },
      layers: [
        shapeLayer({
          name: 'Arrow Accent',
          shape: 'arrow',
          x: 24,
          y: -4,
          widthPct: 18,
          heightPct: 18,
          rotation: -14,
          fillColor: '#f43f5e',
          shadow: true,
        }),
        textLayer({
          name: 'Bold Hook',
          text: 'THEY MISSED\nTHIS DETAIL',
          x: -18,
          y: -2,
          fontFamily: 'Bebas Neue',
          fontSize: 122,
          fontWeight: 400,
          align: 'left',
          lineHeight: 0.96,
          letterSpacing: 2,
          color: '#ffffff',
          strokeEnabled: true,
          strokeColor: '#000000',
          strokeWidth: 10,
        }),
        textLayer({
          name: 'Highlight Word',
          text: 'HIDDEN ENDING',
          x: -24,
          y: 30,
          fontFamily: 'Inter',
          fontSize: 34,
          fontWeight: 700,
          color: '#fecdd3',
          backgroundEnabled: true,
          backgroundColor: '#e11d48',
          backgroundOpacity: 0.95,
          backgroundPaddingX: 0.5,
          backgroundPaddingY: 0.22,
          backgroundRadius: 8,
          shadow: false,
        }),
      ],
    }),
  },
  {
    id: 'minimal',
    name: 'Minimal',
    category: 'Clean',
    accent: '#c4b5fd',
    previewBg: 'linear-gradient(135deg, #111116 0%, #272732 100%)',
    build: (base) => ({
      background: {
        ...base.background,
        mode: base.background.imageSrc ? 'image' : 'solid',
        color: '#111117',
        imageDim: base.background.imageSrc ? 0.35 : 0,
      },
      layers: [
        shapeLayer({
          name: 'Thin Frame',
          shape: 'rounded',
          x: 0,
          y: 0,
          widthPct: 92,
          heightPct: 86,
          fillColor: 'rgba(255,255,255,0)',
          strokeEnabled: true,
          strokeColor: '#c4b5fd',
          strokeWidth: 3,
          cornerRadius: 4,
          opacity: 0.5,
        }),
        textLayer({
          name: 'Minimal Title',
          text: 'Less Is More.',
          x: 0,
          y: -2,
          fontFamily: 'Plus Jakarta Sans',
          fontSize: 96,
          fontWeight: 700,
          letterSpacing: -1,
          color: '#ffffff',
          shadow: false,
        }),
        textLayer({
          name: 'Minimal Sub',
          text: 'SIMPLICITY IN EVERY FRAME',
          x: 0,
          y: 16,
          fontFamily: 'Inter',
          fontSize: 24,
          fontWeight: 500,
          letterSpacing: 7,
          color: '#a78bfa',
          shadow: false,
        }),
      ],
    }),
  },
  {
    id: 'technology',
    name: 'Technology',
    category: 'Tech',
    accent: '#22d3ee',
    previewBg: 'linear-gradient(135deg, #06121d 0%, #0e7490 55%, #312e81 100%)',
    build: (base) => ({
      background: {
        ...base.background,
        mode: base.background.imageSrc ? 'image' : 'gradient',
        gradientStart: '#070b14',
        gradientEnd: '#1e1b4b',
        gradientAngle: 135,
        imageDim: base.background.imageSrc ? 0.22 : 0,
      },
      layers: [
        shapeLayer({
          name: 'Glow Orb',
          shape: 'circle',
          x: 32,
          y: -14,
          widthPct: 38,
          heightPct: 68,
          fillMode: 'gradient',
          gradientStart: '#06b6d4',
          gradientEnd: '#7c3aed',
          opacity: 0.35,
        }),
        textLayer({
          name: 'Spec Label',
          text: '2026 BENCHMARK',
          x: -24,
          y: -24,
          fontFamily: 'JetBrains Mono',
          fontSize: 28,
          fontWeight: 700,
          align: 'left',
          color: '#22d3ee',
          letterSpacing: 3,
          shadow: false,
        }),
        textLayer({
          name: 'Tech Headline',
          text: 'FASTER.\nSMARTER.',
          x: -18,
          y: 4,
          fontFamily: 'Syne',
          fontSize: 108,
          fontWeight: 700,
          align: 'left',
          lineHeight: 0.96,
          fillMode: 'gradient',
          gradientStart: '#ffffff',
          gradientEnd: '#67e8f9',
          gradientAngle: 120,
          glowEnabled: true,
          glowColor: '#06b6d4',
          glowBlur: 20,
        }),
      ],
    }),
  },
  {
    id: 'reaction',
    name: 'Reaction',
    category: 'Creator',
    accent: '#4ade80',
    previewBg: 'linear-gradient(135deg, #1e1b4b 0%, #6d28d9 50%, #ec4899 100%)',
    build: (base) => ({
      background: {
        ...base.background,
        mode: base.background.imageSrc ? 'image' : 'gradient',
        gradientStart: '#1e1b4b',
        gradientEnd: '#be185d',
        gradientAngle: 135,
        adjustments: { ...defaultThumbnailAdjustments(), saturation: 120, contrast: 112 },
      },
      layers: [
        shapeLayer({
          name: 'Highlight Ring',
          shape: 'circle',
          x: 22,
          y: 0,
          widthPct: 36,
          heightPct: 62,
          fillColor: 'rgba(0,0,0,0)',
          strokeEnabled: true,
          strokeColor: '#4ade80',
          strokeWidth: 10,
          shadow: true,
        }),
        textLayer({
          name: 'Reaction Text',
          text: 'NO WAY!!',
          x: -22,
          y: -14,
          rotation: -6,
          fontFamily: 'Impact',
          fontSize: 132,
          color: '#facc15',
          strokeEnabled: true,
          strokeColor: '#000000',
          strokeWidth: 14,
        }),
        textLayer({
          name: 'Sub Hook',
          text: 'FIRST TIME WATCHING',
          x: -22,
          y: 22,
          rotation: -3,
          fontFamily: 'Montserrat',
          fontSize: 34,
          fontWeight: 700,
          color: '#ffffff',
          backgroundEnabled: true,
          backgroundColor: '#7c3aed',
          backgroundOpacity: 0.96,
          backgroundPaddingX: 0.45,
          backgroundPaddingY: 0.2,
          backgroundRadius: 10,
        }),
      ],
    }),
  },
  {
    id: 'tutorial',
    name: 'Tutorial',
    category: 'How-To',
    accent: '#a78bfa',
    previewBg: 'linear-gradient(135deg, #131124 0%, #3b0764 60%, #5b21b6 100%)',
    build: (base) => ({
      background: {
        ...base.background,
        mode: base.background.imageSrc ? 'image' : 'gradient',
        gradientStart: '#120f24',
        gradientEnd: '#3b0764',
        gradientAngle: 135,
        imageDim: base.background.imageSrc ? 0.22 : 0,
      },
      layers: [
        shapeLayer({
          name: 'Step Pill',
          shape: 'rounded',
          x: -28,
          y: -26,
          widthPct: 26,
          heightPct: 11,
          fillColor: '#7c3aed',
          cornerRadius: 20,
          shadow: true,
        }),
        textLayer({
          name: 'Step Label',
          text: 'STEP-BY-STEP',
          x: -28,
          y: -26,
          fontFamily: 'Inter',
          fontSize: 28,
          fontWeight: 700,
          letterSpacing: 2,
          color: '#f5f3ff',
          shadow: false,
        }),
        textLayer({
          name: 'Guide Title',
          text: 'EASY GUIDE\nFOR BEGINNERS',
          x: -10,
          y: 6,
          fontFamily: 'Plus Jakarta Sans',
          fontSize: 88,
          fontWeight: 700,
          align: 'left',
          lineHeight: 1.06,
          color: '#ffffff',
          strokeEnabled: true,
          strokeColor: '#0e0b1a',
          strokeWidth: 8,
        }),
        textLayer({
          name: 'Time Chip',
          text: 'IN 5 MINUTES',
          x: -26,
          y: 32,
          fontFamily: 'JetBrains Mono',
          fontSize: 30,
          fontWeight: 700,
          color: '#ddd6fe',
          backgroundEnabled: true,
          backgroundColor: '#1f1938',
          backgroundOpacity: 0.92,
          backgroundPaddingX: 0.45,
          backgroundPaddingY: 0.2,
          backgroundRadius: 8,
          shadow: false,
        }),
      ],
    }),
  },
];
