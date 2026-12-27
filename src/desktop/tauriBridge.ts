export interface DesktopInfo {
  platform: string;
  arch: string;
  appVersion: string;
  appDataDir: string;
  cacheDir: string;
  proxyCacheDir: string;
  ffmpegAvailable: boolean;
  ffmpegVersion: string | null;
  ffprobeAvailable: boolean;
}

export interface MediaProbeResult {
  width: number;
  height: number;
  duration: number;
  codec: string | null;
  fps: number | null;
  hasAudio: boolean;
  fileSize: number;
}

export interface ProxyCacheEntry {
  fileName: string;
  path: string;
  sizeBytes: number;
}

export const EXPORT_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MB slices keep RAM bounded on 4 GB PCs

/**
 * Returns true strictly when executing inside the native Tauri 2 desktop shell
 * (WebView2 on Windows). Returns false in standard browsers and AI Studio preview.
 */
export function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

type TauriCore = typeof import('@tauri-apps/api/core');
type TauriDialog = typeof import('@tauri-apps/plugin-dialog');

let cachedCore: Promise<TauriCore> | null = null;
let cachedDialog: Promise<TauriDialog> | null = null;

function loadCore(): Promise<TauriCore> {
  if (!cachedCore) cachedCore = import('@tauri-apps/api/core');
  return cachedCore;
}

function loadDialog(): Promise<TauriDialog> {
  if (!cachedDialog) cachedDialog = import('@tauri-apps/plugin-dialog');
  return cachedDialog;
}

export async function invokeNative<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await loadCore();
  return invoke<T>(cmd, args);
}

/**
 * Converts a previously allow-listed local Windows path into a streaming
 * Tauri asset protocol URL (`http://asset.localhost/...` on Windows).
 */
export async function filePathToAssetUrl(filePath: string): Promise<string> {
  const { convertFileSrc } = await loadCore();
  return convertFileSrc(filePath);
}

export function revokeObjectUrlSafe(url?: string | null): void {
  if (url && url.startsWith('blob:')) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }
}

export async function getDesktopInfo(): Promise<DesktopInfo | null> {
  if (!isTauriDesktop()) return null;
  try {
    return await invokeNative<DesktopInfo>('get_desktop_info');
  } catch {
    return null;
  }
}

export async function getLaunchProjectFile(): Promise<string | null> {
  if (!isTauriDesktop()) return null;
  try {
    return await invokeNative<string | null>('get_launch_project_file');
  } catch {
    return null;
  }
}

export async function pickMediaFilesNative(): Promise<string[] | null> {
  if (!isTauriDesktop()) return null;
  const { open } = await loadDialog();
  const selection = await open({
    title: 'Import Media',
    multiple: true,
    directory: false,
    filters: [
      {
        name: 'Media Files',
        extensions: [
          'mp4', 'webm', 'mov', 'mkv', 'ogv', 'avi', 'm4v',
          'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg',
          'mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'opus',
        ],
      },
      { name: 'Video', extensions: ['mp4', 'webm', 'mov', 'mkv', 'ogv', 'avi', 'm4v'] },
      { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg'] },
      { name: 'Audio', extensions: ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'opus'] },
    ],
  });
  if (!selection) return [];
  return Array.isArray(selection) ? selection : [selection];
}

export async function pickProjectOpenNative(): Promise<string | null> {
  if (!isTauriDesktop()) return null;
  const { open } = await loadDialog();
  const selection = await open({
    title: 'Open CineEditor Project',
    multiple: false,
    directory: false,
    filters: [{ name: 'CineEditor Project', extensions: ['cineproj', 'json'] }],
  });
  if (!selection || Array.isArray(selection)) return null;
  return selection;
}

export async function pickProjectSaveNative(defaultName: string): Promise<string | null> {
  if (!isTauriDesktop()) return null;
  const { save } = await loadDialog();
  const selected = await save({
    title: 'Save CineEditor Project',
    defaultPath: defaultName.endsWith('.cineproj') ? defaultName : `${defaultName}.cineproj`,
    filters: [{ name: 'CineEditor Project', extensions: ['cineproj'] }],
  });
  return selected || null;
}

export async function pickFolderNative(title = 'Select Folder'): Promise<string | null> {
  if (!isTauriDesktop()) return null;
  const { open } = await loadDialog();
  const selection = await open({
    title,
    multiple: false,
    directory: true,
  });
  if (!selection || Array.isArray(selection)) return null;
  return selection;
}

export async function pickExportSaveNative(
  defaultName: string,
  extension: string
): Promise<string | null> {
  if (!isTauriDesktop()) return null;
  const { save } = await loadDialog();
  const ext = extension.replace(/^\./, '').toLowerCase();
  const selected = await save({
    title: 'Export Video',
    defaultPath: defaultName.toLowerCase().endsWith(`.${ext}`)
      ? defaultName
      : `${defaultName}.${ext}`,
    filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
  });
  return selected || null;
}

export async function allowMediaFiles(paths: string[]): Promise<string[]> {
  if (!isTauriDesktop() || paths.length === 0) return [];
  return invokeNative<string[]>('allow_media_files', { paths });
}

export async function checkFileExists(path: string): Promise<boolean> {
  if (!isTauriDesktop() || !path) return false;
  try {
    return await invokeNative<boolean>('check_file_exists', { path });
  } catch {
    return false;
  }
}

export async function getFileSize(path: string): Promise<number> {
  if (!isTauriDesktop() || !path) return 0;
  try {
    return await invokeNative<number>('get_file_size', { path });
  } catch {
    return 0;
  }
}

export async function saveProjectFileNative(path: string, json: string): Promise<void> {
  await invokeNative<void>('save_project_file', { path, json });
}

export async function readProjectFileNative(path: string): Promise<string> {
  return invokeNative<string>('read_project_file', { path });
}

export async function saveAutosaveNative(json: string): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  try {
    await invokeNative<void>('save_autosave', { json });
    return true;
  } catch {
    return false;
  }
}

export async function loadAutosaveNative(): Promise<string | null> {
  if (!isTauriDesktop()) return null;
  try {
    return await invokeNative<string | null>('load_autosave');
  } catch {
    return null;
  }
}

export async function clearAutosaveNative(): Promise<void> {
  if (!isTauriDesktop()) return;
  try {
    await invokeNative<void>('clear_autosave');
  } catch {
    // ignore
  }
}

export async function saveAppSettingsNative(json: string): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  try {
    await invokeNative<void>('save_app_settings', { json });
    return true;
  } catch {
    return false;
  }
}

export async function loadAppSettingsNative(): Promise<string | null> {
  if (!isTauriDesktop()) return null;
  try {
    return await invokeNative<string | null>('load_app_settings');
  } catch {
    return null;
  }
}

/**
 * Streams an exported video Blob directly to disk in 2 MB chunks via Rust IPC
 * so the full binary never has to be duplicated in RAM on 4 GB DDR3 machines.
 */
export async function saveExportBlobStreaming(
  blob: Blob,
  destinationPath: string
): Promise<string> {
  const sessionId = await invokeNative<string>('begin_export_write', {
    path: destinationPath,
  });
  try {
    for (let offset = 0; offset < blob.size; offset += EXPORT_CHUNK_BYTES) {
      const end = Math.min(blob.size, offset + EXPORT_CHUNK_BYTES);
      const buffer = await blob.slice(offset, end).arrayBuffer();
      const bytes = Array.from(new Uint8Array(buffer));
      await invokeNative<void>('append_export_chunk', {
        sessionId,
        chunk: bytes,
      });
    }
    return await invokeNative<string>('finish_export_write', { sessionId });
  } catch (err) {
    await invokeNative<void>('abort_export_write', { sessionId }).catch(() => undefined);
    throw err;
  }
}

export async function probeMediaFfprobe(path: string): Promise<MediaProbeResult | null> {
  if (!isTauriDesktop() || !path) return null;
  try {
    return await invokeNative<MediaProbeResult>('probe_media_ffprobe', { path });
  } catch {
    return null;
  }
}

export async function generateProxyFfmpeg(
  inputPath: string,
  outputName: string,
  targetHeight: number,
  hwAccelMode?: 'auto' | 'hardware' | 'software'
): Promise<string> {
  return invokeNative<string>('generate_proxy_ffmpeg', {
    inputPath,
    outputName,
    targetHeight,
    hwAccelMode,
  });
}

export async function listProxyCacheNative(): Promise<ProxyCacheEntry[]> {
  if (!isTauriDesktop()) return [];
  try {
    return await invokeNative<ProxyCacheEntry[]>('list_proxy_cache');
  } catch {
    return [];
  }
}

export async function deleteProxyFileNative(fileName: string): Promise<void> {
  if (!isTauriDesktop()) return;
  await invokeNative<void>('delete_proxy_file', { fileName });
}

export async function setWindowTitleNative(title: string): Promise<void> {
  if (!isTauriDesktop()) return;
  try {
    await invokeNative<void>('set_window_title', { title });
  } catch {
    // ignore
  }
}

export async function toggleFullscreenNative(): Promise<boolean | null> {
  if (!isTauriDesktop()) return null;
  try {
    return await invokeNative<boolean>('toggle_fullscreen');
  } catch {
    return null;
  }
}

export function basenameFromPath(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

export async function pickImageSaveNative(
  defaultName: string,
  extension: string
): Promise<string | null> {
  if (!isTauriDesktop()) return null;
  const { save } = await loadDialog();
  const ext = extension.replace(/^\./, '').toLowerCase();
  const selected = await save({
    title: 'Save Image',
    defaultPath: defaultName.toLowerCase().endsWith(`.${ext}`)
      ? defaultName
      : `${defaultName}.${ext}`,
    filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
  });
  return selected || null;
}

export async function extractFrameFfmpeg(params: {
  inputPath: string;
  outputPath: string;
  timestampSec: number;
  format: 'png' | 'jpeg' | 'bmp' | 'webp';
  quality?: number;
  targetWidth?: number;
  targetHeight?: number;
}): Promise<string> {
  return invokeNative<string>('extract_frame_ffmpeg', {
    inputPath: params.inputPath,
    outputPath: params.outputPath,
    timestampSec: params.timestampSec,
    format: params.format,
    quality: params.quality,
    targetWidth: params.targetWidth,
    targetHeight: params.targetHeight,
  });
}

export async function saveBinaryFileNative(path: string, blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  return invokeNative<string>('save_binary_file', {
    path,
    bytes: Array.from(new Uint8Array(buf)),
  });
}

export interface NativeHwAccelReport {
  ffmpegAvailable: boolean;
  hwaccels: string[];
  hwDecoders: string[];
  hwEncoders: string[];
}

export async function detectHwAccelNative(): Promise<NativeHwAccelReport | null> {
  if (!isTauriDesktop()) return null;
  try {
    return await invokeNative<NativeHwAccelReport>('detect_hw_accel');
  } catch {
    return null;
  }
}

export async function clearRenderCacheDirNative(): Promise<number> {
  if (!isTauriDesktop()) return 0;
  try {
    return await invokeNative<number>('clear_render_cache_dir');
  } catch {
    return 0;
  }
}
