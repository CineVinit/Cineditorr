import {
  CacheCategoryId,
  DeleteCacheAction,
  NativeMediaCacheStatus,
  deleteMediaCacheNative,
  getMediaCacheStatusNative,
  isTauriDesktop,
  loadAppSettingsNative,
  previewMediaCacheCleanupNative,
  saveAppSettingsNative,
} from '../desktop/tauriBridge';
import { deleteProxyBlob, listAllCachedProxies } from './proxyCache';
import { backgroundRenderCache } from './renderCache';
import { clearTextBitmapCache, getTextBitmapCacheStats } from './textRenderer';
import { clearCornerMaskCache, getCornerMaskCacheSize } from './cornerMask';
import { memoryBudgetManager } from './memoryManager';

export const AUTO_CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours
export const AGE_PRESET_DAYS = [7, 14, 30, 60, 90] as const;

export interface MediaCachePreferences {
  cleanupByAgeEnabled: boolean;
  maxAgeDays: number;
  cleanupBySizeEnabled: boolean;
  maxCacheMB: number;
  cleanupThresholdPercent: number;
  minFreeDiskMB: number;
  lastCleanupAt: string | null;
  lastCleanupFreedBytes: number;
  lastCleanupRemovedCount: number;
  nextCleanupAt: string | null;
}

export interface UnifiedCategorySummary {
  id: CacheCategoryId;
  label: string;
  description: string;
  diskBytes: number;
  memoryBytes: number;
  itemCount: number;
  tempFileCount: number;
  valid: boolean;
}

export interface UnifiedMediaCacheStatus {
  cacheDir: string;
  defaultCacheDir: string;
  isCustomDir: boolean;
  isNative: boolean;
  freeDiskBytes: number | null;
  totalDiskBytes: number | null;
  diskCacheBytes: number;
  indexedDbProxyBytes: number;
  memoryCacheBytes: number;
  totalCacheBytes: number;
  recoverableBytes: number;
  unknownFileCount: number;
  tempFileCount: number;
  manifestHealthy: boolean;
  errorCount: number;
  categories: UnifiedCategorySummary[];
}

export interface CleanupPreviewSummary {
  action: DeleteCacheAction;
  fileCount: number;
  recoverableBytes: number;
  skippedInUseCount: number;
  skippedUnknownCount: number;
}

export interface CleanupExecutionSummary {
  action: DeleteCacheAction;
  deletedCount: number;
  deletedBytes: number;
  skippedInUseCount: number;
  skippedUnknownCount: number;
  errors: string[];
  completedAt: string;
}

export interface MediaCacheRuntimeContext {
  activePaths: string[];
  protectedMediaPaths: string[];
  activeProxyCacheKeys: Set<string>;
  thumbnailCount?: number;
  waveformCount?: number;
  metadataCount?: number;
  decodedFrameCount?: number;
}

const STORAGE_KEY = 'cineeditor_media_cache_prefs_v1';

export function formatBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return 'Unavailable';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${Math.round(bytes)} B`;
}

export function computeNextCleanupIso(fromMs = Date.now()): string {
  return new Date(fromMs + AUTO_CLEANUP_INTERVAL_MS).toISOString();
}

export function getDefaultMediaCachePreferences(totalRamMB?: number): MediaCachePreferences {
  const ram = totalRamMB ?? memoryBudgetManager.getSystemSnapshot().totalMB ?? 4096;
  const maxCacheMB = ram <= 2560 ? 256 : ram <= 5120 ? 512 : ram <= 10240 ? 1024 : 2048;
  return {
    cleanupByAgeEnabled: true,
    maxAgeDays: 30,
    cleanupBySizeEnabled: true,
    maxCacheMB,
    cleanupThresholdPercent: 85,
    minFreeDiskMB: 2048,
    lastCleanupAt: null,
    lastCleanupFreedBytes: 0,
    lastCleanupRemovedCount: 0,
    nextCleanupAt: computeNextCleanupIso(),
  };
}

export function validateMediaCachePreferences(
  raw: Partial<MediaCachePreferences> | null | undefined,
  totalRamMB?: number
): MediaCachePreferences {
  const base = getDefaultMediaCachePreferences(totalRamMB);
  if (!raw || typeof raw !== 'object') return base;
  const clampNum = (val: unknown, fallback: number, min: number, max: number) =>
    typeof val === 'number' && Number.isFinite(val)
      ? Math.max(min, Math.min(max, Math.round(val)))
      : fallback;

  return {
    cleanupByAgeEnabled:
      typeof raw.cleanupByAgeEnabled === 'boolean'
        ? raw.cleanupByAgeEnabled
        : base.cleanupByAgeEnabled,
    maxAgeDays: clampNum(raw.maxAgeDays, base.maxAgeDays, 1, 365),
    cleanupBySizeEnabled:
      typeof raw.cleanupBySizeEnabled === 'boolean'
        ? raw.cleanupBySizeEnabled
        : base.cleanupBySizeEnabled,
    maxCacheMB: clampNum(raw.maxCacheMB, base.maxCacheMB, 64, 32768),
    cleanupThresholdPercent: clampNum(raw.cleanupThresholdPercent, base.cleanupThresholdPercent, 50, 100),
    minFreeDiskMB: clampNum(raw.minFreeDiskMB, base.minFreeDiskMB, 256, 51200),
    lastCleanupAt: typeof raw.lastCleanupAt === 'string' ? raw.lastCleanupAt : null,
    lastCleanupFreedBytes: clampNum(raw.lastCleanupFreedBytes, 0, 0, Number.MAX_SAFE_INTEGER),
    lastCleanupRemovedCount: clampNum(raw.lastCleanupRemovedCount, 0, 0, Number.MAX_SAFE_INTEGER),
    nextCleanupAt: typeof raw.nextCleanupAt === 'string' ? raw.nextCleanupAt : computeNextCleanupIso(),
  };
}

/**
 * Pure decision helper determining whether automatic cleanup should execute
 * age expiration (Policy A) and/or size/disk-space trimming (Policy B).
 */
export function evaluateAutoCleanupPlan(params: {
  prefs: MediaCachePreferences;
  totalCacheBytes: number;
  freeDiskBytes: number | null;
  hasExpiredEntries: boolean;
}): { shouldRunAge: boolean; shouldRunSize: boolean; overSizeBytes: number; diskShortfallBytes: number } {
  const { prefs, totalCacheBytes, freeDiskBytes, hasExpiredEntries } = params;
  const maxBytes = prefs.maxCacheMB * 1024 * 1024;
  const triggerBytes = Math.round((maxBytes * prefs.cleanupThresholdPercent) / 100);
  const overSizeBytes = Math.max(0, totalCacheBytes - triggerBytes);
  const minFreeBytes = prefs.minFreeDiskMB * 1024 * 1024;
  const diskShortfallBytes =
    freeDiskBytes !== null && freeDiskBytes < minFreeBytes ? minFreeBytes - freeDiskBytes : 0;

  return {
    shouldRunAge: prefs.cleanupByAgeEnabled && hasExpiredEntries,
    shouldRunSize: prefs.cleanupBySizeEnabled && (overSizeBytes > 0 || diskShortfallBytes > 0),
    overSizeBytes,
    diskShortfallBytes,
  };
}

export function loadMediaCachePreferencesLocal(): MediaCachePreferences | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return validateMediaCachePreferences(JSON.parse(raw) as Partial<MediaCachePreferences>);
  } catch {
    return null;
  }
}

export async function loadPersistedMediaCachePreferences(): Promise<MediaCachePreferences> {
  if (isTauriDesktop()) {
    try {
      const raw = await loadAppSettingsNative();
      if (raw) {
        const obj = JSON.parse(raw) as { mediaCache?: Partial<MediaCachePreferences> };
        if (obj?.mediaCache) {
          return validateMediaCachePreferences(obj.mediaCache);
        }
      }
    } catch {
      // fall through
    }
  }
  return loadMediaCachePreferencesLocal() ?? getDefaultMediaCachePreferences();
}

export async function persistMediaCachePreferences(prefs: MediaCachePreferences): Promise<void> {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore quota error
  }
  if (!isTauriDesktop()) return;
  try {
    let existing: Record<string, unknown> = {};
    const raw = await loadAppSettingsNative();
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') existing = parsed as Record<string, unknown>;
    }
    existing.mediaCache = prefs;
    await saveAppSettingsNative(JSON.stringify(existing));
  } catch {
    // keep localStorage copy
  }
}

const CATEGORY_META: Record<CacheCategoryId, { label: string; description: string }> = {
  thumbnails: {
    label: 'Video Thumbnail Cache',
    description: 'Cached clip preview strips and library thumbnails.',
  },
  waveforms: {
    label: 'Audio Waveform Cache',
    description: 'Peak waveform arrays generated from audio streams.',
  },
  decoded_frames: {
    label: 'Decoded Frame Cache',
    description: 'Short-term decoded frame buffers held for responsive scrubbing.',
  },
  proxies: {
    label: 'Proxy Media Cache',
    description: 'Low-resolution editing proxies (never affects original exports).',
  },
  preview_cache: {
    label: 'Timeline Preview Cache',
    description: 'Temporary composite preview frames for timeline playback.',
  },
  render_cache: {
    label: 'Background Render Cache',
    description: 'Idle-rendered frames for effects, chroma key, and rounded corners.',
  },
  metadata: {
    label: 'Media Metadata Cache',
    description: 'Probed dimensions, codec, duration, and text/mask layout caches.',
  },
};

export async function getUnifiedMediaCacheStatus(
  ctx: MediaCacheRuntimeContext
): Promise<UnifiedMediaCacheStatus> {
  const [nativeStatus, idbProxies]: [NativeMediaCacheStatus | null, Awaited<ReturnType<typeof listAllCachedProxies>>] =
    await Promise.all([
      getMediaCacheStatusNative(ctx.activePaths),
      listAllCachedProxies().catch(() => []),
    ]);

  const idbProxyBytes = idbProxies.reduce((sum, e) => sum + (e.fileSize || e.blob?.size || 0), 0);
  const renderStats = backgroundRenderCache.getStats();
  const textStats = getTextBitmapCacheStats();
  const maskCount = getCornerMaskCacheSize();
  const memDec = memoryBudgetManager.getManagedCacheUsage();

  const nativeById = new Map<CacheCategoryId, NativeMediaCacheStatus['categories'][number]>();
  if (nativeStatus) {
    for (const c of nativeStatus.categories) {
      nativeById.set(c.id, c);
    }
  }

  const categories: UnifiedCategorySummary[] = (Object.keys(CATEGORY_META) as CacheCategoryId[]).map((id) => {
    const n = nativeById.get(id);
    let memoryBytes = 0;
    let extraCount = 0;
    if (id === 'proxies') {
      extraCount = idbProxies.length;
    } else if (id === 'render_cache') {
      memoryBytes = renderStats.usedBytes;
      extraCount = renderStats.entryCount;
    } else if (id === 'decoded_frames') {
      extraCount = ctx.decodedFrameCount ?? (memDec.videoDecoders + memDec.audioDecoders + memDec.imageCacheEntries);
    } else if (id === 'thumbnails') {
      extraCount = ctx.thumbnailCount ?? 0;
    } else if (id === 'waveforms') {
      extraCount = ctx.waveformCount ?? 0;
    } else if (id === 'metadata') {
      memoryBytes = textStats.approxBytes;
      extraCount = (ctx.metadataCount ?? 0) + textStats.count + maskCount;
    }

    const diskBytes = (n?.sizeBytes ?? 0) + (id === 'proxies' ? idbProxyBytes : 0);
    return {
      id,
      label: CATEGORY_META[id].label,
      description: CATEGORY_META[id].description,
      diskBytes,
      memoryBytes,
      itemCount: (n?.fileCount ?? 0) + extraCount,
      tempFileCount: n?.tempFileCount ?? 0,
      valid: nativeStatus ? nativeStatus.manifestHealthy : true,
    };
  });

  const diskCacheBytes = (nativeStatus?.totalBytes ?? 0) + idbProxyBytes;
  const memoryCacheBytes = renderStats.usedBytes + textStats.approxBytes;

  let recoverableIdbBytes = 0;
  for (const e of idbProxies) {
    if (!ctx.activeProxyCacheKeys.has(e.cacheKey)) {
      recoverableIdbBytes += e.fileSize || e.blob?.size || 0;
    }
  }

  memoryBudgetManager.setProxyCacheBytes(idbProxyBytes + (nativeById.get('proxies')?.sizeBytes ?? 0));

  return {
    cacheDir: nativeStatus?.cacheDir ?? 'IndexedDB://cineeditor-proxy-cache',
    defaultCacheDir: nativeStatus?.defaultCacheDir ?? 'IndexedDB://cineeditor-proxy-cache',
    isCustomDir: nativeStatus?.isCustomDir ?? false,
    isNative: Boolean(nativeStatus),
    freeDiskBytes: nativeStatus?.freeDiskBytes ?? null,
    totalDiskBytes: nativeStatus?.totalDiskBytes ?? null,
    diskCacheBytes,
    indexedDbProxyBytes: idbProxyBytes,
    memoryCacheBytes,
    totalCacheBytes: diskCacheBytes + memoryCacheBytes,
    recoverableBytes: (nativeStatus?.recoverableBytes ?? 0) + recoverableIdbBytes + memoryCacheBytes,
    unknownFileCount: nativeStatus?.unknownFileCount ?? 0,
    tempFileCount: nativeStatus?.tempFileCount ?? 0,
    manifestHealthy: nativeStatus?.manifestHealthy ?? true,
    errorCount: nativeStatus?.errorCount ?? 0,
    categories,
  };
}

export async function previewMediaCacheCleanup(
  action: DeleteCacheAction,
  prefs: MediaCachePreferences,
  ctx: MediaCacheRuntimeContext
): Promise<CleanupPreviewSummary> {
  let fileCount = 0;
  let recoverableBytes = 0;
  let skippedInUseCount = 0;
  let skippedUnknownCount = 0;

  if (isTauriDesktop()) {
    const nativePreview = await previewMediaCacheCleanupNative({
      action,
      maxAgeDays: prefs.maxAgeDays,
      maxSizeBytes: prefs.maxCacheMB * 1024 * 1024,
      cleanupThresholdPercent: prefs.cleanupThresholdPercent,
      minFreeDiskBytes: prefs.minFreeDiskMB * 1024 * 1024,
      activePaths: ctx.activePaths,
      protectedMediaPaths: ctx.protectedMediaPaths,
    }).catch(() => null);
    if (nativePreview) {
      fileCount += nativePreview.fileCount;
      recoverableBytes += nativePreview.recoverableBytes;
      skippedInUseCount += nativePreview.skippedInUseCount;
      skippedUnknownCount += nativePreview.skippedUnknownCount;
    }
  }

  // Include in-memory preview/render caches when applicable
  if (action === 'preview' || action === 'all' || action === 'unused') {
    const rc = backgroundRenderCache.getStats();
    fileCount += rc.entryCount;
    recoverableBytes += rc.usedBytes;
  }
  if (action === 'all' || action === 'unused') {
    const tc = getTextBitmapCacheStats();
    fileCount += tc.count;
    recoverableBytes += tc.approxBytes;
  }

  // Include IndexedDB proxy cache entries (strictly protecting active keys)
  if (action === 'unused' || action === 'expired' || action === 'all' || action === 'size_limit') {
    const proxies = await listAllCachedProxies().catch(() => []);
    const cutoffMs = Date.now() - prefs.maxAgeDays * 86_400_000;
    for (const p of proxies) {
      const sz = p.fileSize || p.blob?.size || 0;
      const inUse = ctx.activeProxyCacheKeys.has(p.cacheKey);
      if (action === 'expired') {
        const ts = p.lastAccessed || Date.parse(p.createdAt) || Date.now();
        if (ts > cutoffMs) continue;
      }
      if (inUse) {
        skippedInUseCount += 1;
        continue;
      }
      fileCount += 1;
      recoverableBytes += sz;
    }
  }

  return {
    action,
    fileCount,
    recoverableBytes,
    skippedInUseCount,
    skippedUnknownCount,
  };
}

export async function executeMediaCacheCleanup(
  action: DeleteCacheAction,
  prefs: MediaCachePreferences,
  ctx: MediaCacheRuntimeContext
): Promise<CleanupExecutionSummary> {
  let deletedCount = 0;
  let deletedBytes = 0;
  let skippedInUseCount = 0;
  let skippedUnknownCount = 0;
  const errors: string[] = [];

  if (isTauriDesktop()) {
    try {
      const res = await deleteMediaCacheNative({
        action,
        maxAgeDays: prefs.maxAgeDays,
        maxSizeBytes: prefs.maxCacheMB * 1024 * 1024,
        cleanupThresholdPercent: prefs.cleanupThresholdPercent,
        minFreeDiskBytes: prefs.minFreeDiskMB * 1024 * 1024,
        activePaths: ctx.activePaths,
        protectedMediaPaths: ctx.protectedMediaPaths,
      });
      if (res) {
        deletedCount += res.deletedCount;
        deletedBytes += res.deletedBytes;
        skippedInUseCount += res.skippedInUseCount;
        skippedUnknownCount += res.skippedUnknownCount;
        errors.push(...res.errors);
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Native cache cleanup failed.');
    }
  }

  // In-memory render/preview/bitmap caches
  if (action === 'preview' || action === 'all' || action === 'unused') {
    const before = backgroundRenderCache.getStats();
    const freed = backgroundRenderCache.clear();
    if (freed > 0) {
      deletedCount += before.entryCount;
      deletedBytes += freed;
    }
  }
  if (action === 'all' || action === 'unused') {
    const tc = getTextBitmapCacheStats();
    if (tc.count > 0) {
      clearTextBitmapCache();
      deletedCount += tc.count;
      deletedBytes += tc.approxBytes;
    }
    clearCornerMaskCache();
  }

  // IndexedDB proxy cache (never deletes active media proxies)
  if (action === 'unused' || action === 'expired' || action === 'all' || action === 'size_limit') {
    const proxies = await listAllCachedProxies().catch(() => []);
    const cutoffMs = Date.now() - prefs.maxAgeDays * 86_400_000;
    let remainingToFree = 0;

    if (action === 'size_limit') {
      const maxBytes = prefs.maxCacheMB * 1024 * 1024;
      const targetBytes = Math.round((maxBytes * prefs.cleanupThresholdPercent) / 100);
      const totalIdb = proxies.reduce((s, p) => s + (p.fileSize || p.blob?.size || 0), 0);
      remainingToFree = Math.max(0, totalIdb - targetBytes);
    }

    const sorted = [...proxies].sort((a, b) => (a.lastAccessed || 0) - (b.lastAccessed || 0));
    for (const p of sorted) {
      if (action === 'size_limit' && remainingToFree <= 0) break;
      const inUse = ctx.activeProxyCacheKeys.has(p.cacheKey);
      if (action === 'expired') {
        const ts = p.lastAccessed || Date.parse(p.createdAt) || Date.now();
        if (ts > cutoffMs) continue;
      }
      if (inUse) {
        skippedInUseCount += 1;
        continue;
      }
      const sz = p.fileSize || p.blob?.size || 0;
      await deleteProxyBlob(p.cacheKey);
      deletedCount += 1;
      deletedBytes += sz;
      if (action === 'size_limit') remainingToFree = Math.max(0, remainingToFree - sz);
    }
  }

  return {
    action,
    deletedCount,
    deletedBytes,
    skippedInUseCount,
    skippedUnknownCount,
    errors,
    completedAt: new Date().toISOString(),
  };
}

/**
 * Runs automatic age (Policy A) and size/free-space (Policy B) cleanup safely
 * when idle, never touching original media, project files, or active caches.
 */
export async function runAutoCacheCleanup(
  prefs: MediaCachePreferences,
  ctx: MediaCacheRuntimeContext
): Promise<{ updatedPrefs: MediaCachePreferences; freedBytes: number; deletedCount: number }> {
  let freedBytes = 0;
  let deletedCount = 0;

  if (prefs.cleanupByAgeEnabled) {
    const expiredRes = await executeMediaCacheCleanup('expired', prefs, ctx);
    freedBytes += expiredRes.deletedBytes;
    deletedCount += expiredRes.deletedCount;
  }

  if (prefs.cleanupBySizeEnabled) {
    const status = await getUnifiedMediaCacheStatus(ctx);
    const plan = evaluateAutoCleanupPlan({
      prefs,
      totalCacheBytes: status.diskCacheBytes,
      freeDiskBytes: status.freeDiskBytes,
      hasExpiredEntries: false,
    });
    if (plan.shouldRunSize) {
      const sizeRes = await executeMediaCacheCleanup('size_limit', prefs, ctx);
      freedBytes += sizeRes.deletedBytes;
      deletedCount += sizeRes.deletedCount;
    }
  }

  const nowMs = Date.now();
  const updatedPrefs: MediaCachePreferences = {
    ...prefs,
    lastCleanupAt: new Date(nowMs).toISOString(),
    lastCleanupFreedBytes: freedBytes,
    lastCleanupRemovedCount: deletedCount,
    nextCleanupAt: computeNextCleanupIso(nowMs),
  };
  await persistMediaCachePreferences(updatedPrefs);
  return { updatedPrefs, freedBytes, deletedCount };
}
