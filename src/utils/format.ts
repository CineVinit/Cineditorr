import { AspectRatio, ExportResolution, PreviewResolution } from '../types/editor';

export function uid(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function formatTimecode(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const cs = Math.floor((safe - Math.floor(safe)) * 100);
  const hh = hrs > 0 ? `${String(hrs).padStart(2, '0')}:` : '';
  return `${hh}${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function formatRulerTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export const EXPORT_ASPECT_RATIOS: Record<Exclude<import('../types/editor').ExportAspectPreset, 'custom'>, number> = {
  '16:9': 16 / 9,
  '9:16': 9 / 16,
  '1:1': 1,
  '4:3': 4 / 3,
  '3:2': 3 / 2,
  '21:9': 21 / 9,
};

export function getExportAspectValue(
  preset: import('../types/editor').ExportAspectPreset,
  fallbackRatio = 16 / 9
): number {
  if (preset === 'custom') return fallbackRatio;
  return EXPORT_ASPECT_RATIOS[preset] ?? fallbackRatio;
}

export function detectMatchingExportAspect(
  width: number,
  height: number
): import('../types/editor').ExportAspectPreset {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return 'custom';
  }
  const r = width / height;
  const entries = Object.entries(EXPORT_ASPECT_RATIOS) as Array<
    [Exclude<import('../types/editor').ExportAspectPreset, 'custom'>, number]
  >;
  for (const [label, target] of entries) {
    if (Math.abs(r - target) <= 0.025) return label;
  }
  return 'custom';
}

export function getDimensionsForAspect(
  aspect: AspectRatio,
  heightOrShortSide: PreviewResolution | number
): { width: number; height: number } {
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  switch (aspect) {
    case '9:16':
      return { width: even(heightOrShortSide), height: even((heightOrShortSide * 16) / 9) };
    case '1:1':
      return { width: even(heightOrShortSide), height: even(heightOrShortSide) };
    case '4:3':
      return { width: even((heightOrShortSide * 4) / 3), height: even(heightOrShortSide) };
    case '16:9':
    default:
      return { width: even((heightOrShortSide * 16) / 9), height: even(heightOrShortSide) };
  }
}

export interface DimensionValidationResult {
  valid: boolean;
  error: string | null;
  warning: string | null;
}

export const MIN_EXPORT_DIM = 16;
export const MAX_EXPORT_WIDTH = 7680;
export const MAX_EXPORT_HEIGHT = 4320;
export const MAX_EXPORT_PIXELS = 7680 * 4320;

/**
 * Strictly validates requested export dimensions WITHOUT silently mutating them.
 */
export function validateExportDimensions(
  rawWidth: unknown,
  rawHeight: unknown,
  format: 'mp4' | 'webm' = 'webm',
  deviceMemoryGB: number | null = null
): DimensionValidationResult {
  const wStr = String(rawWidth ?? '').trim();
  const hStr = String(rawHeight ?? '').trim();

  if (wStr === '' || hStr === '') {
    return { valid: false, error: 'Enter both width and height in pixels.', warning: null };
  }

  const width = Number(wStr);
  const height = Number(hStr);

  if (!Number.isFinite(width) || !Number.isFinite(height)) {
    return { valid: false, error: 'Width and height must be valid numbers.', warning: null };
  }
  if (!Number.isInteger(width) || !Number.isInteger(height)) {
    return { valid: false, error: 'Width and height must be whole integers (no decimals).', warning: null };
  }
  if (width <= 0 || height <= 0) {
    return { valid: false, error: 'Width and height must be positive integers greater than zero.', warning: null };
  }
  if (width < MIN_EXPORT_DIM || height < MIN_EXPORT_DIM) {
    return {
      valid: false,
      error: `Minimum supported export size is ${MIN_EXPORT_DIM} × ${MIN_EXPORT_DIM} px.`,
      warning: null,
    };
  }
  if (width > MAX_EXPORT_WIDTH || height > MAX_EXPORT_HEIGHT) {
    return {
      valid: false,
      error: `Maximum supported export size is ${MAX_EXPORT_WIDTH} × ${MAX_EXPORT_HEIGHT} px.`,
      warning: null,
    };
  }
  if (width * height > MAX_EXPORT_PIXELS) {
    return {
      valid: false,
      error: 'Requested pixel count exceeds the safe 8K encoder limit.',
      warning: null,
    };
  }
  if (width % 2 !== 0 || height % 2 !== 0) {
    return {
      valid: false,
      error: `${format.toUpperCase()} video encoders require even width and height (YUV 4:2:0). Try ${
        width % 2 === 0 ? width : width + 1
      } × ${height % 2 === 0 ? height : height + 1} px.`,
      warning: null,
    };
  }

  const pixels = width * height;
  const isLowRam = deviceMemoryGB !== null && deviceMemoryGB <= 4;
  let warning: string | null = null;
  if (pixels > 2560 * 1440) {
    warning = isLowRam
      ? `4K+ export (${width}×${height}) uses high memory and will be very slow on ${deviceMemoryGB} GB RAM hardware.`
      : `High-resolution export (${width}×${height}) may take longer and require more memory.`;
  } else if (pixels > 1920 * 1080 && isLowRam) {
    warning = `Exporting above 1080p (${width}×${height}) may be slow on ${deviceMemoryGB} GB RAM hardware.`;
  } else if (format === 'mp4' && (width > 4096 || height > 2304)) {
    warning = 'Some H.264/MP4 decoders limit resolution to 4096×2304. WebM may be more reliable above 4K.';
  }

  return { valid: true, error: null, warning };
}

export function resolveExportDimensions(
  aspect: AspectRatio,
  resolution: ExportResolution,
  customWidth?: number,
  customHeight?: number
): { width: number; height: number } {
  if (resolution === 'custom') {
    const w = typeof customWidth === 'number' && Number.isFinite(customWidth) ? customWidth : 1280;
    const h = typeof customHeight === 'number' && Number.isFinite(customHeight) ? customHeight : 720;
    return { width: w, height: h };
  }
  return getDimensionsForAspect(aspect, resolution);
}

/**
 * Generates an exact FFmpeg -vf scaling filter string for desktop export parity.
 */
export function buildFfmpegScaleFilter(
  width: number,
  height: number,
  scalingMode: import('../types/editor').ExportScalingMode = 'fit'
): string {
  if (scalingMode === 'fill') {
    return `scale=${width}:${height}:flags=lanczos,setsar=1`;
  }
  if (scalingMode === 'crop') {
    return `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos,crop=${width}:${height},setsar=1`;
  }
  return `scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1`;
}

export interface ParsedSubtitle {
  startTime: number;
  duration: number;
  text: string;
}

function parseSrtTimestamp(raw: string): number {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':');
  if (parts.length !== 3) return 0;
  const h = parseFloat(parts[0]) || 0;
  const m = parseFloat(parts[1]) || 0;
  const s = parseFloat(parts[2]) || 0;
  return h * 3600 + m * 60 + s;
}

export function parseSrtSubtitles(content: string): ParsedSubtitle[] {
  const blocks = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim().split(/\n{2,}/);
  const results: ParsedSubtitle[] = [];

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) continue;
    const timingLineIdx = lines.findIndex((line) => line.includes('-->'));
    if (timingLineIdx === -1) continue;
    const [startRaw, endRaw] = lines[timingLineIdx].split('-->');
    const startTime = parseSrtTimestamp(startRaw);
    const endTime = parseSrtTimestamp(endRaw);
    const duration = Math.max(0.4, endTime - startTime);
    const text = lines.slice(timingLineIdx + 1).join('\n').replace(/<[^>]+>/g, '');
    if (text.trim()) {
      results.push({ startTime, duration, text });
    }
  }

  return results;
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0');
  const num = parseInt(full, 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}
