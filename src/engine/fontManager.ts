import { FontCategory, ProjectData } from '../types/editor';

export interface FontEntry {
  family: string;
  category: Exclude<FontCategory, 'all'>;
  weights: number[];
  hasItalic: boolean;
  source: 'bundled' | 'system' | 'custom';
}

const FAVORITES_KEY = 'cineeditor_favorite_fonts_v1';

export const BUNDLED_FONT_CATALOG: FontEntry[] = [
  // Sans-serif
  { family: 'Plus Jakarta Sans', category: 'sans-serif', weights: [400, 500, 600, 700], hasItalic: true, source: 'bundled' },
  { family: 'Inter', category: 'sans-serif', weights: [400, 500, 600, 700], hasItalic: true, source: 'bundled' },
  { family: 'Montserrat', category: 'sans-serif', weights: [400, 500, 600, 700], hasItalic: true, source: 'bundled' },
  { family: 'DM Sans', category: 'sans-serif', weights: [400, 500, 700], hasItalic: true, source: 'bundled' },
  // Serif
  { family: 'Playfair Display', category: 'serif', weights: [400, 600, 700], hasItalic: true, source: 'bundled' },
  { family: 'Merriweather', category: 'serif', weights: [400, 700], hasItalic: true, source: 'bundled' },
  { family: 'Lora', category: 'serif', weights: [400, 600, 700], hasItalic: true, source: 'bundled' },
  // Display
  { family: 'Bebas Neue', category: 'display', weights: [400], hasItalic: false, source: 'bundled' },
  { family: 'Oswald', category: 'display', weights: [400, 500, 600, 700], hasItalic: false, source: 'bundled' },
  { family: 'Syne', category: 'display', weights: [500, 600, 700], hasItalic: false, source: 'bundled' },
  // Monospace
  { family: 'JetBrains Mono', category: 'monospace', weights: [400, 500, 600, 700], hasItalic: false, source: 'bundled' },
  { family: 'Space Mono', category: 'monospace', weights: [400, 700], hasItalic: true, source: 'bundled' },
  // Script
  { family: 'Caveat', category: 'script', weights: [500, 700], hasItalic: false, source: 'bundled' },
  { family: 'Dancing Script', category: 'script', weights: [500, 700], hasItalic: false, source: 'bundled' },
  // Universal OS system fonts (no redistribution)
  { family: 'Arial', category: 'system', weights: [400, 700], hasItalic: true, source: 'system' },
  { family: 'Georgia', category: 'system', weights: [400, 700], hasItalic: true, source: 'system' },
  { family: 'Times New Roman', category: 'system', weights: [400, 700], hasItalic: true, source: 'system' },
  { family: 'Verdana', category: 'system', weights: [400, 700], hasItalic: true, source: 'system' },
  { family: 'Trebuchet MS', category: 'system', weights: [400, 700], hasItalic: true, source: 'system' },
  { family: 'Courier New', category: 'system', weights: [400, 700], hasItalic: true, source: 'system' },
  { family: 'Impact', category: 'system', weights: [400, 700], hasItalic: false, source: 'system' },
];

const EXTRA_SYSTEM_CANDIDATES = [
  'Calibri',
  'Cambria',
  'Candara',
  'Consolas',
  'Franklin Gothic Medium',
  'Garamond',
  'Gill Sans',
  'Helvetica',
  'Helvetica Neue',
  'Lucida Console',
  'Palatino Linotype',
  'Segoe UI',
  'Tahoma',
  'SF Pro Display',
  'Roboto',
  'Ubuntu',
];

const customLoadedFonts = new Map<string, FontEntry>();
let discoveredSystemFonts: FontEntry[] = [];
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((fn) => fn());
}

export function subscribeFontLibrary(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function loadFavoriteFonts(): string[] {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    if (!raw) return ['Plus Jakarta Sans', 'Playfair Display', 'Bebas Neue'];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((f): f is string => typeof f === 'string') : [];
  } catch {
    return ['Plus Jakarta Sans', 'Playfair Display', 'Bebas Neue'];
  }
}

export function toggleFavoriteFont(family: string): string[] {
  const current = loadFavoriteFonts();
  const next = current.includes(family)
    ? current.filter((f) => f !== family)
    : [...current, family];
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  notify();
  return next;
}

export function getAllFonts(): FontEntry[] {
  const seen = new Set<string>();
  const list: FontEntry[] = [];
  const push = (entry: FontEntry) => {
    const key = entry.family.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    list.push(entry);
  };
  customLoadedFonts.forEach(push);
  BUNDLED_FONT_CATALOG.forEach(push);
  discoveredSystemFonts.forEach(push);
  return list;
}

export function getFontEntry(family: string): FontEntry | undefined {
  const key = family.toLowerCase();
  return getAllFonts().find((f) => f.family.toLowerCase() === key);
}

export function getFontFallback(category?: FontCategory): string {
  switch (category) {
    case 'serif':
      return 'Georgia, serif';
    case 'monospace':
      return '"JetBrains Mono", monospace';
    case 'script':
      return 'cursive';
    case 'display':
      return '"Plus Jakarta Sans", sans-serif';
    default:
      return '"Plus Jakarta Sans", Arial, sans-serif';
  }
}

let probeCanvas: HTMLCanvasElement | null = null;
let probeCtx: CanvasRenderingContext2D | null = null;

function measureWidth(family: string, sample: string): number {
  if (typeof document === 'undefined') return 0;
  if (!probeCanvas) {
    probeCanvas = document.createElement('canvas');
    probeCtx = probeCanvas.getContext('2d');
  }
  if (!probeCtx) return 0;
  probeCtx.font = `400 32px ${family}`;
  return probeCtx.measureText(sample).width;
}

/**
 * Checks whether a font family is loaded or installed on the user's system.
 */
export function isFontAvailable(family: string): boolean {
  if (!family) return false;
  const lower = family.toLowerCase();
  if (customLoadedFonts.has(lower)) return true;
  if (BUNDLED_FONT_CATALOG.some((f) => f.family.toLowerCase() === lower)) return true;
  if (discoveredSystemFonts.some((f) => f.family.toLowerCase() === lower)) return true;

  if (typeof document === 'undefined') return true;
  if (document.fonts) {
    for (const ff of document.fonts) {
      if (ff.family.replace(/^["']|["']$/g, '').toLowerCase() === lower && ff.status === 'loaded') {
        return true;
      }
    }
  }
  const sample = 'mmmmmmmmmmlli1234567890';
  const baseMono = measureWidth('monospace', sample);
  const baseSans = measureWidth('sans-serif', sample);
  const testMono = measureWidth(`"${family}", monospace`, sample);
  const testSans = measureWidth(`"${family}", sans-serif`, sample);
  return Math.abs(testMono - baseMono) > 0.5 || Math.abs(testSans - baseSans) > 0.5;
}

/**
 * Scans installed local system fonts using the Local Font Access API when available,
 * falling back to safe canvas probing of common OS font families.
 */
export async function scanSystemFonts(): Promise<{ added: number; total: number; method: string }> {
  const existingKeys = new Set(getAllFonts().map((f) => f.family.toLowerCase()));
  const found: FontEntry[] = [];
  let method = 'probe';

  const win = window as unknown as {
    queryLocalFonts?: () => Promise<Array<{ family: string }>>;
  };

  if (typeof win.queryLocalFonts === 'function') {
    try {
      const localFonts = await win.queryLocalFonts();
      const families = new Set<string>();
      for (const item of localFonts) {
        if (item.family && !existingKeys.has(item.family.toLowerCase())) {
          families.add(item.family);
        }
      }
      Array.from(families)
        .sort((a, b) => a.localeCompare(b))
        .slice(0, 120)
        .forEach((fam) => {
          found.push({
            family: fam,
            category: 'system',
            weights: [400, 500, 600, 700],
            hasItalic: true,
            source: 'system',
          });
        });
      method = 'api';
    } catch {
      method = 'probe';
    }
  }

  if (found.length === 0) {
    for (const candidate of EXTRA_SYSTEM_CANDIDATES) {
      if (existingKeys.has(candidate.toLowerCase())) continue;
      if (isFontAvailable(candidate)) {
        found.push({
          family: candidate,
          category: 'system',
          weights: [400, 700],
          hasItalic: true,
          source: 'system',
        });
      }
    }
  }

  if (found.length > 0) {
    discoveredSystemFonts = [...discoveredSystemFonts, ...found];
    notify();
  }
  return { added: found.length, total: getAllFonts().length, method };
}

/**
 * Loads a user-selected font file (.ttf, .otf, .woff, .woff2) via the FontFace API.
 */
export async function importFontFile(file: File): Promise<FontEntry> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (!['ttf', 'otf', 'woff', 'woff2'].includes(ext)) {
    throw new Error('Unsupported font format. Use .ttf, .otf, .woff, or .woff2 files.');
  }
  const cleanName = file.name
    .replace(/\.(ttf|otf|woff2?)$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+(regular|bold|italic|medium|semibold|light|black)$/i, '')
    .trim() || 'Imported Font';

  const buffer = await file.arrayBuffer();
  const face = new FontFace(cleanName, buffer);
  await face.load();
  document.fonts.add(face);

  const entry: FontEntry = {
    family: cleanName,
    category: 'custom',
    weights: [400, 500, 600, 700],
    hasItalic: true,
    source: 'custom',
  };
  customLoadedFonts.set(cleanName.toLowerCase(), entry);
  notify();
  return entry;
}

/**
 * Detects font families referenced by text clips in a project that are unavailable.
 */
export function detectMissingFonts(project: ProjectData): string[] {
  const missing = new Set<string>();
  for (const clip of project.clips) {
    if (clip.kind !== 'text' || !clip.textStyle?.fontFamily) continue;
    const fam = clip.textStyle.fontFamily;
    if (!isFontAvailable(fam)) {
      missing.add(fam);
    }
  }
  return Array.from(missing);
}

export function replaceFontInProject(
  project: ProjectData,
  fromFamily: string,
  toFamily: string
): ProjectData {
  const target = fromFamily.toLowerCase();
  return {
    ...project,
    clips: project.clips.map((c) => {
      if (c.kind !== 'text' || !c.textStyle) return c;
      if (c.textStyle.fontFamily.toLowerCase() !== target) return c;
      return {
        ...c,
        textStyle: { ...c.textStyle, fontFamily: toFamily },
      };
    }),
  };
}

export function buildCanvasFontString(
  family: string,
  weight: number,
  fontStyle: 'normal' | 'italic',
  fontSizePx: number
): string {
  const entry = getFontEntry(family);
  const safeFamily = isFontAvailable(family) ? family : 'Plus Jakarta Sans';
  const fallback = getFontFallback(entry?.category);
  const safeWeight = entry && !entry.weights.includes(weight)
    ? entry.weights.reduce((prev, curr) =>
        Math.abs(curr - weight) < Math.abs(prev - weight) ? curr : prev
      )
    : weight;
  const safeStyle = fontStyle === 'italic' && (!entry || entry.hasItalic) ? 'italic' : 'normal';
  return `${safeStyle} ${safeWeight} ${fontSizePx.toFixed(1)}px "${safeFamily}", ${fallback}`;
}
