import { PerformanceMode, PreviewResolution } from '../types/editor';
import { memoryBudgetManager } from './memoryManager';

export type EffectivePerformanceTier = Exclude<PerformanceMode, 'auto'>;

export interface PerformanceBudget {
  tier: EffectivePerformanceTier;
  label: string;
  defaultPreviewRes: PreviewResolution;
  maxVideos: number;
  maxAudios: number;
  maxImages: number;
  maxHistory: number;
  uiSyncMs: number;
  maxThumbCache: number;
  chromaMaxDim: number;
  lookaheadSec: number;
  waveformBars: number;
  lowEffects: boolean;
}

export interface PerformanceSnapshot {
  mode: PerformanceMode;
  effectiveTier: EffectivePerformanceTier;
  deviceMemoryGB: number | null;
  hardwareConcurrency: number | null;
  basePreviewRes: PreviewResolution;
  effectivePreviewRes: PreviewResolution;
  adaptiveDownshifted: boolean;
  fps: number;
  avgFrameMs: number;
  droppedFrames: number;
  videoDecoders: number;
  audioDecoders: number;
  imageCacheCount: number;
  heapUsedMB: number | null;
  budget: PerformanceBudget;
}

const PREVIEW_LADDER: PreviewResolution[] = [144, 240, 360, 480, 720];

export const PERFORMANCE_BUDGETS: Record<EffectivePerformanceTier, PerformanceBudget> = {
  ultra_low: {
    tier: 'ultra_low',
    label: 'Ultra Low',
    defaultPreviewRes: 240,
    maxVideos: 2,
    maxAudios: 2,
    maxImages: 16,
    maxHistory: 20,
    uiSyncMs: 220, // ~4.5 Hz React UI sync during playback (video stays at full GPU FPS)
    maxThumbCache: 24,
    chromaMaxDim: 200,
    lookaheadSec: 0.8,
    waveformBars: 32,
    lowEffects: true,
  },
  low: {
    tier: 'low',
    label: 'Low',
    defaultPreviewRes: 360,
    maxVideos: 4,
    maxAudios: 4,
    maxImages: 36,
    maxHistory: 32,
    uiSyncMs: 160, // ~6 Hz React UI sync during playback (video stays at full GPU FPS)
    maxThumbCache: 48,
    chromaMaxDim: 320,
    lookaheadSec: 1.2,
    waveformBars: 56,
    lowEffects: true,
  },
  balanced: {
    tier: 'balanced',
    label: 'Balanced',
    defaultPreviewRes: 480,
    maxVideos: 8,
    maxAudios: 8,
    maxImages: 80,
    maxHistory: 40,
    uiSyncMs: 100, // ~10 Hz React UI sync during playback (video stays at full GPU FPS)
    maxThumbCache: 90,
    chromaMaxDim: 480,
    lookaheadSec: 1.5,
    waveformBars: 96,
    lowEffects: false,
  },
};

export function detectDeviceMemoryGB(): number | null {
  if (typeof navigator === 'undefined') return null;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return typeof mem === 'number' && Number.isFinite(mem) ? mem : null;
}

export function detectHardwareConcurrency(): number | null {
  if (typeof navigator === 'undefined') return null;
  const cores = navigator.hardwareConcurrency;
  return typeof cores === 'number' && Number.isFinite(cores) ? cores : null;
}

export function detectRecommendedTier(): EffectivePerformanceTier {
  const mem = detectDeviceMemoryGB();
  const cores = detectHardwareConcurrency();
  if (mem !== null) {
    if (mem <= 2) return 'ultra_low';
    if (mem <= 4) return 'low';
    return 'balanced';
  }
  if (cores !== null && cores <= 2) return 'ultra_low';
  if (cores !== null && cores <= 4) return 'low';
  return 'low';
}

function readHeapUsedMB(): number | null {
  if (typeof performance === 'undefined') return null;
  const mem = (
    performance as Performance & {
      memory?: { usedJSHeapSize?: number };
    }
  ).memory;
  if (!mem || typeof mem.usedJSHeapSize !== 'number') return null;
  return Math.round((mem.usedJSHeapSize / (1024 * 1024)) * 10) / 10;
}

type SnapshotListener = (snapshot: PerformanceSnapshot) => void;

class PerformanceManager {
  private mode: PerformanceMode = 'auto';
  private effectiveTier: EffectivePerformanceTier = detectRecommendedTier();
  private basePreviewRes: PreviewResolution = PERFORMANCE_BUDGETS[this.effectiveTier].defaultPreviewRes;
  private effectivePreviewRes: PreviewResolution = this.basePreviewRes;

  private frameMsSum = 0;
  private frameCount = 0;
  private windowDropped = 0;
  private totalDropped = 0;
  private lastWindowAt = 0;
  private smoothStreakWindows = 0;
  private overloadStreakWindows = 0;
  private lastFps = 0;
  private lastAvgMs = 0;

  private videoDecoders = 0;
  private audioDecoders = 0;
  private imageCacheCount = 0;

  private lastEmitAt = 0;
  private listeners = new Set<SnapshotListener>();

  setMode(mode: PerformanceMode): PerformanceBudget {
    this.mode = mode;
    const nextTier = mode === 'auto' ? detectRecommendedTier() : mode;
    if (nextTier !== this.effectiveTier) {
      this.effectiveTier = nextTier;
      this.smoothStreakWindows = 0;
      this.overloadStreakWindows = 0;
      this.emit(true);
    }
    return this.getBudget();
  }

  getMode(): PerformanceMode {
    return this.mode;
  }

  getBudget(): PerformanceBudget {
    const base = PERFORMANCE_BUDGETS[this.effectiveTier];
    const memPrefs = memoryBudgetManager.getPreferences();
    const alloc = memoryBudgetManager.getAllocation();
    const pressure = memoryBudgetManager.getPressure();

    // In Manual mode with healthy pressure, let user's budget scale caches up or down;
    // in Auto / Low Memory or under pressure, enforce protective upper bounds.
    if (memPrefs.mode === 'manual' && pressure !== 'high' && pressure !== 'critical') {
      return {
        ...base,
        maxVideos: alloc.maxVideoDecoders,
        maxAudios: alloc.maxAudioDecoders,
        maxImages: alloc.maxImageCache,
        maxHistory: alloc.maxHistory,
        maxThumbCache: alloc.maxThumbCache,
        waveformBars: alloc.waveformBars,
      };
    }

    return {
      ...base,
      maxVideos: Math.min(base.maxVideos, alloc.maxVideoDecoders),
      maxAudios: Math.min(base.maxAudios, alloc.maxAudioDecoders),
      maxImages: Math.min(base.maxImages, alloc.maxImageCache),
      maxHistory: Math.min(base.maxHistory, alloc.maxHistory),
      maxThumbCache: Math.min(base.maxThumbCache, alloc.maxThumbCache),
      waveformBars: Math.min(base.waveformBars, alloc.waveformBars),
    };
  }

  setBasePreviewRes(res: PreviewResolution): void {
    if (res === this.basePreviewRes) return;
    this.basePreviewRes = res;
    this.effectivePreviewRes = res;
    this.smoothStreakWindows = 0;
    this.overloadStreakWindows = 0;
    this.emit(true);
  }

  getEffectivePreviewRes(): PreviewResolution {
    return this.effectivePreviewRes;
  }

  setDecoderCounts(videos: number, audios: number, images: number): void {
    this.videoDecoders = videos;
    this.audioDecoders = audios;
    this.imageCacheCount = images;
  }

  resetPlaybackStats(): void {
    this.frameMsSum = 0;
    this.frameCount = 0;
    this.windowDropped = 0;
    this.lastWindowAt = typeof performance !== 'undefined' ? performance.now() : 0;
    this.overloadStreakWindows = 0;
    this.smoothStreakWindows = 0;
  }

  recordFrameRender(renderMs: number, skipped = false, targetFps = 30): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (this.lastWindowAt === 0) this.lastWindowAt = now;

    if (skipped) {
      this.windowDropped += 1;
      this.totalDropped += 1;
    } else {
      this.frameMsSum += renderMs;
      this.frameCount += 1;
    }

    const elapsed = now - this.lastWindowAt;
    if (elapsed >= 1000) {
      const avgMs = this.frameCount > 0 ? this.frameMsSum / this.frameCount : 0;
      const fps = this.frameCount > 0 ? (this.frameCount * 1000) / elapsed : 0;
      this.lastAvgMs = Math.round(avgMs * 10) / 10;
      this.lastFps = Math.round(fps);

      const frameBudgetMs = Math.max(18, 1000 / Math.max(15, targetFps));
      const dropRatio =
        this.frameCount + this.windowDropped > 0
          ? this.windowDropped / (this.frameCount + this.windowDropped)
          : 0;

      // Adaptive preview downshift / gradual recovery (never alters export resolution)
      const isOverloaded = avgMs > frameBudgetMs * 1.15 || dropRatio > 0.22;
      const isSmooth = avgMs > 0 && avgMs < frameBudgetMs * 0.55 && this.windowDropped === 0;

      if (isOverloaded) {
        this.overloadStreakWindows += 1;
        this.smoothStreakWindows = 0;
        if (this.overloadStreakWindows >= 2) {
          const idx = PREVIEW_LADDER.indexOf(this.effectivePreviewRes);
          if (idx > 0) {
            this.effectivePreviewRes = PREVIEW_LADDER[idx - 1];
          }
          this.overloadStreakWindows = 0;
        }
      } else if (isSmooth) {
        this.overloadStreakWindows = 0;
        this.smoothStreakWindows += 1;
        if (this.smoothStreakWindows >= 5 && this.effectivePreviewRes < this.basePreviewRes) {
          const idx = PREVIEW_LADDER.indexOf(this.effectivePreviewRes);
          const baseIdx = PREVIEW_LADDER.indexOf(this.basePreviewRes);
          if (idx >= 0 && idx < baseIdx) {
            this.effectivePreviewRes = PREVIEW_LADDER[idx + 1];
          }
          this.smoothStreakWindows = 0;
        }
      } else {
        this.overloadStreakWindows = 0;
        this.smoothStreakWindows = 0;
      }

      this.frameMsSum = 0;
      this.frameCount = 0;
      this.windowDropped = 0;
      this.lastWindowAt = now;
      this.emit(false);
    }
  }

  getSnapshot(): PerformanceSnapshot {
    return {
      mode: this.mode,
      effectiveTier: this.effectiveTier,
      deviceMemoryGB: detectDeviceMemoryGB(),
      hardwareConcurrency: detectHardwareConcurrency(),
      basePreviewRes: this.basePreviewRes,
      effectivePreviewRes: this.effectivePreviewRes,
      adaptiveDownshifted: this.effectivePreviewRes < this.basePreviewRes,
      fps: this.lastFps,
      avgFrameMs: this.lastAvgMs,
      droppedFrames: this.totalDropped,
      videoDecoders: this.videoDecoders,
      audioDecoders: this.audioDecoders,
      imageCacheCount: this.imageCacheCount,
      heapUsedMB: readHeapUsedMB(),
      budget: this.getBudget(),
    };
  }

  subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(force = false): void {
    if (this.listeners.size === 0) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!force && now - this.lastEmitAt < 900) return;
    this.lastEmitAt = now;
    const snap = this.getSnapshot();
    this.listeners.forEach((fn) => fn(snap));
  }
}

export const performanceManager = new PerformanceManager();
