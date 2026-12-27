import { MemoryMode, MemoryPreferences } from '../types/editor';
import {
  getSystemMemoryInfoNative,
  isTauriDesktop,
  loadAppSettingsNative,
  saveAppSettingsNative,
} from '../desktop/tauriBridge';

export type MemoryPressureLevel = 'low' | 'moderate' | 'high' | 'critical';

export type MemorySource = 'windows_api' | 'linux_proc' | 'browser_estimate' | 'unavailable';

export interface SystemMemorySnapshot {
  available: boolean;
  source: MemorySource;
  totalMB: number | null;
  availableMB: number | null;
  usedMB: number | null;
  memoryLoadPercent: number | null;
  processWorkingSetMB: number | null;
  processPrivateMB: number | null;
  heapUsedMB: number | null;
  heapLimitMB: number | null;
  updatedAt: string;
}

export interface MemorySliderBounds {
  totalMB: number;
  minReservedMB: number;
  maxReservedMB: number;
  recommendedReservedMB: number;
  stepMB: number;
  minCineBudgetMB: number;
}

export interface CacheAllocation {
  cineBudgetMB: number;
  effectiveBudgetMB: number;
  reservedForOtherMB: number;
  renderCacheMaxMB: number;
  renderCacheMaxBytes: number;
  maxVideoDecoders: number;
  maxAudioDecoders: number;
  maxImageCache: number;
  maxThumbCache: number;
  maxTextBitmapCache: number;
  maxCornerMaskCache: number;
  waveformSamples: number;
  waveformBars: number;
  maxWaveformDecodeBytes: number;
  maxProxyConcurrentJobs: number;
  allowBackgroundWork: boolean;
  maxHistory: number;
}

export interface ManagedCacheUsage {
  renderCacheBytes: number;
  renderCacheEntries: number;
  textBitmapBytes: number;
  textBitmapEntries: number;
  cornerMaskEntries: number;
  videoDecoders: number;
  audioDecoders: number;
  imageCacheEntries: number;
  proxyCacheBytes: number;
  totalMeasuredCacheBytes: number;
}

export interface MemoryManagerSnapshot {
  preferences: MemoryPreferences;
  system: SystemMemorySnapshot;
  bounds: MemorySliderBounds;
  allocation: CacheAllocation;
  pressure: MemoryPressureLevel;
  usage: ManagedCacheUsage;
  lastEvictionAt: string | null;
  lastEvictionReason: string | null;
  evictionCount: number;
}

export interface CacheUsageProvider {
  getRenderCache: () => { bytes: number; entries: number };
  getTextBitmapCache: () => { bytes: number; entries: number };
  getCornerMaskCount: () => number;
  getDecoderCounts: () => { videos: number; audios: number; images: number };
}

export type PressureEvictHandler = (
  pressure: MemoryPressureLevel,
  allocation: CacheAllocation,
  reason: string
) => void;

const STORAGE_KEY = 'cineeditor_memory_prefs_v1';
const POLL_INTERVAL_MS = 3500;
const EVICT_COOLDOWN_MS = 6000;

function roundMB(bytes: number | null | undefined): number | null {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return null;
  return Math.round((bytes / (1024 * 1024)) * 10) / 10;
}

function readJsHeap(): { usedMB: number | null; limitMB: number | null; ratio: number | null } {
  if (typeof performance === 'undefined') {
    return { usedMB: null, limitMB: null, ratio: null };
  }
  const mem = (
    performance as Performance & {
      memory?: { usedJSHeapSize?: number; jsHeapSizeLimit?: number };
    }
  ).memory;
  if (!mem || typeof mem.usedJSHeapSize !== 'number' || typeof mem.jsHeapSizeLimit !== 'number' || mem.jsHeapSizeLimit <= 0) {
    return { usedMB: null, limitMB: null, ratio: null };
  }
  return {
    usedMB: Math.round((mem.usedJSHeapSize / (1024 * 1024)) * 10) / 10,
    limitMB: Math.round((mem.jsHeapSizeLimit / (1024 * 1024)) * 10) / 10,
    ratio: mem.usedJSHeapSize / mem.jsHeapSizeLimit,
  };
}

function detectBrowserMemoryMB(): number {
  if (typeof navigator !== 'undefined') {
    const devMem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    if (typeof devMem === 'number' && Number.isFinite(devMem) && devMem > 0) {
      return Math.round(devMem * 1024);
    }
  }
  // Safe conservative assumption for unknown browsers (4 GB profile)
  return 4096;
}

/**
 * Computes sensible, non-inverting Premiere-style slider limits based on
 * total installed RAM. Never allows unsafe allocations.
 */
export function computeSliderBounds(totalRamMB: number): MemorySliderBounds {
  const totalMB = Math.max(1024, Math.round(totalRamMB));
  const minCineBudgetMB = totalMB <= 2560 ? 256 : totalMB <= 5120 ? 384 : 512;

  let baseMinReserve = 1024;
  let recommendedRatio = 0.72;
  let stepMB = 128;

  if (totalMB <= 2560) {
    // 2 GB RAM system: conservative budget, protect Windows
    baseMinReserve = 1024;
    recommendedRatio = 0.72;
    stepMB = 64;
  } else if (totalMB <= 5120) {
    // 4 GB RAM system (e.g. Intel Celeron N3150, 3.85 GB usable)
    baseMinReserve = 1536;
    recommendedRatio = 0.65;
    stepMB = 128;
  } else if (totalMB <= 10240) {
    // 8 GB RAM system
    baseMinReserve = 2048;
    recommendedRatio = 0.45;
    stepMB = 256;
  } else {
    // 16 GB+ RAM system
    baseMinReserve = 3072;
    recommendedRatio = 0.3;
    stepMB = 512;
  }

  const maxReservedMB = Math.max(256, totalMB - minCineBudgetMB);
  const minReservedMB = Math.min(baseMinReserve, Math.max(256, maxReservedMB - stepMB));
  const rawRec = Math.round((totalMB * recommendedRatio) / stepMB) * stepMB;
  const recommendedReservedMB = Math.max(minReservedMB, Math.min(maxReservedMB, rawRec));

  return {
    totalMB,
    minReservedMB,
    maxReservedMB,
    recommendedReservedMB,
    stepMB,
    minCineBudgetMB,
  };
}

export function getHardwareDefaultPreferences(totalRamMB: number): MemoryPreferences {
  const bounds = computeSliderBounds(totalRamMB);
  const mode: MemoryMode = totalRamMB <= 2560 ? 'low_memory' : 'auto';
  return {
    mode,
    reservedMB: bounds.recommendedReservedMB,
  };
}

export function validateMemoryPreferences(
  raw: Partial<MemoryPreferences> | null | undefined,
  totalRamMB: number
): MemoryPreferences {
  const defaults = getHardwareDefaultPreferences(totalRamMB);
  if (!raw || typeof raw !== 'object') return defaults;

  const mode: MemoryMode =
    raw.mode === 'auto' || raw.mode === 'manual' || raw.mode === 'low_memory'
      ? raw.mode
      : defaults.mode;

  const bounds = computeSliderBounds(totalRamMB);
  const numeric =
    typeof raw.reservedMB === 'number' && Number.isFinite(raw.reservedMB)
      ? Math.round(raw.reservedMB)
      : bounds.recommendedReservedMB;

  const reservedMB = Math.max(bounds.minReservedMB, Math.min(bounds.maxReservedMB, numeric));
  return { mode, reservedMB };
}

export function evaluateMemoryPressure(system: SystemMemorySnapshot): MemoryPressureLevel {
  let level: MemoryPressureLevel = 'low';
  const bump = (next: MemoryPressureLevel) => {
    const order: Record<MemoryPressureLevel, number> = {
      low: 0,
      moderate: 1,
      high: 2,
      critical: 3,
    };
    if (order[next] > order[level]) level = next;
  };

  if (system.memoryLoadPercent !== null) {
    if (system.memoryLoadPercent >= 90) bump('critical');
    else if (system.memoryLoadPercent >= 82) bump('high');
    else if (system.memoryLoadPercent >= 70) bump('moderate');
  }

  if (system.availableMB !== null) {
    if (system.availableMB <= 350) bump('critical');
    else if (system.availableMB <= 650) bump('high');
    else if (system.availableMB <= 1100) bump('moderate');
  }

  if (system.heapUsedMB !== null && system.heapLimitMB !== null && system.heapLimitMB > 0) {
    const ratio = system.heapUsedMB / system.heapLimitMB;
    if (ratio >= 0.88) bump('critical');
    else if (ratio >= 0.78) bump('high');
    else if (ratio >= 0.6) bump('moderate');
  }

  return level;
}

/**
 * Translates memory preferences + live system telemetry into real, bounded cache
 * and buffer allocations used by CineEditor's renderer, caches, and queues.
 *
 * NOTE: A memory budget controls CineEditor's own caches and workers — it does
 * NOT call VirtualLock or pre-allocate unused RAM.
 */
export function computeCacheAllocation(
  prefs: MemoryPreferences,
  system: SystemMemorySnapshot,
  pressure: MemoryPressureLevel,
  userRenderCacheCapMB?: number | null
): CacheAllocation {
  const totalMB = system.totalMB ?? detectBrowserMemoryMB();
  const bounds = computeSliderBounds(totalMB);
  const valid = validateMemoryPreferences(prefs, totalMB);

  let reservedForOtherMB = valid.reservedMB;
  let cineBudgetMB = Math.max(bounds.minCineBudgetMB, totalMB - reservedForOtherMB);

  if (valid.mode === 'auto') {
    reservedForOtherMB = bounds.recommendedReservedMB;
    cineBudgetMB = Math.max(bounds.minCineBudgetMB, totalMB - reservedForOtherMB);
  } else if (valid.mode === 'low_memory') {
    const lowCap = totalMB <= 2560 ? 320 : 512;
    cineBudgetMB = Math.min(cineBudgetMB, lowCap);
    reservedForOtherMB = Math.max(bounds.minReservedMB, totalMB - cineBudgetMB);
  }

  // Factor in live OS free RAM in Automatic mode (never allocate beyond what is genuinely free + working set)
  let effectiveBudgetMB = cineBudgetMB;
  if (valid.mode === 'auto' && system.availableMB !== null) {
    const procMB = system.processWorkingSetMB ?? system.heapUsedMB ?? 160;
    const safeFreeHeadroom = Math.max(bounds.minCineBudgetMB, system.availableMB - 384 + procMB);
    effectiveBudgetMB = Math.min(effectiveBudgetMB, Math.round(safeFreeHeadroom));
  }

  // Pressure scaling (applied protectively in all modes, hardest in auto/low_memory)
  const pressureFactor =
    pressure === 'critical'
      ? 0.25
      : pressure === 'high'
        ? 0.45
        : pressure === 'moderate'
          ? 0.72
          : 1;
  effectiveBudgetMB = Math.max(
    valid.mode === 'low_memory' ? 192 : Math.round(bounds.minCineBudgetMB * 0.6),
    Math.round(effectiveBudgetMB * pressureFactor)
  );

  // Map effective budget MB -> actual cache/decoder limits
  let renderCacheMaxMB = Math.round(Math.max(4, Math.min(256, effectiveBudgetMB * 0.04)));
  if (valid.mode === 'low_memory') renderCacheMaxMB = Math.min(renderCacheMaxMB, 8);
  if (typeof userRenderCacheCapMB === 'number' && Number.isFinite(userRenderCacheCapMB)) {
    renderCacheMaxMB = Math.max(4, Math.min(renderCacheMaxMB, Math.round(userRenderCacheCapMB)));
  }

  let maxVideoDecoders = effectiveBudgetMB < 640 ? 2 : effectiveBudgetMB < 1600 ? 4 : effectiveBudgetMB < 4500 ? 6 : 10;
  let maxAudioDecoders = effectiveBudgetMB < 640 ? 2 : effectiveBudgetMB < 1600 ? 4 : effectiveBudgetMB < 4500 ? 6 : 8;
  let maxImageCache = effectiveBudgetMB < 640 ? 14 : effectiveBudgetMB < 1600 ? 32 : effectiveBudgetMB < 4500 ? 64 : 110;
  let maxThumbCache = effectiveBudgetMB < 640 ? 18 : effectiveBudgetMB < 1600 ? 40 : effectiveBudgetMB < 4500 ? 72 : 120;
  let maxTextBitmapCache = effectiveBudgetMB < 640 ? 8 : effectiveBudgetMB < 1600 ? 16 : effectiveBudgetMB < 4500 ? 28 : 48;
  let maxCornerMaskCache = effectiveBudgetMB < 640 ? 24 : effectiveBudgetMB < 1600 ? 48 : effectiveBudgetMB < 4500 ? 80 : 128;
  let waveformSamples = effectiveBudgetMB < 640 ? 72 : effectiveBudgetMB < 1600 ? 120 : effectiveBudgetMB < 4500 ? 160 : 220;
  let waveformBars = effectiveBudgetMB < 640 ? 28 : effectiveBudgetMB < 1600 ? 48 : effectiveBudgetMB < 4500 ? 76 : 108;
  let maxWaveformDecodeBytes =
    effectiveBudgetMB < 640
      ? 16 * 1024 * 1024
      : effectiveBudgetMB < 1600
        ? 36 * 1024 * 1024
        : effectiveBudgetMB < 4500
          ? 60 * 1024 * 1024
          : 96 * 1024 * 1024;
  let maxHistory = effectiveBudgetMB < 640 ? 16 : effectiveBudgetMB < 1600 ? 28 : 40;

  if (valid.mode === 'low_memory') {
    maxVideoDecoders = Math.min(maxVideoDecoders, 2);
    maxAudioDecoders = Math.min(maxAudioDecoders, 2);
    maxImageCache = Math.min(maxImageCache, 14);
    maxThumbCache = Math.min(maxThumbCache, 20);
    maxTextBitmapCache = Math.min(maxTextBitmapCache, 8);
    maxCornerMaskCache = Math.min(maxCornerMaskCache, 24);
    waveformSamples = Math.min(waveformSamples, 80);
    waveformBars = Math.min(waveformBars, 32);
    maxWaveformDecodeBytes = Math.min(maxWaveformDecodeBytes, 20 * 1024 * 1024);
    maxHistory = Math.min(maxHistory, 18);
  }

  if (pressure === 'critical') {
    renderCacheMaxMB = Math.min(renderCacheMaxMB, 4);
    maxVideoDecoders = Math.min(maxVideoDecoders, 2);
    maxAudioDecoders = Math.min(maxAudioDecoders, 2);
    maxImageCache = Math.min(maxImageCache, 10);
    maxThumbCache = Math.min(maxThumbCache, 14);
    maxTextBitmapCache = Math.min(maxTextBitmapCache, 6);
    maxCornerMaskCache = Math.min(maxCornerMaskCache, 16);
    waveformBars = Math.min(waveformBars, 24);
  } else if (pressure === 'high') {
    renderCacheMaxMB = Math.min(renderCacheMaxMB, 6);
    maxVideoDecoders = Math.min(maxVideoDecoders, 3);
    maxTextBitmapCache = Math.min(maxTextBitmapCache, 10);
  }

  const allowBackgroundWork =
    valid.mode !== 'low_memory' && pressure !== 'high' && pressure !== 'critical';
  const maxProxyConcurrentJobs =
    pressure === 'high' || pressure === 'critical'
      ? 0
      : valid.mode === 'low_memory' || effectiveBudgetMB < 3000
        ? 1
        : 2;

  return {
    cineBudgetMB,
    effectiveBudgetMB,
    reservedForOtherMB,
    renderCacheMaxMB,
    renderCacheMaxBytes: renderCacheMaxMB * 1024 * 1024,
    maxVideoDecoders,
    maxAudioDecoders,
    maxImageCache,
    maxThumbCache,
    maxTextBitmapCache,
    maxCornerMaskCache,
    waveformSamples,
    waveformBars,
    maxWaveformDecodeBytes,
    maxProxyConcurrentJobs,
    allowBackgroundWork,
    maxHistory,
  };
}

export function loadMemoryPreferencesLocal(): MemoryPreferences | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<MemoryPreferences>;
    return validateMemoryPreferences(parsed, detectBrowserMemoryMB());
  } catch {
    return null;
  }
}

export function saveMemoryPreferencesLocal(prefs: MemoryPreferences): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

export async function loadPersistedMemoryPreferences(
  knownTotalMB?: number
): Promise<MemoryPreferences> {
  const fallbackTotal = knownTotalMB ?? detectBrowserMemoryMB();
  if (isTauriDesktop()) {
    try {
      const raw = await loadAppSettingsNative();
      if (raw) {
        const obj = JSON.parse(raw) as { memory?: Partial<MemoryPreferences> };
        if (obj?.memory) {
          return validateMemoryPreferences(obj.memory, fallbackTotal);
        }
      }
    } catch {
      // fall through to localStorage
    }
  }
  const local = loadMemoryPreferencesLocal();
  return local ? validateMemoryPreferences(local, fallbackTotal) : getHardwareDefaultPreferences(fallbackTotal);
}

export async function persistMemoryPreferences(prefs: MemoryPreferences): Promise<void> {
  saveMemoryPreferencesLocal(prefs);
  if (!isTauriDesktop()) return;
  try {
    let existing: Record<string, unknown> = {};
    const raw = await loadAppSettingsNative();
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') existing = parsed as Record<string, unknown>;
    }
    existing.memory = prefs;
    await saveAppSettingsNative(JSON.stringify(existing));
  } catch {
    // keep localStorage copy intact
  }
}

type MemoryListener = (snapshot: MemoryManagerSnapshot) => void;

class MemoryBudgetManager {
  private preferences: MemoryPreferences;
  private system: SystemMemorySnapshot;
  private proxyCacheBytes = 0;
  private userRenderCacheCapMB: number | null = null;
  private usageProvider: CacheUsageProvider | null = null;
  private evictHandler: PressureEvictHandler | null = null;
  private listeners = new Set<MemoryListener>();
  private pollTimer: number | null = null;
  private lastEvictAtMs = 0;
  private lastEvictionAt: string | null = null;
  private lastEvictionReason: string | null = null;
  private evictionCount = 0;
  private pollInFlight = false;

  constructor() {
    const initialTotal = detectBrowserMemoryMB();
    const saved = loadMemoryPreferencesLocal();
    this.preferences = saved
      ? validateMemoryPreferences(saved, initialTotal)
      : getHardwareDefaultPreferences(initialTotal);
    const heap = readJsHeap();
    this.system = {
      available: typeof navigator !== 'undefined' && typeof (navigator as Navigator & { deviceMemory?: number }).deviceMemory === 'number',
      source: typeof navigator !== 'undefined' && typeof (navigator as Navigator & { deviceMemory?: number }).deviceMemory === 'number'
        ? 'browser_estimate'
        : 'unavailable',
      totalMB: initialTotal,
      availableMB: null,
      usedMB: null,
      memoryLoadPercent: null,
      processWorkingSetMB: null,
      processPrivateMB: null,
      heapUsedMB: heap.usedMB,
      heapLimitMB: heap.limitMB,
      updatedAt: new Date().toISOString(),
    };
  }

  setCacheUsageProvider(provider: CacheUsageProvider): void {
    this.usageProvider = provider;
  }

  setPressureEvictHandler(handler: PressureEvictHandler | null): void {
    this.evictHandler = handler;
  }

  setProxyCacheBytes(bytes: number): void {
    if (Number.isFinite(bytes) && bytes >= 0) {
      this.proxyCacheBytes = bytes;
    }
  }

  setUserRenderCacheCapMB(mb: number | null): void {
    this.userRenderCacheCapMB =
      mb !== null && Number.isFinite(mb) ? Math.max(4, Math.min(256, mb)) : null;
    this.emit();
  }

  getPreferences(): MemoryPreferences {
    return this.preferences;
  }

  getSystemSnapshot(): SystemMemorySnapshot {
    return this.system;
  }

  getPressure(): MemoryPressureLevel {
    return evaluateMemoryPressure(this.system);
  }

  getBounds(): MemorySliderBounds {
    return computeSliderBounds(this.system.totalMB ?? detectBrowserMemoryMB());
  }

  getAllocation(): CacheAllocation {
    return computeCacheAllocation(
      this.preferences,
      this.system,
      this.getPressure(),
      this.userRenderCacheCapMB
    );
  }

  getManagedCacheUsage(): ManagedCacheUsage {
    const render = this.usageProvider?.getRenderCache() ?? { bytes: 0, entries: 0 };
    const text = this.usageProvider?.getTextBitmapCache() ?? { bytes: 0, entries: 0 };
    const cornerMaskEntries = this.usageProvider?.getCornerMaskCount() ?? 0;
    const dec = this.usageProvider?.getDecoderCounts() ?? { videos: 0, audios: 0, images: 0 };
    return {
      renderCacheBytes: render.bytes,
      renderCacheEntries: render.entries,
      textBitmapBytes: text.bytes,
      textBitmapEntries: text.entries,
      cornerMaskEntries,
      videoDecoders: dec.videos,
      audioDecoders: dec.audios,
      imageCacheEntries: dec.images,
      proxyCacheBytes: this.proxyCacheBytes,
      totalMeasuredCacheBytes: render.bytes + text.bytes + this.proxyCacheBytes,
    };
  }

  getSnapshot(): MemoryManagerSnapshot {
    const pressure = this.getPressure();
    const bounds = this.getBounds();
    const allocation = computeCacheAllocation(
      this.preferences,
      this.system,
      pressure,
      this.userRenderCacheCapMB
    );
    return {
      preferences: this.preferences,
      system: this.system,
      bounds,
      allocation,
      pressure,
      usage: this.getManagedCacheUsage(),
      lastEvictionAt: this.lastEvictionAt,
      lastEvictionReason: this.lastEvictionReason,
      evictionCount: this.evictionCount,
    };
  }

  applyPreferences(next: Partial<MemoryPreferences>, persist = true): MemoryPreferences {
    const total = this.system.totalMB ?? detectBrowserMemoryMB();
    const validated = validateMemoryPreferences({ ...this.preferences, ...next }, total);
    this.preferences = validated;
    if (persist) {
      void persistMemoryPreferences(validated);
    }
    const pressure = this.getPressure();
    const allocation = this.getAllocation();
    if (validated.mode === 'low_memory' && this.evictHandler) {
      this.triggerEviction(pressure, allocation, 'Low Memory mode enabled', true);
    }
    this.emit();
    return validated;
  }

  restoreDefaults(): MemoryPreferences {
    const total = this.system.totalMB ?? detectBrowserMemoryMB();
    const defaults = getHardwareDefaultPreferences(total);
    this.preferences = defaults;
    void persistMemoryPreferences(defaults);
    this.emit();
    return defaults;
  }

  async refreshSystemMemory(): Promise<SystemMemorySnapshot> {
    if (this.pollInFlight) return this.system;
    this.pollInFlight = true;
    try {
      const heap = readJsHeap();
      const native = await getSystemMemoryInfoNative();
      if (native && native.available && native.totalBytes > 0) {
        this.system = {
          available: true,
          source: native.source,
          totalMB: roundMB(native.totalBytes),
          availableMB: roundMB(native.availableBytes),
          usedMB: roundMB(native.usedBytes),
          memoryLoadPercent: Math.max(0, Math.min(100, native.memoryLoadPercent)),
          processWorkingSetMB: roundMB(native.processWorkingSetBytes),
          processPrivateMB: roundMB(native.processPrivateBytes),
          heapUsedMB: heap.usedMB,
          heapLimitMB: heap.limitMB,
          updatedAt: new Date().toISOString(),
        };
      } else {
        const estTotal = detectBrowserMemoryMB();
        const hasDeviceMem =
          typeof navigator !== 'undefined' &&
          typeof (navigator as Navigator & { deviceMemory?: number }).deviceMemory === 'number';
        this.system = {
          available: hasDeviceMem,
          source: hasDeviceMem ? 'browser_estimate' : 'unavailable',
          totalMB: estTotal,
          availableMB: null,
          usedMB: null,
          memoryLoadPercent:
            heap.ratio !== null ? Math.round(heap.ratio * 100) : null,
          processWorkingSetMB: null,
          processPrivateMB: null,
          heapUsedMB: heap.usedMB,
          heapLimitMB: heap.limitMB,
          updatedAt: new Date().toISOString(),
        };
      }

      // Clamp manual reservedMB if real OS total RAM differs from initial browser estimate
      if (this.system.totalMB !== null) {
        this.preferences = validateMemoryPreferences(this.preferences, this.system.totalMB);
      }

      const pressure = this.getPressure();
      if (pressure === 'high' || pressure === 'critical') {
        const reason =
          pressure === 'critical'
            ? 'Critical system memory pressure'
            : 'High system memory pressure';
        this.triggerEviction(pressure, this.getAllocation(), reason, false);
      }

      this.emit();
      return this.system;
    } finally {
      this.pollInFlight = false;
    }
  }

  triggerEviction(
    pressure: MemoryPressureLevel,
    allocation: CacheAllocation,
    reason: string,
    force = false
  ): void {
    const now = Date.now();
    if (!force && now - this.lastEvictAtMs < EVICT_COOLDOWN_MS) return;
    this.lastEvictAtMs = now;
    this.lastEvictionAt = new Date().toISOString();
    this.lastEvictionReason = reason;
    this.evictionCount += 1;
    this.evictHandler?.(pressure, allocation, reason);
  }

  startMonitoring(): void {
    if (this.pollTimer !== null || typeof window === 'undefined') return;
    void this.refreshSystemMemory();
    this.pollTimer = window.setInterval(() => {
      void this.refreshSystemMemory();
    }, POLL_INTERVAL_MS);
  }

  stopMonitoring(): void {
    if (this.pollTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  subscribe(listener: MemoryListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    if (this.listeners.size === 0) return;
    const snap = this.getSnapshot();
    this.listeners.forEach((fn) => fn(snap));
  }
}

export const memoryBudgetManager = new MemoryBudgetManager();
