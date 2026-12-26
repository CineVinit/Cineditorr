import { ProjectData, createDefaultProject } from '../types/editor';
import { triggerDownload } from '../utils/zip';

const AUTOSAVE_KEY = 'cineeditor_autosave_v1';

export function serializeProjectForStorage(project: ProjectData): ProjectData {
  return {
    ...project,
    updatedAt: new Date().toISOString(),
    // Strip ephemeral blob URLs so JSON stays portable and clean
    media: project.media.map((m) => ({
      ...m,
      objectUrl: undefined,
      // Flag non-color media as missing on reopen until user relinks the local file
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

export function saveProjectToFile(project: ProjectData): void {
  const safe = serializeProjectForStorage(project);
  const json = JSON.stringify(safe, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const fileSlug = (project.name || 'cineeditor-project')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '');
  triggerDownload(blob, `${fileSlug || 'project'}.cineproj`);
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
