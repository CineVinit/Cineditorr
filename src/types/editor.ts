export type MediaKind = 'video' | 'image' | 'audio' | 'color';
export type TrackKind = 'video' | 'overlay' | 'text' | 'audio';
export type AspectRatio = '16:9' | '9:16' | '1:1' | '4:3';
export type PreviewToolMode = 'select' | 'hand' | 'text' | 'crop' | 'transform';
export type PreviewResolution = 144 | 240 | 360 | 480 | 720;
export type PerformanceMode = 'auto' | 'ultra_low' | 'low' | 'balanced';
export type ExportResolution = 144 | 240 | 360 | 480 | 720 | 1080 | 1440 | 2160 | 'custom';
export type ExportScalingMode = 'fit' | 'fill' | 'crop';
export type ExportAspectPreset = '16:9' | '9:16' | '1:1' | '4:3' | '3:2' | '21:9' | 'custom';
export type ProxyPlaybackMode = 'auto' | 'proxy' | 'original';
export type ProxyStatus =
  | 'not_generated'
  | 'queued'
  | 'generating'
  | 'ready'
  | 'missing'
  | 'failed';
export type ProxyCodec = 'vp8' | 'vp9' | 'h264';
export type EasingType =
  | 'hold'
  | 'linear'
  | 'easeIn'
  | 'easeOut'
  | 'easeInOut'
  | 'smooth'
  | 'bounce'
  | 'elastic'
  | 'back'
  | 'spring'
  | 'bezier';

export type CropAspectPreset =
  | 'original'
  | 'free'
  | '16:9'
  | '9:16'
  | '1:1'
  | '4:3'
  | '3:4';

export type KeyframeProperty =
  // Transform
  | 'positionX'
  | 'positionY'
  | 'scaleX'
  | 'scaleY'
  | 'rotation'
  | 'anchorX'
  | 'anchorY'
  | 'opacity'
  // Crop
  | 'cropX'
  | 'cropY'
  | 'cropWidth'
  | 'cropHeight'
  // Video & Color Effects
  | 'brightness'
  | 'contrast'
  | 'saturation'
  | 'exposure'
  | 'temperature'
  | 'tint'
  | 'grayscale'
  | 'blur'
  | 'sharpen'
  | 'vignette'
  | 'chromaKeyTolerance'
  | 'chromaKeySoftness'
  // Audio
  | 'volume'
  | 'pan'
  // Text
  | 'fontSize'
  | 'letterSpacing'
  | 'wordSpacing'
  | 'lineHeight'
  | 'paragraphSpacing'
  | 'strokeWidth'
  | 'shadowOpacity'
  | 'glowOpacity'
  | 'textBlur'
  | 'colorMix'
  | 'maskProgress'
  | 'backgroundOpacity'
  // Corners & Border
  | 'cornerRadius'
  | 'cornerRadiusTL'
  | 'cornerRadiusTR'
  | 'cornerRadiusBR'
  | 'cornerRadiusBL'
  | 'borderWidth'
  | 'borderOpacity'
  | 'borderColorMix';

export type BorderStyle = 'solid' | 'dashed' | 'dotted';
export type BorderPosition = 'inside' | 'center' | 'outside';

export interface ClipBorder {
  enabled: boolean;
  color: string;
  colorAnimTarget?: string;
  colorMix?: number; // 0 to 100
  width: number; // px relative to 720p base height (0..40)
  opacity: number; // 0 to 1
  style: BorderStyle;
  position: BorderPosition;
}

export type TransitionType =
  | 'none'
  | 'crossDissolve'
  | 'fadeBlack'
  | 'fadeWhite'
  | 'flash'
  | 'wipeLeft'
  | 'wipeRight'
  | 'wipeUp'
  | 'wipeDown'
  | 'slideLeft'
  | 'slideRight'
  | 'slideUp'
  | 'slideDown'
  | 'pushLeft'
  | 'pushRight'
  | 'zoomIn'
  | 'zoomOut'
  | 'crossZoom'
  | 'zoomBlur'
  | 'whipPan'
  | 'motionBlur'
  | 'cameraPush'
  | 'spin'
  | 'blur'
  | 'iris'
  | 'glitch'
  | 'rgbSplit'
  | 'pixelate'
  | 'filmBurn'
  | 'lightLeak';

export type ClipAnimInType =
  | 'none'
  | 'fadeIn'
  | 'slideUp'
  | 'slideDown'
  | 'slideLeft'
  | 'slideRight'
  | 'zoomIn'
  | 'zoomOut'
  | 'pop'
  | 'bounce'
  | 'elasticIn'
  | 'springIn'
  | 'swing'
  | 'flipX'
  | 'flipY'
  | 'spinIn'
  | 'rotateIn'
  | 'blurIn'
  | 'shakeIn'
  | 'wipeIn';

export type ClipAnimOutType =
  | 'none'
  | 'fadeOut'
  | 'slideUp'
  | 'slideDown'
  | 'slideLeft'
  | 'slideRight'
  | 'zoomIn'
  | 'zoomOut'
  | 'popOut'
  | 'bounceOut'
  | 'elasticOut'
  | 'springOut'
  | 'shrink'
  | 'drop'
  | 'flipOut'
  | 'spinOut'
  | 'rotateOut'
  | 'blurOut'
  | 'wipeOut'
  | 'dissolveOut';

export type ClipAnimComboType =
  | 'none'
  | 'pendulum'
  | 'pulse'
  | 'breathe'
  | 'float'
  | 'wobble'
  | 'kenBurns'
  | 'zoomFade'
  | 'popBounce'
  | 'slideFade'
  | 'spinZoom'
  | 'shakeZoom'
  | 'orbit'
  | 'cinematicReveal'
  | 'elasticBounce'
  | 'smoothMotion'
  | 'bounceLoop'
  | 'shake'
  | 'sway'
  | 'wave';

export interface ClipAnimationSpec<T extends string = string> {
  type: T;
  duration: number; // seconds
  easing?: EasingType;
  delay?: number; // seconds before animation starts
  speed?: number; // multiplier 0.25..3 (default 1)
  intensity?: number; // multiplier 0.1..2 (default 1)
}

export type ClipBlendMode =
  | 'source-over'
  | 'screen'
  | 'multiply'
  | 'overlay'
  | 'lighten'
  | 'darken'
  | 'difference'
  | 'soft-light'
  | 'hard-light'
  | 'color-dodge';

export type ClipMaskType =
  | 'none'
  | 'rect'
  | 'rounded'
  | 'circle'
  | 'diamond'
  | 'heart'
  | 'star'
  | 'filmstrip'
  | 'linearSplit';

export type SpeedCurvePreset =
  | 'normal'
  | 'montage'
  | 'hero'
  | 'bullet'
  | 'jumpCut'
  | 'flashIn'
  | 'flashOut';

export type TextBackgroundMode = 'box' | 'banner' | 'pill' | 'poster';

export type TextAnimation =
  | 'none'
  | 'fade'
  | 'fadeInOut'
  | 'slideUp'
  | 'slideDown'
  | 'slideLeft'
  | 'slideRight'
  | 'zoomIn'
  | 'zoomOut'
  | 'pop'
  | 'typewriter'
  | 'wordReveal'
  | 'charReveal'
  | 'trackingExpand'
  | 'maskReveal';

export type KineticUnitMode = 'block' | 'word' | 'char';
export type KineticOrder = 'forward' | 'reverse' | 'center' | 'random';
export type KineticEffect = 'fade' | 'slideUp' | 'slideDown' | 'pop' | 'zoom' | 'tracking';
export type TextMaskDirection = 'left' | 'right' | 'top' | 'bottom' | 'center';
export type FontCategory = 'all' | 'sans-serif' | 'serif' | 'display' | 'monospace' | 'script' | 'system' | 'custom';

export interface WordTiming {
  word: string;
  start: number; // seconds relative to clip start
  end: number;   // seconds relative to clip start
  color?: string;
}

export interface GuideSettings {
  showSafeArea: boolean;
  showCenterGuides: boolean;
  showGrid: boolean;
  snapToCenter: boolean;
  snapToGuides: boolean;
}

export interface Keyframe {
  id: string;
  time: number; // local seconds from clip start
  value: number;
  easing: EasingType;
  bezier?: [number, number, number, number]; // [x1, y1, x2, y2] for cubic-bezier segment entering this keyframe
  enabled?: boolean; // default true
}

export interface ClipTransform {
  positionX: number; // normalized offset from center (-100 to 100 % of canvas width)
  positionY: number; // normalized offset from center (-100 to 100 % of canvas height)
  scaleX: number; // multiplier (0.1 to 5)
  scaleY: number; // multiplier (0.1 to 5)
  lockScale: boolean;
  rotation: number; // degrees (-360 to 360)
  anchorX: number; // 0 to 100% (50 = center)
  anchorY: number; // 0 to 100% (50 = center)
  opacity: number; // 0 to 1
  flipH: boolean;
  flipV: boolean;
  cropX: number; // normalized left edge 0 to 95 (%)
  cropY: number; // normalized top edge 0 to 95 (%)
  cropWidth: number; // normalized width 5 to 100 (%)
  cropHeight: number; // normalized height 5 to 100 (%)
  cropAspect: CropAspectPreset;
  // Kept for backward compatibility with older .cineproj JSON files
  cropTop: number; // 0 to 45 (%)
  cropBottom: number; // 0 to 45 (%)
  cropLeft: number; // 0 to 45 (%)
  cropRight: number; // 0 to 45 (%)
  // Corner rounding & curved border
  cornerRadius?: number; // 0 to 50 (%)
  cornerRadiusTL?: number; // 0 to 50 (%)
  cornerRadiusTR?: number; // 0 to 50 (%)
  cornerRadiusBR?: number; // 0 to 50 (%)
  cornerRadiusBL?: number; // 0 to 50 (%)
  cornersLinked?: boolean; // default true
  cornerBypass?: boolean; // Before/After preview compare toggle
  border?: ClipBorder;
}

export interface ClipEffects {
  brightness: number; // 0 to 200 (100 default)
  contrast: number; // 0 to 200 (100 default)
  saturation: number; // 0 to 200 (100 default)
  exposure: number; // -100 to 100 (0 default)
  temperature: number; // -100 (cool) to 100 (warm)
  tint: number; // -100 (green) to 100 (magenta)
  grayscale: number; // 0 to 100 (0 default)
  blur: number; // 0 to 20 px (0 default)
  sharpen: number; // 0 to 100 (0 default)
  vignette: number; // 0 to 100 (0 default)
  chromaKeyEnabled: boolean;
  chromaKeyColor: string; // hex e.g. '#00b140'
  chromaKeyTolerance: number; // 0 to 100
  chromaKeySoftness: number; // 0 to 50
}

export interface ClipTransition {
  type: TransitionType;
  duration: number; // seconds
}

export interface TextStyle {
  text: string;
  fontFamily: string;
  fontSize: number; // px relative to 720p base height
  fontWeight: 400 | 500 | 600 | 700;
  fontStyle?: 'normal' | 'italic';
  color: string;
  colorAnimTarget?: string;
  colorMix?: number; // 0 to 100 (% blend toward colorAnimTarget)
  fillMode?: 'solid' | 'gradient';
  gradientStart?: string;
  gradientEnd?: string;
  gradientAngle?: number; // degrees
  blendMode?:
    | 'source-over'
    | 'screen'
    | 'multiply'
    | 'overlay'
    | 'lighten'
    | 'darken'
    | 'difference';
  align: 'left' | 'center' | 'right';
  verticalAlign?: 'top' | 'middle' | 'bottom';
  letterSpacing: number; // px relative to 720p
  wordSpacing?: number; // px relative to 720p
  kerning?: boolean;
  lineHeight: number; // multiplier e.g. 1.24
  paragraphSpacing?: number; // px relative to 720p
  textTransform?: 'none' | 'uppercase' | 'lowercase' | 'capitalize';
  strokeColor: string;
  strokeWidth: number;
  shadow: boolean;
  shadowColor?: string;
  shadowBlur?: number;
  shadowOffsetX?: number;
  shadowOffsetY?: number;
  shadowOpacity: number; // 0 to 1
  glowEnabled?: boolean;
  glowColor?: string;
  glowBlur?: number;
  glowOpacity?: number; // 0 to 1
  textBlur?: number; // px
  backgroundEnabled: boolean;
  backgroundColor: string;
  backgroundOpacity: number; // 0 to 1
  backgroundPaddingX?: number; // multiplier of fontSize
  backgroundPaddingY?: number; // multiplier of fontSize
  backgroundRadius?: number; // px relative to 720p
  backgroundBlur?: number; // px (skipped in ultra_low playback)
  backgroundMode?: TextBackgroundMode;
  backgroundFillMode?: 'solid' | 'gradient';
  backgroundGradientStart?: string;
  backgroundGradientEnd?: string;
  backgroundGradientAngle?: number;
  backgroundAccentColor?: string;
  backgroundShadow?: boolean;
  backgroundMinWidthPct?: number; // 0..100 for poster/banner cards
  backgroundBorderColor?: string;
  backgroundBorderWidth?: number;
  marginX?: number; // safe horizontal inset %
  marginY?: number; // safe vertical inset %
  maskProgress?: number; // 0 to 100%
  maskDirection?: TextMaskDirection;
  animation: TextAnimation;
  animationDuration?: number; // seconds
  animationDelay?: number; // seconds
  animationEasing?: EasingType;
  animationDirection?: 'in' | 'out' | 'both';
  kineticMode?: KineticUnitMode;
  kineticOrder?: KineticOrder;
  kineticStagger?: number; // seconds per unit
  kineticEffect?: KineticEffect;
  isSubtitle?: boolean;
  wordTimings?: WordTiming[];
  activeWordColor?: string;
  role?: 'title' | 'subtitle' | 'heading' | 'lower-third' | 'watermark' | 'body';
}

export interface MediaFolder {
  id: string;
  name: string;
}

export interface ProxyMetadata {
  status: ProxyStatus;
  resolutionHeight?: number;
  width?: number;
  height?: number;
  codec?: string;
  fileSize?: number;
  progress?: number; // 0..1
  error?: string;
  cacheKey?: string;
  sourceFingerprint?: string;
  storageLocation?: string;
  generatedAt?: string;
  objectUrl?: string; // runtime-only, stripped on JSON export
}

export interface MediaAsset {
  id: string;
  name: string;
  kind: MediaKind;
  fileSize: number;
  mimeType: string;
  duration: number; // seconds (default 5 for images/color)
  width: number;
  height: number;
  hasAudio: boolean;
  thumbnailUrl?: string;
  waveform?: number[]; // normalized 0..1 peak samples
  folderId: string | null;
  color?: string; // used for color matte assets
  missing?: boolean; // true when loaded from JSON before user relinks the local file
  objectUrl?: string; // runtime-only, stripped when saving JSON
  sourcePath?: string; // local desktop filesystem path (retained across .cineproj saves)
  fileNameHint?: string; // original file name for relinking
  capturedFrom?: {
    mediaId?: string;
    mediaName: string;
    timestamp: number;
    originalWidth: number;
    originalHeight: number;
  };
  proxy?: ProxyMetadata;
}

export interface TimelineClip {
  id: string;
  trackId: string;
  mediaId: string | null; // null for text clips
  kind: MediaKind | 'text';
  name: string;
  startTime: number; // position on timeline (seconds)
  duration: number; // visible length on timeline (seconds)
  sourceStart: number; // in-point within source media (seconds)
  sourceDuration: number; // original media duration (seconds)
  speed: number; // 0.25 to 4
  reversed: boolean;
  freezeFrame: boolean;
  volume: number; // 0 to 2 (1 = 100%)
  pan: number; // -1 (left) to 1 (right), 0 center
  muted: boolean;
  fadeIn: number; // audio fade in seconds
  fadeOut: number; // audio fade out seconds
  transform: ClipTransform;
  effects: ClipEffects;
  transitionIn: ClipTransition;
  transitionOut: ClipTransition;
  animIn?: ClipAnimationSpec<ClipAnimInType>;
  animOut?: ClipAnimationSpec<ClipAnimOutType>;
  animCombo?: ClipAnimationSpec<ClipAnimComboType>;
  maskType?: ClipMaskType;
  blendMode?: ClipBlendMode;
  speedCurve?: SpeedCurvePreset;
  keyframes: Partial<Record<KeyframeProperty, Keyframe[]>>;
  disabledAnimationProps?: KeyframeProperty[]; // disables playback without deleting keyframes
  armedAnimationProps?: KeyframeProperty[]; // auto-keyframe enabled per property
  textStyle?: TextStyle;
  color?: string;
  colorGradient?: { start: string; end: string; angle: number };
}

export interface TimelineTrack {
  id: string;
  name: string;
  kind: TrackKind;
  visible: boolean;
  locked: boolean;
  muted: boolean;
  solo: boolean;
}

export interface TimelineMarker {
  id: string;
  time: number;
  label: string;
  color: string;
}

export interface ProxySettings {
  autoGenerate: boolean;
  promptOnHighRes: boolean;
  resolution: number; // 144, 240, 360, 480, 720 or custom height
  codec: ProxyCodec;
  storageLocation: string;
  maxCacheMB: number;
  maxConcurrentJobs: number;
  pauseDuringPlayback: boolean;
  pauseDuringExport: boolean;
  autoCleanup: boolean;
  playbackMode: ProxyPlaybackMode;
  useOriginalOnExport: boolean;
}

export interface CustomResolutionPreset {
  id: string;
  name: string;
  width: number;
  height: number;
  aspect: ExportAspectPreset;
  scalingMode: ExportScalingMode;
}

export type ExportVideoCodec = 'h264' | 'h265';
export type ExportEncoderPreference = 'auto' | 'hardware' | 'software';
export type ExportAudioSampleRate = 44100 | 48000;
export type ExportAudioBitrateKbps = 96 | 128 | 192 | 256 | 320;
export type ExportQualityPreset = 'very_small' | 'low' | 'medium' | 'high' | 'best' | 'custom';

export interface PersistedExportConfig {
  resolution: ExportResolution;
  customWidth: number;
  customHeight: number;
  customAspect: ExportAspectPreset;
  lockAspect: boolean;
  scalingMode: ExportScalingMode;
  fps: 24 | 25 | 30;
  bitrateMbps: number;
  format: 'mp4' | 'webm';
  exportMode: 'final' | 'proxy';
  videoCodec?: ExportVideoCodec;
  encoderPreference?: ExportEncoderPreference;
  audioSampleRate?: ExportAudioSampleRate;
  audioBitrateKbps?: ExportAudioBitrateKbps;
  qualityPreset?: ExportQualityPreset;
  lowEndMode?: boolean;
  outputDir?: string;
}

export type MemoryMode = 'auto' | 'manual' | 'low_memory';

export interface MemoryPreferences {
  mode: MemoryMode;
  reservedMB: number;
}

export interface EditorSettings {
  previewResolution: PreviewResolution;
  aspectRatio: AspectRatio;
  fps: 24 | 25 | 30;
  backgroundColor: string;
  autosaveSeconds: number;
  snapEnabled: boolean;
  maxThumbCache: number;
  waveformSamples: number;
  performanceMode?: PerformanceMode;
  hwAccelMode?: 'auto' | 'hardware' | 'software';
  previewQuality?: 'performance' | 'balanced' | 'quality';
  renderCacheEnabled?: boolean;
  renderCacheMaxMB?: number;
  memory?: MemoryPreferences;
  exportConfig?: PersistedExportConfig;
  customResolutionPresets?: CustomResolutionPreset[];
  guides?: GuideSettings;
  proxy: ProxySettings;
}

export interface ProjectData {
  formatVersion: string;
  id: string;
  name: string;
  updatedAt: string;
  folders: MediaFolder[];
  media: MediaAsset[];
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  markers: TimelineMarker[];
  settings: EditorSettings;
}

export interface ExportSettings {
  resolution: ExportResolution;
  customWidth?: number;
  customHeight?: number;
  customAspect?: ExportAspectPreset;
  lockAspect?: boolean;
  scalingMode?: ExportScalingMode;
  fps: 24 | 25 | 30;
  bitrateMbps: number;
  format: 'mp4' | 'webm';
  exportMode: 'final' | 'proxy';
  videoCodec?: ExportVideoCodec;
  encoderPreference?: ExportEncoderPreference;
  audioSampleRate?: ExportAudioSampleRate;
  audioBitrateKbps?: ExportAudioBitrateKbps;
  qualityPreset?: ExportQualityPreset;
  lowEndMode?: boolean;
  outputDir?: string;
  outputFilename?: string;
}

export function defaultTransform(): ClipTransform {
  return {
    positionX: 0,
    positionY: 0,
    scaleX: 1,
    scaleY: 1,
    lockScale: true,
    rotation: 0,
    anchorX: 50,
    anchorY: 50,
    opacity: 1,
    flipH: false,
    flipV: false,
    cropX: 0,
    cropY: 0,
    cropWidth: 100,
    cropHeight: 100,
    cropAspect: 'original',
    cropTop: 0,
    cropBottom: 0,
    cropLeft: 0,
    cropRight: 0,
    cornerRadius: 0,
    cornerRadiusTL: 0,
    cornerRadiusTR: 0,
    cornerRadiusBR: 0,
    cornerRadiusBL: 0,
    cornersLinked: true,
    cornerBypass: false,
    border: defaultBorder(),
  };
}

export function defaultBorder(): ClipBorder {
  return {
    enabled: false,
    color: '#a855f7',
    colorAnimTarget: '#ec4899',
    colorMix: 0,
    width: 4,
    opacity: 1,
    style: 'solid',
    position: 'inside',
  };
}

export function defaultEffects(): ClipEffects {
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
    chromaKeyEnabled: false,
    chromaKeyColor: '#00b140',
    chromaKeyTolerance: 38,
    chromaKeySoftness: 12,
  };
}

export function defaultTextStyle(text = 'Add your title'): TextStyle {
  return {
    text,
    fontFamily: 'Plus Jakarta Sans',
    fontSize: 56,
    fontWeight: 700,
    fontStyle: 'normal',
    color: '#ffffff',
    colorAnimTarget: '#a855f7',
    colorMix: 0,
    fillMode: 'solid',
    gradientStart: '#ffffff',
    gradientEnd: '#a855f7',
    gradientAngle: 90,
    blendMode: 'source-over',
    align: 'center',
    verticalAlign: 'middle',
    letterSpacing: 0,
    wordSpacing: 0,
    kerning: true,
    lineHeight: 1.24,
    paragraphSpacing: 8,
    textTransform: 'none',
    strokeColor: '#000000',
    strokeWidth: 0,
    shadow: true,
    shadowColor: '#000000',
    shadowBlur: 10,
    shadowOffsetX: 0,
    shadowOffsetY: 3,
    shadowOpacity: 0.65,
    glowEnabled: false,
    glowColor: '#a855f7',
    glowBlur: 18,
    glowOpacity: 0.75,
    textBlur: 0,
    backgroundEnabled: false,
    backgroundColor: '#000000',
    backgroundOpacity: 0.65,
    backgroundPaddingX: 0.45,
    backgroundPaddingY: 0.25,
    backgroundRadius: 10,
    backgroundBlur: 0,
    marginX: 5,
    marginY: 5,
    maskProgress: 100,
    maskDirection: 'left',
    animation: 'fade',
    animationDuration: 0.5,
    animationDelay: 0,
    animationEasing: 'easeOut',
    animationDirection: 'both',
    kineticMode: 'block',
    kineticOrder: 'forward',
    kineticStagger: 0.04,
    kineticEffect: 'fade',
    activeWordColor: '#facc15',
  };
}

export function defaultGuides(): GuideSettings {
  return {
    showSafeArea: false,
    showCenterGuides: false,
    showGrid: false,
    snapToCenter: true,
    snapToGuides: true,
  };
}

export function createDefaultProject(): ProjectData {
  const deviceMem =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null
      : null;
  const isUltraLow = deviceMem !== null && deviceMem <= 2;
  const isBalanced = deviceMem !== null && deviceMem > 4;
  const defaultPreviewRes: PreviewResolution = isUltraLow ? 240 : isBalanced ? 480 : 360;
  const defaultThumbCache = isUltraLow ? 24 : isBalanced ? 90 : 48;

  return {
    formatVersion: '0.1',
    id: crypto.randomUUID(),
    name: 'Untitled Project',
    updatedAt: new Date().toISOString(),
    folders: [],
    media: [],
    tracks: [
      { id: 'track-text-1', name: 'Text 1', kind: 'text', visible: true, locked: false, muted: false, solo: false },
      { id: 'track-overlay-1', name: 'Overlay 1', kind: 'overlay', visible: true, locked: false, muted: false, solo: false },
      { id: 'track-video-1', name: 'Video 1', kind: 'video', visible: true, locked: false, muted: false, solo: false },
      { id: 'track-audio-1', name: 'Audio 1', kind: 'audio', visible: true, locked: false, muted: false, solo: false },
    ],
    clips: [],
    markers: [],
    settings: {
      previewResolution: defaultPreviewRes,
      aspectRatio: '16:9',
      fps: 30,
      backgroundColor: '#000000',
      autosaveSeconds: 15,
      snapEnabled: true,
      maxThumbCache: defaultThumbCache,
      waveformSamples: isUltraLow ? 100 : 160,
      performanceMode: 'auto',
      proxy: {
        autoGenerate: false,
        promptOnHighRes: true,
        resolution: defaultPreviewRes,
        codec: 'vp8',
        storageLocation: 'IndexedDB://cineeditor-proxy-cache',
        maxCacheMB: isUltraLow ? 256 : 512,
        maxConcurrentJobs: 1,
        pauseDuringPlayback: true,
        pauseDuringExport: true,
        autoCleanup: true,
        playbackMode: 'auto',
        useOriginalOnExport: true,
      },
    },
  };
}
