import { ProjectData, TimelineClip } from '../types/editor';
import { renderFrame, MediaElementCache } from './renderer';
import { performanceManager } from './performanceManager';
import { memoryBudgetManager } from './memoryManager';

export interface RenderCacheStats {
  enabled: boolean;
  entryCount: number;
  maxBytes: number;
  usedBytes: number;
  hits: number;
  misses: number;
  invalidated: number;
  memoryPressure: 'low' | 'moderate' | 'high';
  segmentBucketSec: number;
}

interface CacheEntry {
  key: string;
  bucketIndex: number;
  clipIds: string[];
  canvas: HTMLCanvasElement;
  byteSize: number;
  lastUsed: number;
}

const MAX_MB_BY_TIER = {
  ultra_low: 8,
  low: 20,
  balanced: 48,
} as const;

const BUCKET_SEC_BY_TIER = {
  ultra_low: 0.2, // 5 cached composite frames/sec for ultra-low RAM
  low: 0.125, // 8 cached composite frames/sec for 4 GB laptops
  balanced: 0.083, // ~12 cached composite frames/sec
} as const;

function fnv1aHash(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function readMemoryPressure(): 'low' | 'moderate' | 'high' {
  if (typeof performance === 'undefined') return 'low';
  const mem = (
    performance as Performance & {
      memory?: { usedJSHeapSize?: number; jsHeapSizeLimit?: number };
    }
  ).memory;
  if (!mem || !mem.usedJSHeapSize || !mem.jsHeapSizeLimit) return 'low';
  const ratio = mem.usedJSHeapSize / mem.jsHeapSizeLimit;
  if (ratio >= 0.78) return 'high';
  if (ratio >= 0.58) return 'moderate';
  return 'low';
}

/**
 * Determines whether a timeline instant is "expensive" enough to benefit from
 * background render caching (chroma key, blur, color balance, transitions,
 * rounded corners, multi-layer compositing, or keyframed clips).
 */
export function isFrameExpensiveToRender(project: ProjectData, time: number): boolean {
  let visualCount = 0;
  for (let i = 0; i < project.clips.length; i++) {
    const c = project.clips[i];
    if (c.kind === 'audio') continue;
    if (time < c.startTime || time > c.startTime + c.duration) continue;
    visualCount++;
    if (visualCount >= 2) return true;
    if (c.effects.chromaKeyEnabled) return true;
    if (c.effects.blur > 0.2 || c.effects.vignette > 1 || Math.abs(c.effects.temperature) > 2 || Math.abs(c.effects.tint) > 2) {
      return true;
    }
    if (c.transitionIn.type !== 'none' || c.transitionOut.type !== 'none') return true;
    if ((c.transform.cornerRadius ?? 0) > 0.5 || c.transform.border?.enabled) return true;
    const kfKeys = Object.keys(c.keyframes);
    for (let k = 0; k < kfKeys.length; k++) {
      const list = c.keyframes[kfKeys[k] as keyof typeof c.keyframes];
      if (list && list.length >= 2) return true;
    }
  }
  return false;
}

function buildBucketSignature(
  project: ProjectData,
  time: number,
  width: number,
  height: number
): { key: string; clipIds: string[] } {
  const active: TimelineClip[] = [];
  for (let i = 0; i < project.clips.length; i++) {
    const c = project.clips[i];
    if (c.kind === 'audio') continue;
    if (time >= c.startTime && time <= c.startTime + c.duration) {
      active.push(c);
    }
  }
  const clipIds = active.map((c) => c.id);
  const parts: string[] = [
    `${width}x${height}`,
    project.settings.backgroundColor,
    project.settings.aspectRatio,
    time.toFixed(3),
  ];
  for (let i = 0; i < active.length; i++) {
    const c = active[i];
    parts.push(
      c.id,
      c.trackId,
      c.mediaId || '',
      c.startTime.toFixed(2),
      c.duration.toFixed(2),
      c.sourceStart.toFixed(2),
      c.speed.toFixed(2),
      c.reversed ? 'r' : 'f',
      c.freezeFrame ? 'z' : 'p',
      JSON.stringify(c.transform),
      JSON.stringify(c.effects),
      c.transitionIn.type,
      String(c.transitionIn.duration),
      c.transitionOut.type,
      String(c.transitionOut.duration),
      c.textStyle ? JSON.stringify(c.textStyle) : '',
      JSON.stringify(c.keyframes)
    );
  }
  return { key: `${width}x${height}_${fnv1aHash(parts.join('|'))}`, clipIds };
}

/**
 * Non-destructive, bounded LRU background render cache for expensive timeline frames.
 * Strictly capped by hardware RAM tier and auto-evicts under memory pressure.
 * Never alters original media or final export output.
 */
class BackgroundRenderCache {
  private enabled = true;
  private customMaxMB: number | null = null;
  private entries = new Map<string, CacheEntry>();
  private usedBytes = 0;
  private tick = 0;
  private hits = 0;
  private misses = 0;
  private invalidated = 0;

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.clear();
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setCustomMaxMB(mb: number | null): void {
    this.customMaxMB = mb !== null && Number.isFinite(mb) ? Math.max(4, Math.min(256, mb)) : null;
    this.enforceLimit();
  }

  getBucketSec(): number {
    return BUCKET_SEC_BY_TIER[performanceManager.getBudget().tier];
  }

  getMaxBytes(): number {
    const tierMB = MAX_MB_BY_TIER[performanceManager.getBudget().tier];
    const memAllocMB = memoryBudgetManager.getAllocation().renderCacheMaxMB;
    const baseMB =
      this.customMaxMB !== null
        ? Math.min(this.customMaxMB, memAllocMB, 256)
        : Math.min(tierMB, memAllocMB);
    const pressure = readMemoryPressure();
    const factor = pressure === 'high' ? 0.35 : pressure === 'moderate' ? 0.7 : 1;
    return Math.round(baseMB * factor * 1024 * 1024);
  }

  /** Evicts least-recently-used cached frames down to the specified fraction of current usage. */
  evictToRatio(keepRatio: number): number {
    const clamped = Math.max(0, Math.min(1, keepRatio));
    const targetBytes = Math.floor(this.usedBytes * clamped);
    const before = this.usedBytes;
    const sorted = Array.from(this.entries.values()).sort((a, b) => a.lastUsed - b.lastUsed);
    for (let i = 0; i < sorted.length && this.usedBytes > targetBytes; i++) {
      const e = sorted[i];
      e.canvas.width = 0;
      e.canvas.height = 0;
      this.usedBytes -= e.byteSize;
      this.entries.delete(e.key);
    }
    if (this.usedBytes < 0) this.usedBytes = 0;
    return Math.max(0, before - this.usedBytes);
  }

  enforceLimit(): void {
    const maxBytes = this.getMaxBytes();
    if (this.usedBytes <= maxBytes) return;
    const sorted = Array.from(this.entries.values()).sort((a, b) => a.lastUsed - b.lastUsed);
    for (let i = 0; i < sorted.length && this.usedBytes > maxBytes; i++) {
      const e = sorted[i];
      e.canvas.width = 0;
      e.canvas.height = 0;
      this.usedBytes -= e.byteSize;
      this.entries.delete(e.key);
    }
    if (this.usedBytes < 0) this.usedBytes = 0;
  }

  private getBucketTime(time: number): { bucketIndex: number; bucketTime: number } {
    const sec = this.getBucketSec();
    const idx = Math.max(0, Math.floor(time / sec));
    return { bucketIndex: idx, bucketTime: idx * sec };
  }

  lookup(
    project: ProjectData,
    time: number,
    width: number,
    height: number
  ): HTMLCanvasElement | null {
    if (!this.enabled) return null;
    const { bucketTime } = this.getBucketTime(time);
    const { key } = buildBucketSignature(project, bucketTime, width, height);
    const hit = this.entries.get(key);
    if (hit) {
      hit.lastUsed = ++this.tick;
      this.hits++;
      return hit.canvas;
    }
    this.misses++;
    return null;
  }

  /**
   * Renders a single expensive frame into the bounded cache if not already cached.
   * Only call when the editor is idle (never during active playback/scrub/export).
   */
  renderFrameIntoCache(
    project: ProjectData,
    time: number,
    width: number,
    height: number,
    mediaCache: MediaElementCache,
    chromaMaxDim: number
  ): boolean {
    if (!this.enabled) return false;
    const memAlloc = memoryBudgetManager.getAllocation();
    if (!memAlloc.allowBackgroundWork || readMemoryPressure() === 'high') {
      this.enforceLimit();
      return false;
    }
    if (!isFrameExpensiveToRender(project, time)) return false;

    const { bucketIndex, bucketTime } = this.getBucketTime(time);
    const { key, clipIds } = buildBucketSignature(project, bucketTime, width, height);
    if (this.entries.has(key)) return false;

    // Require active video elements to be decoded before caching (avoid caching blank frames)
    for (let i = 0; i < clipIds.length; i++) {
      const vid = mediaCache.videos.get(clipIds[i]);
      if (vid && vid.readyState < 2) return false;
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      canvas.width = 0;
      canvas.height = 0;
      return false;
    }
    renderFrame(ctx, project, bucketTime, width, height, mediaCache, {
      chromaMaxDim,
      lowPerfPlayback: true,
    });

    const byteSize = width * height * 4;
    this.entries.set(key, {
      key,
      bucketIndex,
      clipIds,
      canvas,
      byteSize,
      lastUsed: ++this.tick,
    });
    this.usedBytes += byteSize;
    this.enforceLimit();
    return true;
  }

  /** Invalidates only cached frames containing any of the edited clip IDs. */
  invalidateClips(clipIds: string[]): void {
    if (clipIds.length === 0 || this.entries.size === 0) return;
    const idSet = new Set(clipIds);
    const toRemove: string[] = [];
    this.entries.forEach((entry, key) => {
      for (let i = 0; i < entry.clipIds.length; i++) {
        if (idSet.has(entry.clipIds[i])) {
          toRemove.push(key);
          break;
        }
      }
    });
    for (let i = 0; i < toRemove.length; i++) {
      const entry = this.entries.get(toRemove[i]);
      if (entry) {
        entry.canvas.width = 0;
        entry.canvas.height = 0;
        this.usedBytes -= entry.byteSize;
        this.entries.delete(toRemove[i]);
        this.invalidated++;
      }
    }
    if (this.usedBytes < 0) this.usedBytes = 0;
  }

  clear(): number {
    const freed = this.usedBytes;
    this.entries.forEach((entry) => {
      entry.canvas.width = 0;
      entry.canvas.height = 0;
    });
    this.entries.clear();
    this.usedBytes = 0;
    return freed;
  }

  getStats(): RenderCacheStats {
    const memPressure = memoryBudgetManager.getPressure();
    const mappedPressure: 'low' | 'moderate' | 'high' =
      memPressure === 'critical' ? 'high' : memPressure;
    return {
      enabled: this.enabled,
      entryCount: this.entries.size,
      maxBytes: this.getMaxBytes(),
      usedBytes: this.usedBytes,
      hits: this.hits,
      misses: this.misses,
      invalidated: this.invalidated,
      memoryPressure: mappedPressure,
      segmentBucketSec: this.getBucketSec(),
    };
  }
}

export const backgroundRenderCache = new BackgroundRenderCache();
