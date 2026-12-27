import { ProjectData, createDefaultProject } from '../types/editor';
import { triggerDownload } from '../utils/zip';
import {
  allowMediaFiles,
  checkFileExists,
  clearAutosaveNative,
  filePathToAssetUrl,
  loadAutosaveNative,
  pickProjectOpenNative,
  pickProjectSaveNative,
  readProjectFileNative,
  saveAutosaveNative,
  saveProjectFileNative,
} from '../desktop/tauriBridge';

const AUTOSAVE_KEY = 'cineeditor_autosave_v1';

export function serializeProjectForStorage(project: ProjectData): ProjectData {
  return {
    ...project,
    updatedAt: new Date().toISOString(),
    // Strip ephemeral blob URLs so JSON stays portable and clean
    media: project.media.map((m) => ({
      ...m,
      objectUrl: undefined,
      // Flag non-color media as missing on reopen until relinked or verified on desktop
      missing: m.kind === 'color' ? false : true,
      proxy: m.proxy
        ? {
            ...m.proxy,
            objectUrl: undefined,
            // Mark generating/queued jobs as missing on reopen so user can safely regenerate
            status:
              m.proxy.status === 'generating' || m.proxy.status === 'queued'
                ? 'not_generated'
                : m.proxy.status === 'ready'
                ? 'missing'
                : m.proxy.status,
            progress: undefined,
          }
        : undefined,
    })),
  };
}

export function getProjectFileSlug(name?: string): string {
  return (
    (name || 'cineeditor-project')
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'project'
  );
}

export function saveProjectToFile(project: ProjectData): void {
  const safe = serializeProjectForStorage(project);
  const json = JSON.stringify(safe, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  triggerDownload(blob, `${getProjectFileSlug(project.name)}.cineproj`);
}

export function parseProjectJson(raw: string): ProjectData {
  const parsed = JSON.parse(raw) as Partial<ProjectData>;
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.tracks) || !Array.isArray(parsed.clips)) {
    throw new Error('This file is not a valid CineEditor (.cineproj) project.');
  }
  const base = createDefaultProject();
  return {
    ...base,
    ...parsed,
    settings: {
      ...base.settings,
      ...(parsed.settings || {}),
      exportConfig: parsed.settings?.exportConfig
        ? { ...parsed.settings.exportConfig }
        : undefined,
      customResolutionPresets: Array.isArray(parsed.settings?.customResolutionPresets)
        ? parsed.settings.customResolutionPresets.filter(
            (p) =>
              p &&
              typeof p.id === 'string' &&
              typeof p.name === 'string' &&
              Number.isInteger(p.width) &&
              p.width > 0 &&
              Number.isInteger(p.height) &&
              p.height > 0
          )
        : undefined,
      proxy: {
        ...base.settings.proxy,
        ...(parsed.settings?.proxy || {}),
      },
    },
    media: Array.isArray(parsed.media)
      ? parsed.media.map((m) => ({
          ...m,
          objectUrl: undefined,
          missing: m.kind === 'color' ? false : true,
          proxy: m.proxy
            ? {
                ...m.proxy,
                objectUrl: undefined,
                status:
                  m.proxy.status === 'generating' || m.proxy.status === 'queued'
                    ? 'not_generated'
                    : m.proxy.status === 'ready'
                    ? 'missing'
                    : m.proxy.status,
                progress: undefined,
              }
            : undefined,
        }))
      : [],
    folders: Array.isArray(parsed.folders) ? parsed.folders : [],
    markers: Array.isArray(parsed.markers) ? parsed.markers : [],
    clips: parsed.clips.map((c) => {
      const t = c.transform || {};
      const baseR = typeof t.cornerRadius === 'number' ? t.cornerRadius : 0;
      return {
        ...c,
        transform: {
          ...t,
          cornerRadius: baseR,
          cornerRadiusTL: typeof t.cornerRadiusTL === 'number' ? t.cornerRadiusTL : baseR,
          cornerRadiusTR: typeof t.cornerRadiusTR === 'number' ? t.cornerRadiusTR : baseR,
          cornerRadiusBR: typeof t.cornerRadiusBR === 'number' ? t.cornerRadiusBR : baseR,
          cornerRadiusBL: typeof t.cornerRadiusBL === 'number' ? t.cornerRadiusBL : baseR,
          cornersLinked: typeof t.cornersLinked === 'boolean' ? t.cornersLinked : true,
          cornerBypass: typeof t.cornerBypass === 'boolean' ? t.cornerBypass : false,
          border: t.border
            ? {
                enabled: Boolean(t.border.enabled),
                color: typeof t.border.color === 'string' ? t.border.color : '#a855f7',
                colorAnimTarget:
                  typeof t.border.colorAnimTarget === 'string' ? t.border.colorAnimTarget : '#ec4899',
                colorMix: typeof t.border.colorMix === 'number' ? t.border.colorMix : 0,
                width: typeof t.border.width === 'number' ? t.border.width : 4,
                opacity: typeof t.border.opacity === 'number' ? t.border.opacity : 1,
                style:
                  t.border.style === 'dashed' || t.border.style === 'dotted' ? t.border.style : 'solid',
                position:
                  t.border.position === 'center' || t.border.position === 'outside'
                    ? t.border.position
                    : 'inside',
              }
            : undefined,
        },
      };
    }),
  };
}

export function saveAutosave(project: ProjectData): boolean {
  try {
    const safe = serializeProjectForStorage(project);
    // Keep thumbnails compact in localStorage to avoid exceeding quota on 4GB systems
    const compact: ProjectData = {
      ...safe,
      media: safe.media.map((m) => ({ ...m, thumbnailUrl: undefined, waveform: m.waveform?.slice(0, 64) })),
    };
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(compact));
    return true;
  } catch {
    return false;
  }
}

export function loadAutosave(): ProjectData | null {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return null;
    const project = parseProjectJson(raw);
    if (project.clips.length === 0 && project.media.length === 0 && project.name === 'Untitled Project') {
      return null;
    }
    return project;
  } catch {
    return null;
  }
}

export function clearAutosave(): void {
  try {
    localStorage.removeItem(AUTOSAVE_KEY);
  } catch {
    // ignore storage errors
  }
}

/**
 * Verifies local `sourcePath` entries when running on Windows desktop, grants
 * scoped Tauri asset-protocol access for files that still exist, and restores
 * streaming `objectUrl`s so projects reopen with zero manual relinking.
 */
export async function checkMissingDesktopMedia(project: ProjectData): Promise<ProjectData> {
  const pathsToCheck = project.media
    .filter((m) => m.kind !== 'color' && typeof m.sourcePath === 'string' && m.sourcePath.length > 0)
    .map((m) => m.sourcePath as string);

  if (pathsToCheck.length === 0) return project;

  const existing: string[] = [];
  for (const p of pathsToCheck) {
    if (await checkFileExists(p)) existing.push(p);
  }

  const allowedCanonical = existing.length > 0 ? await allowMediaFiles(existing) : [];
  const allowedSet = new Set(existing.map((p) => p.toLowerCase()));
  // Map original path -> canonical allowed path when available (fallback to original)
  const urlByOrig = new Map<string, string>();
  for (let i = 0; i < existing.length; i++) {
    const orig = existing[i];
    const target = allowedCanonical[i] || orig;
    const assetUrl = await filePathToAssetUrl(target);
    urlByOrig.set(orig.toLowerCase(), assetUrl);
  }

  return {
    ...project,
    media: project.media.map((m) => {
      if (m.kind === 'color') return { ...m, missing: false };
      if (!m.sourcePath) return { ...m, missing: true };
      const key = m.sourcePath.toLowerCase();
      if (allowedSet.has(key)) {
        return {
          ...m,
          objectUrl: urlByOrig.get(key),
          missing: false,
        };
      }
      return { ...m, objectUrl: undefined, missing: true };
    }),
  };
}

export async function saveProjectDesktop(
  project: ProjectData,
  existingPath?: string | null
): Promise<string | null> {
  const targetPath =
    existingPath || (await pickProjectSaveNative(`${getProjectFileSlug(project.name)}.cineproj`));
  if (!targetPath) return null;
  const safe = serializeProjectForStorage(project);
  const json = JSON.stringify(safe, null, 2);
  await saveProjectFileNative(targetPath, json);
  return targetPath;
}

export async function readProjectDesktopFromPath(filePath: string): Promise<ProjectData> {
  const raw = await readProjectFileNative(filePath);
  const parsed = parseProjectJson(raw);
  return checkMissingDesktopMedia(parsed);
}

export async function openProjectDesktop(): Promise<{ path: string; project: ProjectData } | null> {
  const selected = await pickProjectOpenNative();
  if (!selected) return null;
  const project = await readProjectDesktopFromPath(selected);
  return { path: selected, project };
}

export async function saveAutosaveDesktop(project: ProjectData): Promise<boolean> {
  const safe = serializeProjectForStorage(project);
  const compact: ProjectData = {
    ...safe,
    media: safe.media.map((m) => ({
      ...m,
      thumbnailUrl: undefined,
      waveform: m.waveform?.slice(0, 64),
    })),
  };
  return saveAutosaveNative(JSON.stringify(compact));
}

export async function loadAutosaveDesktop(): Promise<ProjectData | null> {
  const raw = await loadAutosaveNative();
  if (!raw) return null;
  try {
    const project = parseProjectJson(raw);
    if (project.clips.length === 0 && project.media.length === 0 && project.name === 'Untitled Project') {
      return null;
    }
    return checkMissingDesktopMedia(project);
  } catch {
    return null;
  }
}

export async function clearAutosaveDesktop(): Promise<void> {
  await clearAutosaveNative();
}
