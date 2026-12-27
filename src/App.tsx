import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AspectRatio,
  ClipEffects,
  ClipTransform,
  CropAspectPreset,
  EasingType,
  EditorSettings,
  GuideSettings,
  KeyframeProperty,
  MediaAsset,
  PerformanceMode,
  PreviewResolution,
  PreviewToolMode,
  ProjectData,
  ProxyPlaybackMode,
  TextStyle,
  TimelineClip,
  TrackKind,
  TransitionType,
  createDefaultProject,
  defaultEffects,
  defaultGuides,
  defaultTextStyle,
  defaultTransform,
} from './types/editor';
import { clamp, uid } from './utils/format';
import { parseSubtitleFile } from './engine/subtitleEngine';
import { replaceFontInProject } from './engine/fontManager';
import { TitleCardTemplate } from './data/typographyPresets';
import { createColorMatteAsset, importMediaFile, importMediaFromPath } from './engine/mediaEngine';
import {
  computeClipEffectiveAudioVolume,
  computeClipSourceTime,
  createMediaElementCache,
  disposeMediaElementCache,
  evictInactiveDecoders,
  getOrCreateAudioElement,
  getOrCreateVideoElement,
  releaseClipDecoder,
} from './engine/renderer';
import { performanceManager } from './engine/performanceManager';
import { backgroundRenderCache } from './engine/renderCache';
import {
  loadPersistedMemoryPreferences,
  memoryBudgetManager,
} from './engine/memoryManager';
import {
  AUTO_CLEANUP_INTERVAL_MS,
  MediaCacheRuntimeContext,
  loadPersistedMediaCachePreferences,
  runAutoCacheCleanup,
} from './engine/mediaCacheManager';
import {
  getTextBitmapCacheStats,
  setTextBitmapCacheLimit,
  trimTextBitmapCache,
} from './engine/textRenderer';
import {
  getCornerMaskCacheSize,
  setCornerMaskCacheLimit,
  trimCornerMaskCache,
} from './engine/cornerMask';
import { getDimensionsForAspect } from './utils/format';
import { getProjectDuration } from './engine/exportEngine';
import { ANIMATION_PRESETS, evaluateTransform, upsertKeyframe } from './engine/keyframes';
import {
  clearAutosave,
  clearAutosaveDesktop,
  loadAutosave,
  loadAutosaveDesktop,
  openProjectDesktop,
  parseProjectJson,
  readProjectDesktopFromPath,
  saveAutosave,
  saveAutosaveDesktop,
  saveProjectDesktop,
  saveProjectToFile,
} from './engine/projectStorage';
import {
  clearRenderCacheDirNative,
  getLaunchProjectFile,
  isTauriDesktop,
  pickMediaFilesNative,
  revokeObjectUrlSafe,
  setWindowTitleNative,
  toggleFullscreenNative,
} from './desktop/tauriBridge';
import { TopBar } from './components/TopBar';
import { MediaPanel } from './components/MediaPanel';
import { PreviewPanel } from './components/PreviewPanel';
import { InspectorPanel } from './components/InspectorPanel';
import { TimelinePanel } from './components/TimelinePanel';
import { CropRect, fitCropRectToAspect } from './components/CropOverlay';
import { DirectTransformUpdate } from './components/PreviewSelectionOverlay';

// Lazy-load large studio modals & drawers so cold startup stays fast on 2–4 GB Celeron PCs
const KeyframeDrawer = lazy(() =>
  import('./components/KeyframeDrawer').then((m) => ({ default: m.KeyframeDrawer }))
);
const ExportModal = lazy(() =>
  import('./components/ExportModal').then((m) => ({ default: m.ExportModal }))
);
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
const DesktopKitModal = lazy(() =>
  import('./components/DesktopKitModal').then((m) => ({ default: m.DesktopKitModal }))
);
const RelinkModal = lazy(() =>
  import('./components/RelinkModal').then((m) => ({ default: m.RelinkModal }))
);
const ProxyManagerModal = lazy(() =>
  import('./components/ProxyManagerModal').then((m) => ({ default: m.ProxyManagerModal }))
);
const FrameExtractorModal = lazy(() =>
  import('./components/FrameExtractorModal').then((m) => ({ default: m.FrameExtractorModal }))
);
const ThumbnailMakerModal = lazy(() =>
  import('./components/ThumbnailMakerModal').then((m) => ({ default: m.ThumbnailMakerModal }))
);
import {
  buildMediaAssetFromCapturedFrame,
  CapturedFrameItem,
  MAX_CAPTURED_FRAMES_MEMORY,
} from './engine/frameExtractor';
import {
  clearUnusedProxies,
  deleteProxyBlob,
  enforceCacheLimit,
  loadProxyBlob,
} from './engine/proxyCache';
import { estimateProxyBenefit, generateProxyVideo } from './engine/proxyEngine';

const MAX_HISTORY = 40;

function cloneProject(p: ProjectData): ProjectData {
  return {
    ...p,
    folders: p.folders.map((f) => ({ ...f })),
    media: p.media.map((m) => ({ ...m, proxy: m.proxy ? { ...m.proxy } : undefined })),
    tracks: p.tracks.map((t) => ({ ...t })),
    clips: p.clips.map((c) => ({
      ...c,
      transform: { ...c.transform },
      effects: { ...c.effects },
      transitionIn: { ...c.transitionIn },
      transitionOut: { ...c.transitionOut },
      keyframes: Object.fromEntries(
        Object.entries(c.keyframes).map(([k, arr]) => [k, arr ? arr.map((kf) => ({ ...kf, bezier: kf.bezier ? [...kf.bezier] as [number, number, number, number] : undefined })) : []])
      ),
      disabledAnimationProps: c.disabledAnimationProps ? [...c.disabledAnimationProps] : undefined,
      armedAnimationProps: c.armedAnimationProps ? [...c.armedAnimationProps] : undefined,
      textStyle: c.textStyle
        ? {
            ...c.textStyle,
            wordTimings: c.textStyle.wordTimings ? c.textStyle.wordTimings.map((wt) => ({ ...wt })) : undefined,
          }
        : undefined,
      colorGradient: c.colorGradient ? { ...c.colorGradient } : undefined,
    })),
    markers: p.markers.map((m) => ({ ...m })),
    settings: {
      ...p.settings,
      guides: p.settings.guides ? { ...p.settings.guides } : undefined,
      proxy: { ...p.settings.proxy },
    },
  };
}

function preserveLiveProxyState(restored: ProjectData, current: ProjectData): ProjectData {
  const currentMap = new Map(current.media.map((m) => [m.id, m.proxy]));
  return {
    ...restored,
    media: restored.media.map((m) => {
      const liveProxy = currentMap.get(m.id);
      return liveProxy ? { ...m, proxy: liveProxy } : m;
    }),
  };
}

export default function App() {
  const [project, setProject] = useState<ProjectData>(() => createDefaultProject());
  const [historyPast, setHistoryPast] = useState<ProjectData[]>([]);
  const [historyFuture, setHistoryFuture] = useState<ProjectData[]>([]);
  const [unsaved, setUnsaved] = useState(false);

  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [selectedClipIds, setSelectedClipIds] = useState<string[]>([]);
  const [selectionSource, setSelectionSource] = useState<'preview' | 'timeline' | null>(null);
  const [selectionRevision, setSelectionRevision] = useState(0);
  const [previewTool, setPreviewTool] = useState<PreviewToolMode>('select');
  const [autoKfEnabled, setAutoKfEnabled] = useState(true);
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [masterVolume, setMasterVolume] = useState(1);
  const [masterMuted, setMasterMuted] = useState(false);
  const [zoomPxPerSec, setZoomPxPerSec] = useState(48);
  const [cropMode, setCropMode] = useState(false);
  const [keyframeDrawerOpen, setKeyframeDrawerOpen] = useState(false);
  const preCropSnapshotRef = useRef<{ clipId: string; transform: ClipTransform } | null>(null);
  const clipboardClipRef = useRef<TimelineClip | null>(null);

  // Resizable studio panes
  const [mediaWidth, setMediaWidth] = useState(290);
  const [inspectorWidth, setInspectorWidth] = useState(318);
  const [timelineHeight, setTimelineHeight] = useState(268);

  // Modals & notifications
  const [exportOpen, setExportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<
    'general' | 'performance' | 'memory' | 'media_cache' | 'cache_management' | 'proxy'
  >('general');
  const [proxyManagerOpen, setProxyManagerOpen] = useState(false);
  const [proxyQueuePaused, setProxyQueuePaused] = useState(false);
  const [proxyPromptAssetIds, setProxyPromptAssetIds] = useState<string[]>([]);
  const [desktopKitOpen, setDesktopKitOpen] = useState(false);
  const [relinkOpen, setRelinkOpen] = useState(false);
  const [frameExtractorOpen, setFrameExtractorOpen] = useState(false);
  const [frameExtractorMediaId, setFrameExtractorMediaId] = useState<string | null>(null);
  const [thumbnailMakerOpen, setThumbnailMakerOpen] = useState(false);
  const [thumbnailInitialFrame, setThumbnailInitialFrame] = useState<CapturedFrameItem | null>(null);
  const [capturedFrames, setCapturedFrames] = useState<CapturedFrameItem[]>([]);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [recoveryCandidate, setRecoveryCandidate] = useState<ProjectData | null>(() =>
    isTauriDesktop() ? null : loadAutosave()
  );

  const [effectivePreviewRes, setEffectivePreviewRes] = useState<PreviewResolution>(
    () => project.settings.previewResolution
  );
  const [chromaMaxDim, setChromaMaxDim] = useState<number>(
    () => performanceManager.getBudget().chromaMaxDim
  );
  const maxHistoryRef = useRef<number>(performanceManager.getBudget().maxHistory);
  const lastUserActivityRef = useRef<number>(0);

  const projectFileInputRef = useRef<HTMLInputElement>(null);
  const globalImportInputRef = useRef<HTMLInputElement>(null);
  const currentProjectPathRef = useRef<string | null>(null);
  const mediaCacheRef = useRef(createMediaElementCache());
  const projectRef = useRef(project);
  projectRef.current = project;
  const playTimeRef = useRef(currentTime);
  if (!isPlaying) {
    playTimeRef.current = currentTime;
  }
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const exportOpenRef = useRef(exportOpen);
  exportOpenRef.current = exportOpen;
  const protectedVideosRef = useRef(new Set<string>());
  const protectedAudiosRef = useRef(new Set<string>());
  const protectedImagesRef = useRef(new Set<string>());
  const proxyQueuePausedRef = useRef(proxyQueuePaused);
  proxyQueuePausedRef.current = proxyQueuePaused;
  const proxyAbortMapRef = useRef(new Map<string, AbortController>());
  const proxyQueueRef = useRef<string[]>([]);
  const activeProxyJobsRef = useRef(new Set<string>());
  const proxyHeightOverrideRef = useRef(new Map<string, number>());
  const proxyPumpTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);
  const masterVolRef = useRef(masterVolume);
  masterVolRef.current = masterVolume;
  const masterMuteRef = useRef(masterMuted);
  masterMuteRef.current = masterMuted;
  const toastTimerRef = useRef<number | null>(null);
  const lastClipSeekAtRef = useRef<Map<string, number>>(new Map());
  const lastEvictAtRef = useRef<number>(0);
  const lastActiveSigRef = useRef<string>('');
  const playbackWaitingRef = useRef<boolean>(false);

  // Reusable lookup maps updated only when media or tracks change (never per frame)
  const mediaMapRef = useRef<Map<string, MediaAsset>>(new Map());
  useEffect(() => {
    const map = new Map<string, MediaAsset>();
    for (let i = 0; i < project.media.length; i++) {
      map.set(project.media[i].id, project.media[i]);
    }
    mediaMapRef.current = map;
  }, [project.media]);

  const trackMapRef = useRef<Map<string, ProjectData['tracks'][number]>>(new Map());
  const anySoloRef = useRef(false);
  useEffect(() => {
    const map = new Map<string, ProjectData['tracks'][number]>();
    let solo = false;
    for (let i = 0; i < project.tracks.length; i++) {
      const t = project.tracks[i];
      map.set(t.id, t);
      if (t.solo) solo = true;
    }
    trackMapRef.current = map;
    anySoloRef.current = solo;
  }, [project.tracks]);

  // Sync performanceManager with project settings and subscribe to adaptive budget updates (<=1 Hz)
  useEffect(() => {
    const budget = performanceManager.setMode(project.settings.performanceMode ?? 'auto');
    maxHistoryRef.current = budget.maxHistory;
    setChromaMaxDim(budget.chromaMaxDim);
  }, [project.settings.performanceMode]);

  useEffect(() => {
    performanceManager.setBasePreviewRes(project.settings.previewResolution);
    setEffectivePreviewRes(project.settings.previewResolution);
  }, [project.settings.previewResolution]);

  useEffect(() => {
    return performanceManager.subscribe((snap) => {
      maxHistoryRef.current = snap.budget.maxHistory;
      setChromaMaxDim((prev) => (prev === snap.budget.chromaMaxDim ? prev : snap.budget.chromaMaxDim));
      setEffectivePreviewRes((prev) =>
        prev === snap.effectivePreviewRes ? prev : snap.effectivePreviewRes
      );
    });
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  // Sync non-destructive background render cache settings
  useEffect(() => {
    backgroundRenderCache.setEnabled(project.settings.renderCacheEnabled ?? true);
    backgroundRenderCache.setCustomMaxMB(project.settings.renderCacheMaxMB ?? null);
    memoryBudgetManager.setUserRenderCacheCapMB(project.settings.renderCacheMaxMB ?? null);
  }, [project.settings.renderCacheEnabled, project.settings.renderCacheMaxMB]);

  // Wire Premiere-style memory budget manager to all real caches, decoders, and background tasks
  useEffect(() => {
    memoryBudgetManager.setCacheUsageProvider({
      getRenderCache: () => {
        const s = backgroundRenderCache.getStats();
        return { bytes: s.usedBytes, entries: s.entryCount };
      },
      getTextBitmapCache: () => {
        const s = getTextBitmapCacheStats();
        return { bytes: s.approxBytes, entries: s.count };
      },
      getCornerMaskCount: () => getCornerMaskCacheSize(),
      getDecoderCounts: () => ({
        videos: mediaCacheRef.current.videos.size,
        audios: mediaCacheRef.current.audios.size,
        images: mediaCacheRef.current.images.size,
      }),
    });

    memoryBudgetManager.setPressureEvictHandler((pressure, alloc, reason) => {
      // 1. Reduce text bitmap and corner mask caches
      setTextBitmapCacheLimit(alloc.maxTextBitmapCache);
      trimTextBitmapCache(
        pressure === 'critical'
          ? Math.min(4, alloc.maxTextBitmapCache)
          : Math.min(alloc.maxTextBitmapCache, 10)
      );
      setCornerMaskCacheLimit(alloc.maxCornerMaskCache);
      trimCornerMaskCache(
        pressure === 'critical'
          ? Math.min(12, alloc.maxCornerMaskCache)
          : Math.min(alloc.maxCornerMaskCache, 28)
      );

      // 2. Evict unused cached composite frames (preserve project & original media)
      if (pressure === 'critical') {
        backgroundRenderCache.evictToRatio(0);
      } else {
        backgroundRenderCache.evictToRatio(0.3);
      }

      // 3. Evict inactive media decoders while keeping active playhead clips resident
      const t = playTimeRef.current;
      const proj = projectRef.current;
      const protectedV = new Set<string>();
      const protectedA = new Set<string>();
      const protectedI = new Set<string>();
      for (let i = 0; i < proj.clips.length; i++) {
        const c = proj.clips[i];
        if (t >= c.startTime - 0.1 && t <= c.startTime + c.duration + 0.1) {
          if (c.kind === 'video') protectedV.add(c.id);
          else if (c.kind === 'audio') protectedA.add(c.id);
          else if (c.kind === 'image' && c.mediaId) protectedI.add(c.mediaId);
        }
      }
      evictInactiveDecoders(
        mediaCacheRef.current,
        protectedV,
        protectedA,
        protectedI,
        alloc.maxVideoDecoders,
        alloc.maxAudioDecoders,
        alloc.maxImageCache
      );
      performanceManager.setDecoderCounts(
        mediaCacheRef.current.videos.size,
        mediaCacheRef.current.audios.size,
        mediaCacheRef.current.images.size
      );

      // 4. Trim undo history only on critical pressure (never drops unsaved current project state)
      maxHistoryRef.current = alloc.maxHistory;
      if (pressure === 'critical') {
        setHistoryPast((prev) => (prev.length > alloc.maxHistory ? prev.slice(-alloc.maxHistory) : prev));
      }

      // 5. Update UI status cleanly
      performanceManager.emit(true);
      if (pressure === 'high' || pressure === 'critical') {
        showToast(`${reason}: freed unused caches to keep editing smooth`);
      }
    });

    const unsubscribe = memoryBudgetManager.subscribe((snap) => {
      setTextBitmapCacheLimit(snap.allocation.maxTextBitmapCache);
      setCornerMaskCacheLimit(snap.allocation.maxCornerMaskCache);
      maxHistoryRef.current = snap.allocation.maxHistory;
      backgroundRenderCache.enforceLimit();
      if (!snap.allocation.allowBackgroundWork) {
        backgroundRenderCache.evictToRatio(0.5);
      }
    });

    void (async () => {
      const sys = await memoryBudgetManager.refreshSystemMemory();
      const restored = await loadPersistedMemoryPreferences(sys.totalMB ?? undefined);
      memoryBudgetManager.applyPreferences(restored, false);
    })();

    memoryBudgetManager.startMonitoring();

    return () => {
      unsubscribe();
      memoryBudgetManager.setPressureEvictHandler(null);
      memoryBudgetManager.stopMonitoring();
    };
  }, [showToast]);

  // Idle-only background render cache slice — pauses immediately during playback, export, crop, or memory pressure
  useEffect(() => {
    if (
      isPlaying ||
      exportOpen ||
      cropMode ||
      project.settings.renderCacheEnabled === false ||
      !memoryBudgetManager.getAllocation().allowBackgroundWork
    ) {
      return;
    }
    let cancelled = false;
    let stepOffset = 0;
    let timeoutId: number | null = null;
    let idleId: number | null = null;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    const scheduleNext = () => {
      if (cancelled) return;
      const runSlice = () => {
        if (cancelled) return;
        const proj = projectRef.current;
        if (proj.clips.length === 0) return;
        const bucketSec = backgroundRenderCache.getBucketSec();
        const maxSteps = Math.max(4, Math.round(3 / bucketSec));
        if (stepOffset > maxSteps) return;
        const targetTime = playTimeRef.current + stepOffset * bucketSec;
        stepOffset += 1;
        const quality = proj.settings.previewQuality ?? 'balanced';
        const cap = quality === 'performance' ? 360 : quality === 'balanced' ? 480 : 720;
        const renderRes = Math.min(effectivePreviewRes, cap) as PreviewResolution;
        const dims = getDimensionsForAspect(proj.settings.aspectRatio, renderRes);
        backgroundRenderCache.renderFrameIntoCache(
          proj,
          targetTime,
          dims.width,
          dims.height,
          mediaCacheRef.current,
          chromaMaxDim
        );
        if (!cancelled && stepOffset <= maxSteps) {
          scheduleNext();
        }
      };

      if (typeof win.requestIdleCallback === 'function') {
        idleId = win.requestIdleCallback(runSlice, { timeout: 300 });
      } else {
        timeoutId = window.setTimeout(runSlice, 220);
      }
    };

    timeoutId = window.setTimeout(scheduleNext, 350);
    return () => {
      cancelled = true;
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      if (idleId !== null && typeof win.cancelIdleCallback === 'function') {
        win.cancelIdleCallback(idleId);
      }
    };
  }, [
    isPlaying,
    exportOpen,
    cropMode,
    project,
    currentTime,
    effectivePreviewRes,
    chromaMaxDim,
  ]);

  const totalDuration = useMemo(() => getProjectDuration(project), [project]);
  const selectedClip = useMemo(
    () => project.clips.find((c) => c.id === selectedClipId) || null,
    [project.clips, selectedClipId]
  );

  // Live active/protected paths & category counts for safe Media Cache operations
  const cacheRuntimeContext = useMemo<MediaCacheRuntimeContext>(() => {
    const activePaths: string[] = [];
    const protectedMediaPaths: string[] = [];
    const activeProxyCacheKeys = new Set<string>();
    let thumbnailCount = 0;
    let waveformCount = 0;
    for (let i = 0; i < project.media.length; i++) {
      const m = project.media[i];
      if (m.sourcePath) protectedMediaPaths.push(m.sourcePath);
      if (m.proxy?.cacheKey) activeProxyCacheKeys.add(m.proxy.cacheKey);
      if (m.proxy?.storageLocation && !m.proxy.storageLocation.startsWith('IndexedDB://')) {
        activePaths.push(m.proxy.storageLocation);
      }
      if (m.thumbnailUrl) thumbnailCount++;
      if (m.waveform && m.waveform.length > 0) waveformCount++;
    }
    return {
      activePaths,
      protectedMediaPaths,
      activeProxyCacheKeys,
      thumbnailCount,
      waveformCount,
      metadataCount: project.media.length,
      decodedFrameCount:
        mediaCacheRef.current.videos.size +
        mediaCacheRef.current.audios.size +
        mediaCacheRef.current.images.size,
    };
  }, [project.media]);
  const cacheRuntimeCtxRef = useRef(cacheRuntimeContext);
  cacheRuntimeCtxRef.current = cacheRuntimeContext;

  // Idle-only automatic media cache cleanup (delayed 20s after startup, every 6h)
  useEffect(() => {
    const attemptAutoCleanup = async () => {
      if (isPlayingRef.current || exportOpenRef.current) return;
      if (memoryBudgetManager.getPressure() === 'high' || memoryBudgetManager.getPressure() === 'critical') {
        return;
      }
      const prefs = await loadPersistedMediaCachePreferences();
      if (!prefs.cleanupByAgeEnabled && !prefs.cleanupBySizeEnabled) return;
      await runAutoCacheCleanup(prefs, cacheRuntimeCtxRef.current);
    };
    const startupTimer = window.setTimeout(() => {
      void attemptAutoCleanup();
    }, 20_000);
    const interval = window.setInterval(() => {
      void attemptAutoCleanup();
    }, AUTO_CLEANUP_INTERVAL_MS);
    return () => {
      window.clearTimeout(startupTimer);
      window.clearInterval(interval);
    };
  }, []);

  const proxyGeneratingPct = useMemo(() => {
    const active = project.media.find((m) => m.proxy?.status === 'generating');
    if (!active?.proxy) return null;
    return Math.round((active.proxy.progress || 0) * 100);
  }, [project.media]);

  // Dispose media cache, proxy controllers & object URLs on unmount
  useEffect(() => {
    isMountedRef.current = true;
    const cache = mediaCacheRef.current;
    const abortMap = proxyAbortMapRef.current;
    return () => {
      isMountedRef.current = false;
      if (proxyPumpTimerRef.current) window.clearTimeout(proxyPumpTimerRef.current);
      abortMap.forEach((ctrl) => ctrl.abort());
      abortMap.clear();
      proxyQueueRef.current = [];
      disposeMediaElementCache(cache);
      projectRef.current.media.forEach((m) => {
        revokeObjectUrlSafe(m.objectUrl);
        revokeObjectUrlSafe(m.proxy?.objectUrl);
      });
    };
  }, []);

  // Rehydrate cached proxies from IndexedDB for media assets with matching source fingerprints
  const rehydrateCachedProxies = useCallback(async (mediaList: MediaAsset[]) => {
    const candidates = mediaList.filter(
      (m) => m.kind === 'video' && !m.missing && m.proxy?.cacheKey && !m.proxy?.objectUrl
    );
    if (candidates.length === 0) return;

    let restoredCount = 0;
    const updates = new Map<string, Partial<NonNullable<MediaAsset['proxy']>>>();

    for (const asset of candidates) {
      const cacheKey = asset.proxy?.cacheKey;
      if (!cacheKey) continue;
      const entry = await loadProxyBlob(cacheKey);
      if (!isMountedRef.current) return;
      if (!entry?.blob) {
        updates.set(asset.id, { status: 'missing', objectUrl: undefined });
        continue;
      }
      if (
        asset.proxy?.sourceFingerprint &&
        entry.sourceFingerprint !== asset.proxy.sourceFingerprint
      ) {
        updates.set(asset.id, { status: 'missing', objectUrl: undefined });
        continue;
      }
      const objectUrl = URL.createObjectURL(entry.blob);
      updates.set(asset.id, {
        status: 'ready',
        objectUrl,
        width: entry.width,
        height: entry.height,
        codec: entry.codec,
        fileSize: entry.fileSize,
        progress: 1,
        error: undefined,
      });
      restoredCount++;
    }

    if (updates.size > 0 && isMountedRef.current) {
      setProject((prev) => ({
        ...prev,
        media: prev.media.map((m) => {
          const patch = updates.get(m.id);
          if (!patch) return m;
          return {
            ...m,
            proxy: m.proxy ? { ...m.proxy, ...patch } : undefined,
          };
        }),
      }));
      if (restoredCount > 0) {
        showToast(`Reconnected ${restoredCount} cached prox${restoredCount > 1 ? 'ies' : 'y'}`);
      }
    }
  }, [showToast]);

  // Low-RAM sequential proxy generation queue runner
  const pumpProxyQueue = useCallback(() => {
    if (!isMountedRef.current) return;
    if (proxyPumpTimerRef.current) {
      window.clearTimeout(proxyPumpTimerRef.current);
      proxyPumpTimerRef.current = null;
    }

    const pxSettings = projectRef.current.settings.proxy;
    const memAlloc = memoryBudgetManager.getAllocation();
    const pausedByApp =
      proxyQueuePausedRef.current ||
      !memAlloc.allowBackgroundWork ||
      memAlloc.maxProxyConcurrentJobs <= 0 ||
      (pxSettings.pauseDuringPlayback && isPlayingRef.current) ||
      (pxSettings.pauseDuringExport && exportOpenRef.current);

    if (pausedByApp) {
      if (proxyQueueRef.current.length > 0) {
        proxyPumpTimerRef.current = window.setTimeout(pumpProxyQueue, 500);
      }
      return;
    }

    const maxJobs = clamp(
      Math.min(pxSettings.maxConcurrentJobs || 1, memAlloc.maxProxyConcurrentJobs),
      1,
      2
    );
    while (activeProxyJobsRef.current.size < maxJobs && proxyQueueRef.current.length > 0) {
      const nextId = proxyQueueRef.current.shift()!;
      if (activeProxyJobsRef.current.has(nextId)) continue;

      const asset = projectRef.current.media.find((m) => m.id === nextId);
      if (!asset || asset.kind !== 'video' || asset.missing || !asset.objectUrl) {
        continue;
      }

      const previousProxy = asset.proxy ? { ...asset.proxy } : undefined;
      const targetHeight = proxyHeightOverrideRef.current.get(nextId) || pxSettings.resolution || 360;
      proxyHeightOverrideRef.current.delete(nextId);

      const controller = new AbortController();
      proxyAbortMapRef.current.set(nextId, controller);
      activeProxyJobsRef.current.add(nextId);

      setProject((prev) => ({
        ...prev,
        media: prev.media.map((m) =>
          m.id === nextId
            ? {
                ...m,
                proxy: {
                  ...m.proxy,
                  status: 'generating',
                  progress: 0,
                  error: undefined,
                },
              }
            : m
        ),
      }));

      let lastPct = -1;
      generateProxyVideo(
        asset,
        {
          targetHeight,
          codec: pxSettings.codec,
          storageLocation: pxSettings.storageLocation,
          shouldPause: () => {
            const cur = projectRef.current.settings.proxy;
            const curMem = memoryBudgetManager.getAllocation();
            const recentlyActive = Date.now() - lastUserActivityRef.current < 1500;
            return (
              proxyQueuePausedRef.current ||
              !curMem.allowBackgroundWork ||
              curMem.maxProxyConcurrentJobs <= 0 ||
              recentlyActive ||
              (cur.pauseDuringPlayback && isPlayingRef.current) ||
              (cur.pauseDuringExport && exportOpenRef.current)
            );
          },
        },
        (pct) => {
          if (!isMountedRef.current) return;
          if (pct < 1 && pct - lastPct < 0.025) return;
          lastPct = pct;
          setProject((prev) => ({
            ...prev,
            media: prev.media.map((m) =>
              m.id === nextId && m.proxy?.status === 'generating'
                ? { ...m, proxy: { ...m.proxy, progress: pct } }
                : m
            ),
          }));
        },
        controller.signal
      )
        .then(async (result) => {
          if (!isMountedRef.current) {
            URL.revokeObjectURL(result.objectUrl);
            return;
          }
          if (previousProxy?.objectUrl && previousProxy.objectUrl !== result.objectUrl) {
            URL.revokeObjectURL(previousProxy.objectUrl);
          }
          setProject((prev) => ({
            ...prev,
            media: prev.media.map((m) =>
              m.id === nextId
                ? {
                    ...m,
                    proxy: {
                      status: 'ready',
                      cacheKey: result.cacheKey,
                      sourceFingerprint: result.sourceFingerprint,
                      objectUrl: result.objectUrl,
                      width: result.width,
                      height: result.height,
                      codec: result.codec,
                      fileSize: result.fileSize,
                      storageLocation: result.storageLocation,
                      progress: 1,
                      error: undefined,
                      createdAt: new Date().toISOString(),
                    },
                  }
                : m
            ),
          }));
          setUnsaved(true);
          showToast(`Proxy ready for "${asset.name}" (${result.height}p)`);

          if (projectRef.current.settings.proxy.autoCleanup) {
            const protectedKeys = new Set<string>();
            projectRef.current.media.forEach((m) => {
              if (m.proxy?.cacheKey) protectedKeys.add(m.proxy.cacheKey);
            });
            protectedKeys.add(result.cacheKey);
            await enforceCacheLimit(projectRef.current.settings.proxy.maxCacheMB, protectedKeys);
          }
        })
        .catch((err) => {
          if (!isMountedRef.current) return;
          const aborted = controller.signal.aborted;
          const message = err instanceof Error ? err.message : 'Proxy generation failed.';
          setProject((prev) => ({
            ...prev,
            media: prev.media.map((m) => {
              if (m.id !== nextId) return m;
              if (aborted) {
                return {
                  ...m,
                  proxy:
                    previousProxy?.status === 'ready' && previousProxy.objectUrl
                      ? previousProxy
                      : { status: 'not_generated', progress: 0 },
                };
              }
              return {
                ...m,
                proxy: {
                  ...m.proxy,
                  status: 'failed',
                  progress: 0,
                  error: message,
                },
              };
            }),
          }));
          if (!aborted) showToast(`Proxy failed for "${asset.name}"`);
        })
        .finally(() => {
          proxyAbortMapRef.current.delete(nextId);
          activeProxyJobsRef.current.delete(nextId);
          if (isMountedRef.current) {
            pumpProxyQueue();
          }
        });
    }
  }, [showToast]);

  const enqueueProxyGeneration = useCallback(
    (mediaId: string, heightOverride?: number) => {
      const asset = projectRef.current.media.find((m) => m.id === mediaId);
      if (!asset || asset.kind !== 'video') {
        showToast('Proxies apply to video clips only');
        return;
      }
      if (asset.missing || !asset.objectUrl) {
        showToast('Relink missing original media first');
        return;
      }
      if (heightOverride) proxyHeightOverrideRef.current.set(mediaId, heightOverride);
      if (activeProxyJobsRef.current.has(mediaId)) return;
      if (!proxyQueueRef.current.includes(mediaId)) {
        proxyQueueRef.current.push(mediaId);
      }
      setProject((prev) => ({
        ...prev,
        media: prev.media.map((m) =>
          m.id === mediaId
            ? {
                ...m,
                proxy: {
                  ...m.proxy,
                  status: 'queued',
                  progress: 0,
                  error: undefined,
                },
              }
            : m
        ),
      }));
      pumpProxyQueue();
    },
    [pumpProxyQueue, showToast]
  );

  const handleCancelProxy = useCallback((mediaId: string) => {
    const qIdx = proxyQueueRef.current.indexOf(mediaId);
    if (qIdx >= 0) {
      proxyQueueRef.current.splice(qIdx, 1);
      proxyHeightOverrideRef.current.delete(mediaId);
      setProject((prev) => ({
        ...prev,
        media: prev.media.map((m) =>
          m.id === mediaId && m.proxy?.status === 'queued'
            ? {
                ...m,
                proxy:
                  m.proxy.cacheKey && m.proxy.objectUrl
                    ? { ...m.proxy, status: 'ready' }
                    : { status: 'not_generated', progress: 0 },
              }
            : m
        ),
      }));
      return;
    }
    const ctrl = proxyAbortMapRef.current.get(mediaId);
    if (ctrl) ctrl.abort();
  }, []);

  const handleDeleteProxy = useCallback(
    async (mediaId: string) => {
      const target = projectRef.current.media.find((m) => m.id === mediaId);
      if (!target) return;
      const cacheKey = target.proxy?.cacheKey;
      if (target.proxy?.objectUrl) URL.revokeObjectURL(target.proxy.objectUrl);
      if (cacheKey) await deleteProxyBlob(cacheKey);
      setProject((prev) => ({
        ...prev,
        media: prev.media.map((m) =>
          m.id === mediaId ? { ...m, proxy: { status: 'not_generated' } } : m
        ),
      }));
      setUnsaved(true);
      showToast('Deleted cached proxy (original untouched)');
    },
    [showToast]
  );

  const handleGenerateAllMissingProxies = useCallback(() => {
    const missing = projectRef.current.media.filter(
      (m) =>
        m.kind === 'video' &&
        !m.missing &&
        (!m.proxy ||
          m.proxy.status === 'not_generated' ||
          m.proxy.status === 'missing' ||
          m.proxy.status === 'failed')
    );
    if (missing.length === 0) return;
    missing.forEach((m) => enqueueProxyGeneration(m.id));
    showToast(`Queued ${missing.length} prox${missing.length > 1 ? 'ies' : 'y'}`);
  }, [enqueueProxyGeneration, showToast]);

  const handleClearUnusedProxies = useCallback(async () => {
    const activeKeys = new Set<string>();
    projectRef.current.media.forEach((m) => {
      if (m.proxy?.cacheKey) activeKeys.add(m.proxy.cacheKey);
    });
    const freedBytes = await clearUnusedProxies(activeKeys);
    const mb = (freedBytes / (1024 * 1024)).toFixed(1);
    showToast(freedBytes > 0 ? `Cleared ${mb} MB of unused cache` : 'No unused proxy cache found');
  }, [showToast]);

  // Kick queue back into action when pausing toggles off
  useEffect(() => {
    if (!proxyQueuePaused && !isPlaying && !exportOpen && proxyQueueRef.current.length > 0) {
      pumpProxyQueue();
    }
  }, [proxyQueuePaused, isPlaying, exportOpen, pumpProxyQueue]);

  // Autosave interval (skipped during active playback to prevent main-thread hitches)
  useEffect(() => {
    if (!unsaved) return;
    const ms = Math.max(8, project.settings.autosaveSeconds) * 1000;
    const timer = window.setInterval(() => {
      if (isPlayingRef.current) return;
      if (isTauriDesktop()) {
        void saveAutosaveDesktop(projectRef.current);
      } else {
        saveAutosave(projectRef.current);
      }
    }, ms);
    return () => window.clearInterval(timer);
  }, [unsaved, project.settings.autosaveSeconds]);

  // Sync native Windows window title with project name and dirty indicator
  useEffect(() => {
    if (!isTauriDesktop()) return;
    void setWindowTitleNative(`CineEditor — ${project.name}${unsaved ? ' *' : ''}`);
  }, [project.name, unsaved]);

  // On desktop launch: open associated .cineproj CLI arg if present, else check native autosave
  useEffect(() => {
    if (!isTauriDesktop()) return;
    let cancelled = false;
    (async () => {
      const launchPath = await getLaunchProjectFile();
      if (cancelled) return;
      if (launchPath) {
        try {
          const loaded = await readProjectDesktopFromPath(launchPath);
          if (cancelled) return;
          currentProjectPathRef.current = launchPath;
          disposeMediaElementCache(mediaCacheRef.current);
          setProject(loaded);
          setHistoryPast([]);
          setHistoryFuture([]);
          setSelectedClipId(null);
          setCurrentTime(0);
          setUnsaved(false);
          if (loaded.media.some((m) => m.missing)) setRelinkOpen(true);
          showToast(`Opened "${loaded.name}"`);
          return;
        } catch (err) {
          setImportError(err instanceof Error ? err.message : 'Could not open launch project.');
        }
      }
      const nativeAuto = await loadAutosaveDesktop();
      if (!cancelled && nativeAuto) {
        setRecoveryCandidate(nativeAuto);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [showToast]);

  // History helper (uses dynamic budget.maxHistory to cap RAM on low-end PCs)
  const commitChange = useCallback(
    (updater: (prev: ProjectData) => ProjectData, recordHistory = true) => {
      lastUserActivityRef.current = Date.now();
      setProject((prev) => {
        if (recordHistory) {
          const cap = Math.max(10, maxHistoryRef.current || MAX_HISTORY);
          setHistoryPast((past) => [...past.slice(-(cap - 1)), cloneProject(prev)]);
          setHistoryFuture([]);
        }
        return updater(prev);
      });
      setUnsaved(true);
    },
    []
  );

  const beginHistoryBatch = useCallback(() => {
    lastUserActivityRef.current = Date.now();
    const cap = Math.max(10, maxHistoryRef.current || MAX_HISTORY);
    setHistoryPast((past) => [...past.slice(-(cap - 1)), cloneProject(projectRef.current)]);
    setHistoryFuture([]);
    setUnsaved(true);
  }, []);

  const handleUndo = useCallback(() => {
    const cap = Math.max(10, maxHistoryRef.current || MAX_HISTORY);
    setHistoryPast((past) => {
      if (past.length === 0) return past;
      const previous = past[past.length - 1];
      setHistoryFuture((fut) => [cloneProject(projectRef.current), ...fut.slice(0, cap - 1)]);
      setProject(preserveLiveProxyState(previous, projectRef.current));
      setUnsaved(true);
      showToast('Undid last action');
      return past.slice(0, -1);
    });
  }, [showToast]);

  const handleRedo = useCallback(() => {
    const cap = Math.max(10, maxHistoryRef.current || MAX_HISTORY);
    setHistoryFuture((fut) => {
      if (fut.length === 0) return fut;
      const next = fut[0];
      setHistoryPast((past) => [...past.slice(-(cap - 1)), cloneProject(projectRef.current)]);
      setProject(preserveLiveProxyState(next, projectRef.current));
      setUnsaved(true);
      showToast('Redid action');
      return fut.slice(1);
    });
  }, [showToast]);

  // Sync active + lookahead HTML5 decoders only (strict LRU eviction enforces RAM budget)
  // Uses seeking guards + per-clip seek cooldowns so low-end decoders never get stuck in seek storms.
  const syncMediaElementsAt = useCallback((time: number, playing: boolean, forceSync = false) => {
    const p = projectRef.current;
    const cache = mediaCacheRef.current;
    const mediaMap = mediaMapRef.current;
    const trackMap = trackMapRef.current;
    const anySolo = anySoloRef.current;
    const budget = performanceManager.getBudget();
    const playbackMode: ProxyPlaybackMode = p.settings.proxy?.playbackMode ?? 'auto';
    const lookahead = budget.lookaheadSec;
    const now = performance.now();

    const protectedVideos = protectedVideosRef.current;
    const protectedAudios = protectedAudiosRef.current;
    const protectedImages = protectedImagesRef.current;
    protectedVideos.clear();
    protectedAudios.clear();
    protectedImages.clear();
    let activeWaiting = false;
    let activeSig = '';

    const clips = p.clips;
    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i];
      if (!clip.mediaId || clip.kind === 'color' || clip.kind === 'text') continue;

      const isActive = time >= clip.startTime && time <= clip.startTime + clip.duration;
      const isUpcoming = !isActive && clip.startTime > time && clip.startTime - time <= lookahead;

      if (clip.kind === 'image') {
        if (isActive || isUpcoming) protectedImages.add(clip.mediaId);
        continue;
      }

      if (!isActive && !isUpcoming) {
        // Never instantiate decoders for inactive distant clips; just pause if already cached
        const existing =
          clip.kind === 'video' ? cache.videos.get(clip.id) : cache.audios.get(clip.id);
        if (existing && !existing.paused) existing.pause();
        continue;
      }

      const asset = mediaMap.get(clip.mediaId);
      const track = trackMap.get(clip.trackId);
      if (!asset || !track || asset.missing) continue;

      if (clip.kind === 'video') protectedVideos.add(clip.id);
      else protectedAudios.add(clip.id);
      if (isActive) activeSig += clip.id + ',';

      const preloadMode = isActive ? 'auto' : 'metadata';
      const el =
        clip.kind === 'video'
          ? getOrCreateVideoElement(cache, clip.id, asset, playbackMode, false, preloadMode)
          : getOrCreateAudioElement(cache, clip.id, asset, preloadMode);
      if (!el) continue;

      if (isActive) {
        const localTime = clamp(time - clip.startTime, 0, clip.duration);
        const targetSource = computeClipSourceTime(clip, localTime);
        const drift = Math.abs(el.currentTime - targetSource);
        const targetRate = clamp(clip.speed, 0.25, 4);

        if (playing && !clip.reversed && !clip.freezeFrame) {
          // Only hold playhead for primary video track buffering — secondary overlays never stall main video
          if (clip.kind === 'video' && track.kind === 'video' && (el.seeking || el.readyState < 2)) {
            activeWaiting = true;
          }

          // Only issue corrective seek when NOT already seeking, drift is large, and cooldown elapsed
          const lastSeek = lastClipSeekAtRef.current.get(clip.id) ?? 0;
          const needsSeek = forceSync ? drift > 0.08 : drift > 0.45;
          if (!el.seeking && needsSeek && (forceSync || now - lastSeek >= 400)) {
            try {
              el.currentTime = targetSource;
              lastClipSeekAtRef.current.set(clip.id, now);
            } catch {
              // ignore before metadata ready
            }
          }
        } else if (!el.seeking || forceSync) {
          if (drift > 0.02 || forceSync) {
            const lastSeek = lastClipSeekAtRef.current.get(clip.id) ?? 0;
            if (!playing || forceSync || now - lastSeek >= 120) {
              try {
                el.currentTime = targetSource;
                lastClipSeekAtRef.current.set(clip.id, now);
              } catch {
                // ignore before metadata ready
              }
            }
          }
        }

        // Only mutate DOM media setters when values actually differ (prevents main-thread churn)
        if (Math.abs(el.playbackRate - targetRate) > 0.005) {
          el.playbackRate = targetRate;
        }
        const vol = computeClipEffectiveAudioVolume(
          clip,
          track,
          localTime,
          anySolo,
          masterVolRef.current,
          masterMuteRef.current
        );
        if (Math.abs(el.volume - vol) > 0.008) {
          el.volume = vol;
        }
        const shouldMute = vol <= 0.001;
        if (el.muted !== shouldMute) {
          el.muted = shouldMute;
        }

        if (playing && !clip.reversed && !clip.freezeFrame) {
          if (el.paused && !el.seeking && el.readyState >= 1) {
            el.play().catch(() => undefined);
          }
        } else if (!el.paused) {
          el.pause();
        }
      } else if (!el.paused) {
        el.pause();
      }
    }

    playbackWaitingRef.current = activeWaiting;

    // Only run LRU eviction & decoder reporting when active set changes or every ~500ms
    const sigChanged = activeSig !== lastActiveSigRef.current;
    if (sigChanged || forceSync || !playing || now - lastEvictAtRef.current >= 500) {
      lastActiveSigRef.current = activeSig;
      lastEvictAtRef.current = now;
      evictInactiveDecoders(
        cache,
        protectedVideos,
        protectedAudios,
        protectedImages,
        budget.maxVideos,
        budget.maxAudios,
        budget.maxImages
      );
      performanceManager.setDecoderCounts(
        cache.videos.size,
        cache.audios.size,
        cache.images.size
      );
    }
  }, []);

  // Playback rAF loop — updates playTimeRef cleanly, holds gently when decoders buffer, throttles React UI sync
  useEffect(() => {
    if (!isPlaying) {
      playbackWaitingRef.current = false;
      syncMediaElementsAt(playTimeRef.current, false, true);
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();
    let lastUiSyncTs = 0;
    let lastMediaSyncTs = lastTs;
    let waitStartTs = 0;

    // Initial sync on play start
    syncMediaElementsAt(playTimeRef.current, true, true);

    const step = (now: number) => {
      const dt = Math.min(0.08, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;
      const duration = getProjectDuration(projectRef.current);
      if (duration <= 0.01) {
        setIsPlaying(false);
        return;
      }

      // Hold playhead briefly if an active video decoder is still seeking/buffering (max 1.2s stall guard)
      let advanceDt = dt;
      if (playbackWaitingRef.current) {
        if (waitStartTs === 0) waitStartTs = now;
        if (now - waitStartTs < 1200) {
          advanceDt = 0;
        }
      } else {
        waitStartTs = 0;
      }

      let nextTime = playTimeRef.current + advanceDt;
      if (nextTime >= duration) {
        playTimeRef.current = 0;
        setCurrentTime(0);
        setIsPlaying(false);
        syncMediaElementsAt(0, false, true);
        return;
      }
      if (advanceDt > 0) {
        playTimeRef.current = nextTime;
      }
      // Throttle steady-state DOM media polling to ~12.5 Hz (or immediately while waiting on seek/buffer)
      if (playbackWaitingRef.current || now - lastMediaSyncTs >= 80) {
        lastMediaSyncTs = now;
        syncMediaElementsAt(playTimeRef.current, true, false);
      }

      const uiSyncMs = performanceManager.getBudget().uiSyncMs;
      if (advanceDt > 0 && now - lastUiSyncTs >= uiSyncMs) {
        lastUiSyncTs = now;
        setCurrentTime(playTimeRef.current);
      }
      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, syncMediaElementsAt]);

  const handleSeek = useCallback(
    (time: number) => {
      lastUserActivityRef.current = Date.now();
      const safe = Math.max(0, time);
      playTimeRef.current = safe;
      setCurrentTime(safe);
      syncMediaElementsAt(safe, isPlayingRef.current, true);
    },
    [syncMediaElementsAt]
  );

  const handleTogglePlay = useCallback(() => {
    if (getProjectDuration(projectRef.current) <= 0.01) return;
    setIsPlaying((prev) => {
      const next = !prev;
      if (next && playTimeRef.current >= getProjectDuration(projectRef.current) - 0.05) {
        playTimeRef.current = 0;
        setCurrentTime(0);
      }
      return next;
    });
  }, []);

  const handleStepFrame = useCallback(
    (direction: -1 | 1) => {
      setIsPlaying(false);
      const step = 1 / Math.max(12, projectRef.current.settings.fps);
      handleSeek(Math.max(0, playTimeRef.current + direction * step));
    },
    [handleSeek]
  );

  // Import local files
  const handleImportFiles = useCallback(
    async (files: FileList | File[]) => {
      setImportError(null);
      setImporting(true);
      const list = Array.from(files);
      const imported: MediaAsset[] = [];
      const errors: string[] = [];

      for (const file of list) {
        try {
          const asset = await importMediaFile(
            file,
            activeFolderId,
            Math.min(
              projectRef.current.settings.waveformSamples,
              memoryBudgetManager.getAllocation().waveformSamples
            )
          );
          imported.push(asset);
        } catch (err) {
          errors.push(err instanceof Error ? err.message : `Failed to import ${file.name}`);
        }
      }

      if (imported.length > 0) {
        commitChange((prev) => {
          const nextMedia = [...prev.media, ...imported];
          // Auto-place the first imported video on an empty timeline for frictionless start
          const nextClips = [...prev.clips];
          if (prev.clips.length === 0) {
            const first = imported[0];
            const targetTrack =
              first.kind === 'audio'
                ? prev.tracks.find((t) => t.kind === 'audio')
                : prev.tracks.find((t) => t.kind === 'video');
            if (targetTrack) {
              nextClips.push({
                id: uid('clip'),
                trackId: targetTrack.id,
                mediaId: first.id,
                kind: first.kind,
                name: first.name,
                startTime: 0,
                duration: first.duration,
                sourceStart: 0,
                sourceDuration: first.duration,
                speed: 1,
                reversed: false,
                freezeFrame: false,
                volume: 1,
                pan: 0,
                muted: false,
                fadeIn: 0,
                fadeOut: 0,
                transform: defaultTransform(),
                effects: defaultEffects(),
                transitionIn: { type: 'none', duration: 0.6 },
                transitionOut: { type: 'none', duration: 0.6 },
                keyframes: {},
                color: first.color,
              });
            }
          }
          return { ...prev, media: nextMedia, clips: nextClips };
        });
        showToast(`Imported ${imported.length} file${imported.length > 1 ? 's' : ''}`);

        // Trigger automatic proxy generation or non-blocking recommendation banner
        const pxCfg = projectRef.current.settings.proxy;
        const recommendedIds = imported
          .filter((asset) => asset.kind === 'video' && estimateProxyBenefit(asset).recommended)
          .map((asset) => asset.id);
        if (recommendedIds.length > 0) {
          if (pxCfg.autoGenerate) {
            window.setTimeout(() => {
              recommendedIds.forEach((id) => enqueueProxyGeneration(id));
            }, 80);
          } else if (pxCfg.promptOnHighRes) {
            setProxyPromptAssetIds((prev) => Array.from(new Set([...prev, ...recommendedIds])));
          }
        }
      }
      if (errors.length > 0) {
        setImportError(errors[0]);
      }
      setImporting(false);
    },
    [activeFolderId, commitChange, enqueueProxyGeneration, showToast]
  );

  const handleImportMediaPaths = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0) return;
      setImportError(null);
      setImporting(true);
      const imported: MediaAsset[] = [];
      const errors: string[] = [];

      for (const filePath of paths) {
        try {
          const asset = await importMediaFromPath(filePath, activeFolderId);
          imported.push(asset);
        } catch (err) {
          errors.push(err instanceof Error ? err.message : `Failed to import ${filePath}`);
        }
      }

      if (imported.length > 0) {
        commitChange((prev) => {
          const nextMedia = [...prev.media, ...imported];
          const nextClips = [...prev.clips];
          if (prev.clips.length === 0) {
            const first = imported[0];
            const targetTrack =
              first.kind === 'audio'
                ? prev.tracks.find((t) => t.kind === 'audio')
                : prev.tracks.find((t) => t.kind === 'video');
            if (targetTrack) {
              nextClips.push({
                id: uid('clip'),
                trackId: targetTrack.id,
                mediaId: first.id,
                kind: first.kind,
                name: first.name,
                startTime: 0,
                duration: first.duration,
                sourceStart: 0,
                sourceDuration: first.duration,
                speed: 1,
                reversed: false,
                freezeFrame: false,
                volume: 1,
                pan: 0,
                muted: false,
                fadeIn: 0,
                fadeOut: 0,
                transform: defaultTransform(),
                effects: defaultEffects(),
                transitionIn: { type: 'none', duration: 0.6 },
                transitionOut: { type: 'none', duration: 0.6 },
                keyframes: {},
                color: first.color,
              });
            }
          }
          return { ...prev, media: nextMedia, clips: nextClips };
        });
        showToast(`Imported ${imported.length} file${imported.length > 1 ? 's' : ''}`);
      }
      if (errors.length > 0) {
        setImportError(errors[0]);
      }
      setImporting(false);
    },
    [activeFolderId, commitChange, showToast]
  );

  const handleTriggerImport = useCallback(async () => {
    if (isTauriDesktop()) {
      try {
        const picked = await pickMediaFilesNative();
        if (picked && picked.length > 0) {
          await handleImportMediaPaths(picked);
        }
      } catch (err) {
        setImportError(err instanceof Error ? err.message : 'Could not open import dialog.');
      }
      return;
    }
    globalImportInputRef.current?.click();
  }, [handleImportMediaPaths]);

  // Add clip from media asset to a compatible track
  const addAssetToTrack = useCallback(
    (asset: MediaAsset, trackId?: string, startTime?: number) => {
      commitChange((prev) => {
        let track = trackId ? prev.tracks.find((t) => t.id === trackId) : undefined;
        if (!track) {
          if (asset.kind === 'audio') track = prev.tracks.find((t) => t.kind === 'audio');
          else if (asset.kind === 'image')
            track =
              prev.tracks.find((t) => t.kind === 'video') ||
              prev.tracks.find((t) => t.kind === 'overlay');
          else track = prev.tracks.find((t) => t.kind === 'video');
        }
        if (!track) return prev;

        const existingEnd = prev.clips
          .filter((c) => c.trackId === track!.id)
          .reduce((max, c) => Math.max(max, c.startTime + c.duration), 0);

        const newClip: TimelineClip = {
          id: uid('clip'),
          trackId: track.id,
          mediaId: asset.id,
          kind: asset.kind,
          name: asset.name,
          startTime: startTime !== undefined ? Math.max(0, startTime) : existingEnd,
          duration: asset.duration,
          sourceStart: 0,
          sourceDuration: asset.duration,
          speed: 1,
          reversed: false,
          freezeFrame: false,
          volume: 1,
          pan: 0,
          muted: false,
          fadeIn: 0,
          fadeOut: 0,
          transform: defaultTransform(),
          effects: defaultEffects(),
          transitionIn: { type: 'none', duration: 0.6 },
          transitionOut: { type: 'none', duration: 0.6 },
          keyframes: {},
          color: asset.color,
        };
        setSelectedClipId(newClip.id);
        return { ...prev, clips: [...prev.clips, newClip] };
      });
    },
    [commitChange]
  );

  const handleRecordCapturedFrame = useCallback((item: CapturedFrameItem) => {
    setCapturedFrames((prev) => {
      const next = [item, ...prev.filter((p) => p.id !== item.id)];
      return next.slice(0, MAX_CAPTURED_FRAMES_MEMORY);
    });
  }, []);

  const handleAddExtractedFrameToLibrary = useCallback(
    (
      blob: Blob,
      name: string,
      width: number,
      height: number,
      previewUrl: string,
      meta: { mediaId?: string; mediaName: string; timestamp: number },
      alsoAddToTimeline: boolean
    ) => {
      const asset = buildMediaAssetFromCapturedFrame(
        blob,
        name,
        width,
        height,
        previewUrl,
        meta,
        activeFolderId
      );
      commitChange((prev) => {
        const nextMedia = [asset, ...prev.media];
        if (!alsoAddToTimeline) {
          return { ...prev, media: nextMedia };
        }
        const track =
          prev.tracks.find((t) => t.kind === 'overlay') ||
          prev.tracks.find((t) => t.kind === 'video');
        if (!track) return { ...prev, media: nextMedia };
        const newClip: TimelineClip = {
          id: uid('clip'),
          trackId: track.id,
          mediaId: asset.id,
          kind: 'image',
          name: asset.name,
          startTime: Math.max(0, playTimeRef.current),
          duration: asset.duration,
          sourceStart: 0,
          sourceDuration: asset.duration,
          speed: 1,
          reversed: false,
          freezeFrame: false,
          volume: 1,
          pan: 0,
          muted: false,
          fadeIn: 0,
          fadeOut: 0,
          transform: defaultTransform(),
          effects: defaultEffects(),
          transitionIn: { type: 'none', duration: 0.6 },
          transitionOut: { type: 'none', duration: 0.6 },
          keyframes: {},
          color: asset.color,
        };
        setSelectedClipId(newClip.id);
        setSelectedClipIds([newClip.id]);
        return { ...prev, media: nextMedia, clips: [...prev.clips, newClip] };
      });
      showToast(
        alsoAddToTimeline
          ? `Added frame "${name}" to Media Library & Timeline`
          : `Added frame "${name}" to Media Library`
      );
    },
    [activeFolderId, commitChange, showToast]
  );

  const handleAddThumbnailToLibrary = useCallback(
    (blob: Blob, name: string, width: number, height: number) => {
      const previewUrl = URL.createObjectURL(blob);
      const asset = buildMediaAssetFromCapturedFrame(
        blob,
        name,
        width,
        height,
        previewUrl,
        { mediaName: 'Thumbnail Maker', timestamp: 0 },
        activeFolderId
      );
      commitChange((prev) => ({ ...prev, media: [asset, ...prev.media] }));
      showToast(`Saved thumbnail "${name}" to Media Library`);
    },
    [activeFolderId, commitChange, showToast]
  );

  const handleOpenFrameExtractor = useCallback((mediaId?: string | null) => {
    setIsPlaying(false);
    setFrameExtractorMediaId(mediaId ?? null);
    setFrameExtractorOpen(true);
  }, []);

  const handleOpenThumbnailMaker = useCallback((frame?: CapturedFrameItem | null) => {
    setIsPlaying(false);
    setThumbnailInitialFrame(frame ?? null);
    setThumbnailMakerOpen(true);
  }, []);

  const handleOpenInThumbnailMakerFromExtractor = useCallback(
    (frame: CapturedFrameItem) => {
      setFrameExtractorOpen(false);
      handleOpenThumbnailMaker(frame);
    },
    [handleOpenThumbnailMaker]
  );

  const handleAddColorMatte = useCallback(
    (color: string, name: string) => {
      const asset = createColorMatteAsset(color, name, activeFolderId);
      commitChange((prev) => {
        const track = prev.tracks.find((t) => t.kind === 'video');
        const clips = [...prev.clips];
        if (track) {
          const clip: TimelineClip = {
            id: uid('clip'),
            trackId: track.id,
            mediaId: asset.id,
            kind: 'color',
            name: asset.name,
            startTime: currentTime,
            duration: 5,
            sourceStart: 0,
            sourceDuration: 60,
            speed: 1,
            reversed: false,
            freezeFrame: false,
            volume: 0,
            pan: 0,
            muted: true,
            fadeIn: 0,
            fadeOut: 0,
            transform: defaultTransform(),
            effects: defaultEffects(),
            transitionIn: { type: 'none', duration: 0.6 },
            transitionOut: { type: 'none', duration: 0.6 },
            keyframes: {},
            color,
          };
          clips.push(clip);
          setSelectedClipId(clip.id);
        }
        return { ...prev, media: [...prev.media, asset], clips };
      });
    },
    [activeFolderId, commitChange, currentTime]
  );

  const handleAddTextClip = useCallback(
    (
      presetName: string,
      stylePatch: Partial<TextStyle>,
      options?: { transform?: Partial<ClipTransform>; duration?: number; startTime?: number }
    ) => {
      commitChange((prev) => {
        let track = prev.tracks.find((t) => t.kind === 'text');
        const tracks = [...prev.tracks];
        if (!track) {
          track = {
            id: uid('track-text'),
            name: 'Text 1',
            kind: 'text',
            visible: true,
            locked: false,
            muted: false,
            solo: false,
          };
          tracks.unshift(track);
        }
        const style = { ...defaultTextStyle(presetName), ...stylePatch };
        const duration = Math.max(0.4, options?.duration ?? 4);
        const clip: TimelineClip = {
          id: uid('txt'),
          trackId: track.id,
          mediaId: null,
          kind: 'text',
          name: style.text.slice(0, 24),
          startTime: options?.startTime ?? currentTime,
          duration,
          sourceStart: 0,
          sourceDuration: Math.max(60, duration),
          speed: 1,
          reversed: false,
          freezeFrame: false,
          volume: 0,
          pan: 0,
          muted: true,
          fadeIn: 0,
          fadeOut: 0,
          transform: { ...defaultTransform(), ...(options?.transform || {}) },
          effects: defaultEffects(),
          transitionIn: { type: 'none', duration: 0.4 },
          transitionOut: { type: 'none', duration: 0.4 },
          keyframes: {},
          textStyle: style,
        };
        setSelectedClipId(clip.id);
        return { ...prev, tracks, clips: [...prev.clips, clip] };
      });
    },
    [commitChange, currentTime]
  );

  const handleAddGradientMatte = useCallback(
    (name: string, start: string, end: string, angle: number) => {
      commitChange((prev) => {
        let videoTrack = prev.tracks.find((t) => t.kind === 'video');
        const tracks = [...prev.tracks];
        if (!videoTrack) {
          videoTrack = {
            id: uid('track-video'),
            name: 'Video 1',
            kind: 'video',
            visible: true,
            locked: false,
            muted: false,
            solo: false,
          };
          tracks.push(videoTrack);
        }
        const clip: TimelineClip = {
          id: uid('grad'),
          trackId: videoTrack.id,
          mediaId: null,
          kind: 'color',
          name,
          startTime: currentTime,
          duration: 5,
          sourceStart: 0,
          sourceDuration: 60,
          speed: 1,
          reversed: false,
          freezeFrame: false,
          volume: 0,
          pan: 0,
          muted: true,
          fadeIn: 0,
          fadeOut: 0,
          transform: defaultTransform(),
          effects: defaultEffects(),
          transitionIn: { type: 'none', duration: 0.4 },
          transitionOut: { type: 'none', duration: 0.4 },
          keyframes: {},
          color: start,
          colorGradient: { start, end, angle },
        };
        setSelectedClipId(clip.id);
        return { ...prev, tracks, clips: [...prev.clips, clip] };
      });
      showToast(`Added "${name}" gradient background`);
    },
    [commitChange, currentTime, showToast]
  );

  const handleAddTitleCard = useCallback(
    (template: TitleCardTemplate) => {
      commitChange((prev) => {
        const tracks = [...prev.tracks];
        const newClips: TimelineClip[] = [];
        const baseStart = currentTime;

        if (template.background) {
          let bgTrack = tracks.find((t) => t.kind === 'video');
          if (!bgTrack) {
            bgTrack = {
              id: uid('track-video'),
              name: 'Video 1',
              kind: 'video',
              visible: true,
              locked: false,
              muted: false,
              solo: false,
            };
            tracks.push(bgTrack);
          }
          newClips.push({
            id: uid('cardbg'),
            trackId: bgTrack.id,
            mediaId: null,
            kind: 'color',
            name: template.background.name,
            startTime: baseStart,
            duration: template.duration,
            sourceStart: 0,
            sourceDuration: template.duration,
            speed: 1,
            reversed: false,
            freezeFrame: false,
            volume: 0,
            pan: 0,
            muted: true,
            fadeIn: 0,
            fadeOut: 0,
            transform: defaultTransform(),
            effects: defaultEffects(),
            transitionIn: { type: 'crossDissolve', duration: 0.4 },
            transitionOut: { type: 'crossDissolve', duration: 0.4 },
            keyframes: {},
            color: template.background.color,
            colorGradient: template.background.gradient,
          });
        }

        // Ensure enough text tracks so each layer stays independently editable & layered
        const existingTextTracks = tracks.filter((t) => t.kind === 'text');
        while (existingTextTracks.length < template.layers.length) {
          const t = {
            id: uid('track-text'),
            name: `Text ${existingTextTracks.length + 1}`,
            kind: 'text' as TrackKind,
            visible: true,
            locked: false,
            muted: false,
            solo: false,
          };
          tracks.unshift(t);
          existingTextTracks.unshift(t);
        }

        template.layers.forEach((layer, idx) => {
          const targetTrack = existingTextTracks[existingTextTracks.length - 1 - idx];
          const style = { ...defaultTextStyle(layer.name), ...layer.style };
          newClips.push({
            id: uid('txt'),
            trackId: targetTrack.id,
            mediaId: null,
            kind: 'text',
            name: layer.name,
            startTime: baseStart + (layer.startOffset ?? 0),
            duration: layer.duration ?? template.duration - (layer.startOffset ?? 0),
            sourceStart: 0,
            sourceDuration: 60,
            speed: 1,
            reversed: false,
            freezeFrame: false,
            volume: 0,
            pan: 0,
            muted: true,
            fadeIn: 0,
            fadeOut: 0,
            transform: { ...defaultTransform(), ...(layer.transform || {}) },
            effects: defaultEffects(),
            transitionIn: { type: 'none', duration: 0.3 },
            transitionOut: { type: 'none', duration: 0.3 },
            keyframes: {},
            textStyle: style,
          });
        });

        const lastCreated = newClips[newClips.length - 1];
        if (lastCreated) setSelectedClipId(lastCreated.id);
        return { ...prev, tracks, clips: [...prev.clips, ...newClips] };
      });
      showToast(`Added "${template.name}" (${template.layers.length} editable layers)`);
    },
    [commitChange, currentTime, showToast]
  );

  const handleImportSrt = useCallback(
    async (file: File) => {
      try {
        const subs = await parseSubtitleFile(file);
        if (subs.length === 0) {
          setImportError('No valid subtitle entries found in this SRT/VTT file.');
          return;
        }
        commitChange((prev) => {
          let track = prev.tracks.find((t) => t.kind === 'text');
          const tracks = [...prev.tracks];
          if (!track) {
            track = {
              id: uid('track-text'),
              name: 'Subtitles',
              kind: 'text',
              visible: true,
              locked: false,
              muted: false,
              solo: false,
            };
            tracks.unshift(track);
          }
          const newClips: TimelineClip[] = subs.map((s) => ({
            id: uid('sub'),
            trackId: track!.id,
            mediaId: null,
            kind: 'text',
            name: s.text.slice(0, 24),
            startTime: s.startTime,
            duration: s.duration,
            sourceStart: 0,
            sourceDuration: s.duration,
            speed: 1,
            reversed: false,
            freezeFrame: false,
            volume: 0,
            pan: 0,
            muted: true,
            fadeIn: 0,
            fadeOut: 0,
            transform: { ...defaultTransform(), positionY: 36 },
            effects: defaultEffects(),
            transitionIn: { type: 'none', duration: 0.2 },
            transitionOut: { type: 'none', duration: 0.2 },
            keyframes: {},
            textStyle: {
              ...defaultTextStyle(s.text),
              fontFamily: 'Inter',
              fontSize: 32,
              fontWeight: 600,
              backgroundEnabled: true,
              backgroundOpacity: 0.72,
              shadow: false,
              animation: 'fade',
              animationDuration: 0.2,
              isSubtitle: true,
              role: 'subtitle',
            },
          }));
          return { ...prev, tracks, clips: [...prev.clips, ...newClips] };
        });
        showToast(`Imported ${subs.length} subtitle captions`);
      } catch {
        setImportError('Could not read subtitle file (.srt or .vtt).');
      }
    },
    [commitChange, showToast]
  );

  // Editing operations
  const handleSplitAtPlayhead = useCallback(() => {
    const p = projectRef.current;
    const t = playTimeRef.current;
    const target =
      (selectedClipId
        ? p.clips.find(
            (c) => c.id === selectedClipId && t > c.startTime + 0.08 && t < c.startTime + c.duration - 0.08
          )
        : undefined) ||
      p.clips.find((c) => t > c.startTime + 0.08 && t < c.startTime + c.duration - 0.08);

    if (!target) {
      showToast('Place playhead inside a clip to split');
      return;
    }

    commitChange((prev) => {
      const clip = prev.clips.find((c) => c.id === target.id);
      if (!clip) return prev;
      const firstDuration = t - clip.startTime;
      const secondDuration = clip.duration - firstDuration;
      // Preserve & remap keyframes cleanly across both halves
      const kfsFirst: TimelineClip['keyframes'] = {};
      const kfsSecond: TimelineClip['keyframes'] = {};
      for (const [prop, list] of Object.entries(clip.keyframes)) {
        if (!list) continue;
        const a = list.filter((k) => k.time <= firstDuration).map((k) => ({ ...k }));
        const b = list
          .filter((k) => k.time >= firstDuration)
          .map((k) => ({ ...k, id: uid('kf'), time: Number((k.time - firstDuration).toFixed(3)) }));
        if (a.length > 0) kfsFirst[prop as KeyframeProperty] = a;
        if (b.length > 0) kfsSecond[prop as KeyframeProperty] = b;
      }
      const first: TimelineClip = { ...clip, duration: firstDuration, keyframes: kfsFirst };
      const second: TimelineClip = {
        ...clip,
        id: uid('clip'),
        startTime: t,
        duration: secondDuration,
        sourceStart: clip.sourceStart + firstDuration * clip.speed,
        transform: { ...clip.transform },
        effects: { ...clip.effects },
        transitionIn: { ...clip.transitionIn },
        transitionOut: { ...clip.transitionOut },
        keyframes: kfsSecond,
        textStyle: clip.textStyle
          ? {
              ...clip.textStyle,
              wordTimings: clip.textStyle.wordTimings
                ?.filter((wt) => wt.end > firstDuration)
                .map((wt) => ({
                  ...wt,
                  start: Math.max(0, Number((wt.start - firstDuration).toFixed(3))),
                  end: Number((wt.end - firstDuration).toFixed(3)),
                })),
            }
          : undefined,
        colorGradient: clip.colorGradient ? { ...clip.colorGradient } : undefined,
      };
      setSelectedClipId(second.id);
      return {
        ...prev,
        clips: prev.clips.flatMap((c) => (c.id === clip.id ? [first, second] : [c])),
      };
    });
    showToast('Split clip at playhead');
  }, [commitChange, selectedClipId, showToast]);

  const handleSplitAllAtPlayhead = useCallback(() => {
    const p = projectRef.current;
    const t = playTimeRef.current;
    const targets = p.clips.filter(
      (c) => t > c.startTime + 0.08 && t < c.startTime + c.duration - 0.08
    );
    if (targets.length === 0) {
      showToast('No clips cross the playhead to split');
      return;
    }
    const targetIds = new Set(targets.map((c) => c.id));
    commitChange((prev) => ({
      ...prev,
      clips: prev.clips.flatMap((clip) => {
        if (!targetIds.has(clip.id)) return [clip];
        const firstDuration = t - clip.startTime;
        const secondDuration = clip.duration - firstDuration;
        const kfsFirst: TimelineClip['keyframes'] = {};
        const kfsSecond: TimelineClip['keyframes'] = {};
        for (const [prop, list] of Object.entries(clip.keyframes)) {
          if (!list) continue;
          const a = list.filter((k) => k.time <= firstDuration).map((k) => ({ ...k }));
          const b = list
            .filter((k) => k.time >= firstDuration)
            .map((k) => ({ ...k, id: uid('kf'), time: Number((k.time - firstDuration).toFixed(3)) }));
          if (a.length > 0) kfsFirst[prop as KeyframeProperty] = a;
          if (b.length > 0) kfsSecond[prop as KeyframeProperty] = b;
        }
        const first: TimelineClip = { ...clip, duration: firstDuration, keyframes: kfsFirst };
        const second: TimelineClip = {
          ...clip,
          id: uid('clip'),
          startTime: t,
          duration: secondDuration,
          sourceStart: clip.sourceStart + firstDuration * clip.speed,
          transform: { ...clip.transform },
          effects: { ...clip.effects },
          transitionIn: { ...clip.transitionIn },
          transitionOut: { ...clip.transitionOut },
          animIn: clip.animIn ? { ...clip.animIn } : undefined,
          animOut: clip.animOut ? { ...clip.animOut } : undefined,
          animCombo: clip.animCombo ? { ...clip.animCombo } : undefined,
          keyframes: kfsSecond,
          textStyle: clip.textStyle ? { ...clip.textStyle } : undefined,
          colorGradient: clip.colorGradient ? { ...clip.colorGradient } : undefined,
        };
        return [first, second];
      }),
    }));
    showToast(`Split ${targets.length} clip${targets.length > 1 ? 's' : ''} at playhead`);
  }, [commitChange, showToast]);

  const handleDeleteSelected = useCallback(() => {
    const idsToDelete =
      selectedClipIds.length > 0 ? selectedClipIds : selectedClipId ? [selectedClipId] : [];
    if (idsToDelete.length === 0) return;
    const removeSet = new Set(idsToDelete);
    // Immediately release video/audio decoders owned by deleted clips to reclaim RAM
    const cache = mediaCacheRef.current;
    for (let i = 0; i < idsToDelete.length; i++) {
      releaseClipDecoder(cache, idsToDelete[i]);
      lastClipSeekAtRef.current.delete(idsToDelete[i]);
    }
    backgroundRenderCache.invalidateClips(idsToDelete);
    commitChange((prev) => ({
      ...prev,
      clips: prev.clips.filter((c) => !removeSet.has(c.id)),
    }));
    setSelectedClipId(null);
    setSelectedClipIds([]);
    showToast(idsToDelete.length > 1 ? `Removed ${idsToDelete.length} clips` : 'Clip removed');
  }, [commitChange, selectedClipId, selectedClipIds, showToast]);

  const cloneSingleClip = (src: TimelineClip, startTime: number): TimelineClip => ({
    ...src,
    id: uid('clip'),
    startTime,
    transform: { ...src.transform },
    effects: { ...src.effects },
    transitionIn: { ...src.transitionIn },
    transitionOut: { ...src.transitionOut },
    keyframes: Object.fromEntries(
      Object.entries(src.keyframes).map(([k, arr]) => [
        k,
        arr ? arr.map((kf) => ({ ...kf, id: uid('kf'), bezier: kf.bezier ? [...kf.bezier] as [number, number, number, number] : undefined })) : [],
      ])
    ),
    textStyle: src.textStyle
      ? {
          ...src.textStyle,
          wordTimings: src.textStyle.wordTimings ? src.textStyle.wordTimings.map((wt) => ({ ...wt })) : undefined,
        }
      : undefined,
    colorGradient: src.colorGradient ? { ...src.colorGradient } : undefined,
  });

  const handleDuplicateSelected = useCallback(() => {
    if (!selectedClipId) return;
    commitChange((prev) => {
      const src = prev.clips.find((c) => c.id === selectedClipId);
      if (!src) return prev;
      const copy = cloneSingleClip(src, src.startTime + src.duration);
      setSelectedClipId(copy.id);
      return { ...prev, clips: [...prev.clips, copy] };
    });
  }, [commitChange, selectedClipId]);

  const handleCopySelected = useCallback(() => {
    if (!selectedClipId) return;
    const src = projectRef.current.clips.find((c) => c.id === selectedClipId);
    if (!src) return;
    clipboardClipRef.current = cloneSingleClip(src, src.startTime);
    showToast(`Copied "${src.name}"`);
  }, [selectedClipId, showToast]);

  const handlePasteClip = useCallback(() => {
    const clip = clipboardClipRef.current;
    if (!clip) return;
    const copy = cloneSingleClip(clip, playTimeRef.current);
    commitChange((prev) => ({
      ...prev,
      clips: [...prev.clips, copy],
    }));
    setSelectedClipId(copy.id);
    showToast(`Pasted "${copy.name}"`);
  }, [commitChange, showToast]);

  const handleUpdateGuides = useCallback(
    (patch: Partial<GuideSettings>) => {
      commitChange(
        (prev) => ({
          ...prev,
          settings: {
            ...prev.settings,
            guides: { ...defaultGuides(), ...(prev.settings.guides || {}), ...patch },
          },
        }),
        false
      );
    },
    [commitChange]
  );

  const applySelection = useCallback(
    (ids: string[], primaryId: string | null | undefined, source: 'preview' | 'timeline') => {
      const deduped = Array.from(new Set(ids));
      const nextPrimary =
        primaryId !== undefined
          ? primaryId
          : deduped.length > 0
          ? deduped[deduped.length - 1]
          : null;
      setSelectedClipIds(deduped);
      setSelectedClipId(nextPrimary);
      setSelectionSource(source);
      setSelectionRevision((r) => r + 1);
    },
    []
  );

  const handleSelectClipsFromPreview = useCallback(
    (ids: string[], primaryId?: string | null) => {
      applySelection(ids, primaryId, 'preview');
    },
    [applySelection]
  );

  const handleSelectClipsFromTimeline = useCallback(
    (ids: string[], primaryId?: string | null) => {
      applySelection(ids, primaryId, 'timeline');
    },
    [applySelection]
  );

  const handleSelectSingleFromTimeline = useCallback(
    (clipId: string | null) => {
      applySelection(clipId ? [clipId] : [], clipId, 'timeline');
    },
    [applySelection]
  );

  const handleDirectTransformUpdate = useCallback(
    (updates: DirectTransformUpdate[]) => {
      if (updates.length === 0) return;
      backgroundRenderCache.invalidateClips(updates.map((u) => u.clipId));
      const map = new Map<string, DirectTransformUpdate>();
      for (const u of updates) map.set(u.clipId, u);
      const tNow = playTimeRef.current;

      setProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => {
          const u = map.get(c.id);
          if (!u) return c;

          const nextTransform = { ...c.transform };
          if (u.positionX !== undefined) nextTransform.positionX = u.positionX;
          if (u.positionY !== undefined) nextTransform.positionY = u.positionY;
          if (u.scaleX !== undefined) nextTransform.scaleX = u.scaleX;
          if (u.scaleY !== undefined) nextTransform.scaleY = u.scaleY;
          if (u.rotation !== undefined) nextTransform.rotation = u.rotation;
          if (u.cornerRadius !== undefined) nextTransform.cornerRadius = u.cornerRadius;
          if (u.cornerRadiusTL !== undefined) nextTransform.cornerRadiusTL = u.cornerRadiusTL;
          if (u.cornerRadiusTR !== undefined) nextTransform.cornerRadiusTR = u.cornerRadiusTR;
          if (u.cornerRadiusBR !== undefined) nextTransform.cornerRadiusBR = u.cornerRadiusBR;
          if (u.cornerRadiusBL !== undefined) nextTransform.cornerRadiusBL = u.cornerRadiusBL;

          const localTime = Number(clamp(tNow - c.startTime, 0, c.duration).toFixed(3));
          let nextKeyframes = c.keyframes;
          let kfModified = false;

          const maybeStamp = (prop: KeyframeProperty, value: number | undefined) => {
            if (value === undefined) return;
            const shouldAutoStamp =
              autoKfEnabled &&
              (c.armedAnimationProps?.includes(prop) || (c.keyframes[prop]?.length || 0) > 0);
            if (!shouldAutoStamp) return;
            if (!kfModified) {
              nextKeyframes = { ...c.keyframes };
              kfModified = true;
            }
            nextKeyframes[prop] = upsertKeyframe(nextKeyframes[prop], {
              id: uid('kf'),
              time: localTime,
              value,
              easing: 'easeInOut',
              enabled: true,
            });
          };

          maybeStamp('positionX', u.positionX);
          maybeStamp('positionY', u.positionY);
          maybeStamp('scaleX', u.scaleX);
          maybeStamp('scaleY', u.scaleY);
          maybeStamp('rotation', u.rotation);
          maybeStamp('cornerRadius', u.cornerRadius);
          maybeStamp('cornerRadiusTL', u.cornerRadiusTL);
          maybeStamp('cornerRadiusTR', u.cornerRadiusTR);
          maybeStamp('cornerRadiusBR', u.cornerRadiusBR);
          maybeStamp('cornerRadiusBL', u.cornerRadiusBL);

          return {
            ...c,
            transform: nextTransform,
            keyframes: kfModified ? nextKeyframes : c.keyframes,
          };
        }),
      }));
      setUnsaved(true);
    },
    [autoKfEnabled]
  );

  const handleUpdateTextContent = useCallback((clipId: string, text: string) => {
    setProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => {
        if (c.id !== clipId || !c.textStyle) return c;
        const nextName = text.trim().slice(0, 28) || 'Text';
        return {
          ...c,
          name: nextName,
          textStyle: { ...c.textStyle, text },
        };
      }),
    }));
    setUnsaved(true);
  }, []);

  // Keep selectedClipIds pruned when clips are deleted/removed externally
  useEffect(() => {
    const valid = new Set(project.clips.map((c) => c.id));
    setSelectedClipIds((prev) => {
      if (prev.length === 0 && !selectedClipId) return prev;
      const filtered = prev.filter((id) => valid.has(id));
      if (filtered.length !== prev.length) return filtered;
      if (selectedClipId && valid.has(selectedClipId) && !prev.includes(selectedClipId)) {
        return [selectedClipId];
      }
      return prev;
    });
  }, [project.clips, selectedClipId]);

  const handleToggleFreeze = useCallback(
    (clipId: string) => {
      commitChange((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => {
          if (c.id !== clipId) return c;
          if (!c.freezeFrame) {
            const localTime = clamp(playTimeRef.current - c.startTime, 0, c.duration);
            const freezeAt = computeClipSourceTime(c, localTime);
            return { ...c, freezeFrame: true, sourceStart: freezeAt };
          }
          return { ...c, freezeFrame: false };
        }),
      }));
    },
    [commitChange]
  );

  const handleDetachAudio = useCallback(
    (clipId: string) => {
      commitChange((prev) => {
        const src = prev.clips.find((c) => c.id === clipId);
        if (!src || src.kind !== 'video' || !src.mediaId) return prev;
        let audioTrack = prev.tracks.find((t) => t.kind === 'audio');
        const tracks = [...prev.tracks];
        if (!audioTrack) {
          audioTrack = {
            id: uid('track-audio'),
            name: 'Audio 1',
            kind: 'audio',
            visible: true,
            locked: false,
            muted: false,
            solo: false,
          };
          tracks.push(audioTrack);
        }
        const extracted: TimelineClip = {
          ...src,
          id: uid('aud'),
          trackId: audioTrack.id,
          kind: 'audio',
          name: `${src.name} (Audio)`,
          muted: false,
        };
        const updatedClips = prev.clips.map((c) => (c.id === src.id ? { ...c, muted: true } : c));
        return { ...prev, tracks, clips: [...updatedClips, extracted] };
      });
      showToast('Extracted audio to Audio track');
    },
    [commitChange, showToast]
  );

  const handleUpdateClip = useCallback(
    (clipId: string, updater: (clip: TimelineClip) => TimelineClip, recordHistory = false) => {
      backgroundRenderCache.invalidateClips([clipId]);
      commitChange(
        (prev) => ({
          ...prev,
          clips: prev.clips.map((c) => (c.id === clipId ? updater(c) : c)),
        }),
        recordHistory
      );
    },
    [commitChange]
  );

  // Exit crop mode or keyframe drawer if the selected clip changes or is removed
  useEffect(() => {
    if (cropMode && (!selectedClipId || preCropSnapshotRef.current?.clipId !== selectedClipId)) {
      setCropMode(false);
      preCropSnapshotRef.current = null;
    }
    if (keyframeDrawerOpen && !selectedClipId) {
      setKeyframeDrawerOpen(false);
    }
  }, [cropMode, keyframeDrawerOpen, selectedClipId]);

  const handleToggleKeyframeDrawer = useCallback(() => {
    if (!keyframeDrawerOpen && !selectedClipId) {
      showToast('Select a clip to edit keyframes');
      return;
    }
    setKeyframeDrawerOpen((prev) => !prev);
  }, [keyframeDrawerOpen, selectedClipId, showToast]);

  const handleApplyAnimationPreset = useCallback(
    (presetId: string) => {
      if (!selectedClipId) return;
      const preset = ANIMATION_PRESETS.find((p) => p.id === presetId);
      if (!preset) return;
      commitChange((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => {
          if (c.id !== selectedClipId) return c;
          const built = preset.build(c.duration);
          const nextKeyframes = { ...c.keyframes };
          const nextDisabled = (c.disabledAnimationProps || []).filter(
            (prop) => !(prop in built)
          );
          for (const [prop, list] of Object.entries(built)) {
            if (list) nextKeyframes[prop as KeyframeProperty] = list;
          }
          return {
            ...c,
            keyframes: nextKeyframes,
            disabledAnimationProps: nextDisabled,
          };
        }),
      }));
      showToast(`Applied "${preset.name}" animation`);
    },
    [commitChange, selectedClipId, showToast]
  );

  const handleToggleCropMode = useCallback(() => {
    if (cropMode) {
      // Clicking Crop button again applies current changes
      setCropMode(false);
      preCropSnapshotRef.current = null;
      return;
    }
    const p = projectRef.current;
    const target = p.clips.find((c) => c.id === selectedClipId);
    if (!target || target.kind === 'audio' || target.kind === 'text') {
      showToast('Select a video, image, or color clip to crop');
      return;
    }
    setIsPlaying(false);
    // Ensure playhead rests inside the selected clip so user sees its live frame immediately
    let viewTime = playTimeRef.current;
    if (viewTime < target.startTime || viewTime > target.startTime + target.duration) {
      viewTime = target.startTime + target.duration * 0.5;
      playTimeRef.current = viewTime;
      setCurrentTime(viewTime);
      syncMediaElementsAt(viewTime, false);
    }
    preCropSnapshotRef.current = { clipId: target.id, transform: { ...target.transform } };

    // If clip has crop keyframes, seed interactive handles from the evaluated crop at the current frame
    const hasCropKf =
      (target.keyframes.cropX?.length || 0) > 0 ||
      (target.keyframes.cropY?.length || 0) > 0 ||
      (target.keyframes.cropWidth?.length || 0) > 0 ||
      (target.keyframes.cropHeight?.length || 0) > 0;
    if (hasCropKf) {
      const ev = evaluateTransform(target, clamp(viewTime - target.startTime, 0, target.duration));
      setProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) =>
          c.id === target.id
            ? {
                ...c,
                transform: {
                  ...c.transform,
                  cropX: clamp(ev.cropX, 0, 95),
                  cropY: clamp(ev.cropY, 0, 95),
                  cropWidth: clamp(ev.cropWidth, 5, 100 - clamp(ev.cropX, 0, 95)),
                  cropHeight: clamp(ev.cropHeight, 5, 100 - clamp(ev.cropY, 0, 95)),
                },
              }
            : c
        ),
      }));
    }
    setCropMode(true);
    setPreviewTool('crop');
  }, [cropMode, selectedClipId, showToast, syncMediaElementsAt]);

  // Return cleanly to select tool when exiting crop mode
  useEffect(() => {
    if (!cropMode && previewTool === 'crop') {
      setPreviewTool('select');
    }
  }, [cropMode, previewTool]);

  const handleChangePreviewTool = useCallback(
    (tool: PreviewToolMode) => {
      if (tool === 'crop') {
        if (!cropMode) handleToggleCropMode();
        return;
      }
      if (cropMode) {
        setCropMode(false);
        preCropSnapshotRef.current = null;
      }
      setPreviewTool(tool);
    },
    [cropMode, handleToggleCropMode]
  );

  const handleApplyCrop = useCallback(() => {
    const snap = preCropSnapshotRef.current;
    if (snap) {
      setHistoryPast((past) => [
        ...past.slice(-(MAX_HISTORY - 1)),
        cloneProject({
          ...projectRef.current,
          clips: projectRef.current.clips.map((c) =>
            c.id === snap.clipId ? { ...c, transform: { ...snap.transform } } : c
          ),
        }),
      ]);
      setHistoryFuture([]);
      setUnsaved(true);
    }
    preCropSnapshotRef.current = null;
    setCropMode(false);
    showToast('Crop applied');
  }, [showToast]);

  const handleCancelCrop = useCallback(() => {
    const snap = preCropSnapshotRef.current;
    if (snap) {
      setProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) =>
          c.id === snap.clipId ? { ...c, transform: { ...snap.transform } } : c
        ),
      }));
    }
    preCropSnapshotRef.current = null;
    setCropMode(false);
    showToast('Crop canceled');
  }, [showToast]);

  const handleResetCrop = useCallback(() => {
    if (!selectedClipId) return;
    handleUpdateClip(selectedClipId, (c) => ({
      ...c,
      transform: {
        ...c.transform,
        cropX: 0,
        cropY: 0,
        cropWidth: 100,
        cropHeight: 100,
        cropAspect: 'original',
        flipH: false,
        flipV: false,
        rotation: 0,
      },
    }));
  }, [handleUpdateClip, selectedClipId]);

  const handleChangeCropRect = useCallback(
    (rect: CropRect) => {
      if (!selectedClipId) return;
      setProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) =>
          c.id === selectedClipId
            ? {
                ...c,
                transform: {
                  ...c.transform,
                  cropX: rect.x,
                  cropY: rect.y,
                  cropWidth: rect.width,
                  cropHeight: rect.height,
                },
              }
            : c
        ),
      }));
      setUnsaved(true);
    },
    [selectedClipId]
  );

  const handleChangeCropAspect = useCallback(
    (preset: CropAspectPreset) => {
      if (!selectedClipId) return;
      commitChange((prev) => {
        const clip = prev.clips.find((c) => c.id === selectedClipId);
        if (!clip) return prev;
        const asset = clip.mediaId ? prev.media.find((m) => m.id === clip.mediaId) : undefined;
        const natW = asset?.width || 1280;
        const natH = asset?.height || 720;
        const fitted = fitCropRectToAspect(
          {
            x: clip.transform.cropX ?? 0,
            y: clip.transform.cropY ?? 0,
            width: clip.transform.cropWidth ?? 100,
            height: clip.transform.cropHeight ?? 100,
          },
          preset,
          natW,
          natH
        );
        return {
          ...prev,
          clips: prev.clips.map((c) =>
            c.id === selectedClipId
              ? {
                  ...c,
                  transform: {
                    ...c.transform,
                    cropAspect: preset,
                    cropX: fitted.x,
                    cropY: fitted.y,
                    cropWidth: fitted.width,
                    cropHeight: fitted.height,
                  },
                }
              : c
          ),
        };
      }, !cropMode);
    },
    [commitChange, cropMode, selectedClipId]
  );

  const handleStampCropKeyframe = useCallback(() => {
    if (!selectedClipId) return;
    commitChange((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => {
        if (c.id !== selectedClipId) return c;
        const localTime = clamp(playTimeRef.current - c.startTime, 0, c.duration);
        const cx = c.transform.cropX ?? 0;
        const cy = c.transform.cropY ?? 0;
        const cw = c.transform.cropWidth ?? 100;
        const ch = c.transform.cropHeight ?? 100;
        return {
          ...c,
          keyframes: {
            ...c.keyframes,
            cropX: upsertKeyframe(c.keyframes.cropX, { id: uid('kf'), time: localTime, value: cx, easing: 'easeInOut' }),
            cropY: upsertKeyframe(c.keyframes.cropY, { id: uid('kf'), time: localTime, value: cy, easing: 'easeInOut' }),
            cropWidth: upsertKeyframe(c.keyframes.cropWidth, { id: uid('kf'), time: localTime, value: cw, easing: 'easeInOut' }),
            cropHeight: upsertKeyframe(c.keyframes.cropHeight, { id: uid('kf'), time: localTime, value: ch, easing: 'easeInOut' }),
          },
        };
      }),
    }));
    showToast('Added crop keyframe (X, Y, W, H)');
  }, [commitChange, selectedClipId, showToast]);

  const handleTrimClip = useCallback(
    (clipId: string, edge: 'left' | 'right', deltaSeconds: number) => {
      setProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => {
          if (c.id !== clipId) return c;
          const minDur = 0.25;
          if (edge === 'left') {
            const maxDelta = c.duration - minDur;
            const minDelta = -Math.min(c.startTime, c.sourceStart / Math.max(0.25, c.speed));
            const applied = clamp(deltaSeconds, minDelta, maxDelta);
            return {
              ...c,
              startTime: Math.max(0, c.startTime + applied),
              duration: Math.max(minDur, c.duration - applied),
              sourceStart:
                c.kind === 'text' || c.kind === 'color' || c.kind === 'image'
                  ? 0
                  : Math.max(0, c.sourceStart + applied * c.speed),
            };
          } else {
            let nextDur = Math.max(minDur, c.duration + deltaSeconds);
            if (c.kind === 'video' || c.kind === 'audio') {
              const maxDur = (c.sourceDuration - c.sourceStart) / Math.max(0.25, c.speed);
              if (maxDur >= minDur && !c.freezeFrame) nextDur = Math.min(nextDur, maxDur);
            }
            return { ...c, duration: nextDur };
          }
        }),
      }));
      setUnsaved(true);
    },
    []
  );

  const handleSaveProject = useCallback(async () => {
    if (isTauriDesktop()) {
      try {
        const savedPath = await saveProjectDesktop(
          projectRef.current,
          currentProjectPathRef.current
        );
        if (!savedPath) return;
        currentProjectPathRef.current = savedPath;
        setUnsaved(false);
        showToast(`Saved "${projectRef.current.name}"`);
      } catch (err) {
        setImportError(err instanceof Error ? err.message : 'Could not save project file.');
      }
      return;
    }
    saveProjectToFile(projectRef.current);
    setUnsaved(false);
    showToast('Saved .cineproj file');
  }, [showToast]);

  const handleOpenProjectClick = useCallback(async () => {
    if (isTauriDesktop()) {
      try {
        const result = await openProjectDesktop();
        if (!result) return;
        currentProjectPathRef.current = result.path;
        disposeMediaElementCache(mediaCacheRef.current);
        setProject(result.project);
        setHistoryPast([]);
        setHistoryFuture([]);
        setSelectedClipId(null);
        setCurrentTime(0);
        setUnsaved(false);
        rehydrateCachedProxies(result.project.media);
        if (result.project.media.some((m) => m.missing)) {
          setRelinkOpen(true);
        }
        showToast(`Opened "${result.project.name}"`);
      } catch (err) {
        setImportError(err instanceof Error ? err.message : 'Could not open project file.');
      }
      return;
    }
    projectFileInputRef.current?.click();
  }, [rehydrateCachedProxies, showToast]);

  const handleOpenProjectFile = useCallback(
    async (file: File) => {
      try {
        const raw = await file.text();
        const loaded = parseProjectJson(raw);
        currentProjectPathRef.current = null;
        disposeMediaElementCache(mediaCacheRef.current);
        setProject(loaded);
        setHistoryPast([]);
        setHistoryFuture([]);
        setSelectedClipId(null);
        setCurrentTime(0);
        setUnsaved(false);
        rehydrateCachedProxies(loaded.media);
        if (loaded.media.some((m) => m.missing)) {
          setRelinkOpen(true);
        }
        showToast(`Opened "${loaded.name}"`);
      } catch (err) {
        setImportError(err instanceof Error ? err.message : 'Could not open project file.');
      }
    },
    [rehydrateCachedProxies, showToast]
  );

  const handleRelinkFiles = useCallback(
    async (files: FileList) => {
      const fileMap = new Map<string, File>();
      Array.from(files).forEach((f) => fileMap.set(f.name.toLowerCase(), f));

      const nextMedia = [...projectRef.current.media];
      let linked = 0;

      for (let i = 0; i < nextMedia.length; i++) {
        const asset = nextMedia[i];
        if (!asset.missing) continue;
        const match =
          fileMap.get((asset.fileNameHint || asset.name).toLowerCase()) ||
          fileMap.get(asset.name.toLowerCase());
        if (!match) continue;
        try {
          const fresh = await importMediaFile(
            match,
            asset.folderId,
            Math.min(
              projectRef.current.settings.waveformSamples,
              memoryBudgetManager.getAllocation().waveformSamples
            )
          );
          nextMedia[i] = {
            ...asset,
            objectUrl: fresh.objectUrl,
            thumbnailUrl: fresh.thumbnailUrl,
            waveform: fresh.waveform,
            missing: false,
          };
          linked++;
        } catch {
          // leave as missing
        }
      }

      if (linked > 0) {
        setProject((prev) => ({ ...prev, media: nextMedia }));
        rehydrateCachedProxies(nextMedia);
        showToast(`Relinked ${linked} file${linked > 1 ? 's' : ''}`);
      }
    },
    [rehydrateCachedProxies, showToast]
  );

  const handleNewProject = useCallback(() => {
    setIsPlaying(false);
    proxyAbortMapRef.current.forEach((ctrl) => ctrl.abort());
    proxyAbortMapRef.current.clear();
    proxyQueueRef.current = [];
    disposeMediaElementCache(mediaCacheRef.current);
    projectRef.current.media.forEach((m) => {
      revokeObjectUrlSafe(m.objectUrl);
      revokeObjectUrlSafe(m.proxy?.objectUrl);
    });
    currentProjectPathRef.current = null;
    lastClipSeekAtRef.current.clear();
    lastActiveSigRef.current = '';
    backgroundRenderCache.clear();
    setProxyPromptAssetIds([]);
    setProject(createDefaultProject());
    setHistoryPast([]);
    setHistoryFuture([]);
    setSelectedClipId(null);
    setSelectedClipIds([]);
    setCurrentTime(0);
    setUnsaved(false);
    if (isTauriDesktop()) {
      void clearAutosaveDesktop();
    } else {
      clearAutosave();
    }
    showToast('Started a new project');
  }, [showToast]);

  // Stable TopBar callbacks so React.memo prevents TopBar re-renders during playback
  const handleRenameProject = useCallback(
    (name: string) => commitChange((prev) => ({ ...prev, name })),
    [commitChange]
  );
  const handleOpenProjectStable = useCallback(() => {
    void handleOpenProjectClick();
  }, [handleOpenProjectClick]);
  const handleSaveProjectStable = useCallback(() => {
    void handleSaveProject();
  }, [handleSaveProject]);
  const handleOpenExportStable = useCallback(() => {
    setIsPlaying(false);
    setExportOpen(true);
  }, []);
  const handleOpenSettingsStable = useCallback(() => {
    setSettingsInitialTab('general');
    setSettingsOpen(true);
  }, []);
  const handleOpenDesktopKitStable = useCallback(() => setDesktopKitOpen(true), []);
  const handleOpenProxyManagerStable = useCallback(() => setProxyManagerOpen(true), []);
  const handleOpenSelectedFrameExtractor = useCallback(() => {
    const active = selectedClipId
      ? projectRef.current.clips.find((c) => c.id === selectedClipId)?.mediaId ?? null
      : null;
    handleOpenFrameExtractor(active);
  }, [handleOpenFrameExtractor, selectedClipId]);
  const handleOpenBlankThumbnailMaker = useCallback(
    () => handleOpenThumbnailMaker(null),
    [handleOpenThumbnailMaker]
  );
  const handleChangePerformanceMode = useCallback(
    (mode: PerformanceMode) => {
      const budget = performanceManager.setMode(mode);
      commitChange(
        (prev) => ({
          ...prev,
          settings: {
            ...prev.settings,
            performanceMode: mode,
            maxThumbCache: budget.maxThumbCache,
            previewResolution:
              mode === 'auto' ? prev.settings.previewResolution : budget.defaultPreviewRes,
          },
        }),
        false
      );
      showToast(
        mode === 'auto'
          ? `Performance Mode: Auto (${budget.label})`
          : `Performance Mode: ${budget.label}`
      );
    },
    [commitChange, showToast]
  );

  const handleClearRenderCache = useCallback(async () => {
    const freedMem = backgroundRenderCache.clear();
    const freedDisk = await clearRenderCacheDirNative();
    const totalMB = ((freedMem + freedDisk) / (1024 * 1024)).toFixed(1);
    showToast(freedMem + freedDisk > 0 ? `Cleared ${totalMB} MB of render cache` : 'Render cache cleared');
    return freedMem + freedDisk;
  }, [showToast]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isEditing) return;

      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleStepFrame(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleStepFrame(1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        handleSeek(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        handleSeek(getProjectDuration(projectRef.current));
      } else if ((e.key === 's' || e.key === 'S') && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        handleSplitAtPlayhead();
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        handleSplitAllAtPlayhead();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedClipId) {
          e.preventDefault();
          handleDeleteSelected();
        }
      } else if ((e.key === 'm' || e.key === 'M') && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        commitChange((prev) => ({
          ...prev,
          markers: [
            ...prev.markers,
            {
              id: uid('mk'),
              time: playTimeRef.current,
              label: `Marker ${prev.markers.length + 1}`,
              color: '#f59e0b',
            },
          ],
        }));
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveProject();
      } else if ((e.key === 'c' || e.key === 'C') && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        handleToggleCropMode();
      } else if ((e.key === 'k' || e.key === 'K') && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        handleToggleKeyframeDrawer();
      } else if (e.key === 'Escape' && cropMode) {
        e.preventDefault();
        handleCancelCrop();
      } else if (e.key === 'Escape' && !cropMode && (selectedClipId || selectedClipIds.length > 0)) {
        e.preventDefault();
        applySelection([], null, 'preview');
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        const t = playTimeRef.current;
        const p = projectRef.current;
        const visibleTracks = new Set(
          p.tracks.filter((tr) => tr.kind !== 'audio' && tr.visible && !tr.locked).map((tr) => tr.id)
        );
        const visibleIds = p.clips
          .filter(
            (c) =>
              c.kind !== 'audio' &&
              visibleTracks.has(c.trackId) &&
              t >= c.startTime &&
              t <= c.startTime + c.duration
          )
          .map((c) => c.id);
        applySelection(visibleIds, visibleIds[visibleIds.length - 1] ?? null, 'preview');
        if (visibleIds.length > 0) {
          showToast(`Selected ${visibleIds.length} visible object${visibleIds.length === 1 ? '' : 's'}`);
        }
      } else if ((e.key === 'v' || e.key === 'V') && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        handleChangePreviewTool('select');
      } else if ((e.key === 'h' || e.key === 'H') && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        handleChangePreviewTool('hand');
      } else if ((e.key === 't' || e.key === 'T') && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        handleChangePreviewTool('transform');
      } else if (e.key === 'Enter' && cropMode) {
        e.preventDefault();
        handleApplyCrop();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        handleDuplicateSelected();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        handleCopySelected();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        if (clipboardClipRef.current) {
          e.preventDefault();
          handlePasteClip();
        }
      } else if (e.key === 'F11') {
        e.preventDefault();
        if (isTauriDesktop()) {
          void toggleFullscreenNative();
        } else if (!document.fullscreenElement) {
          document.documentElement.requestFullscreen?.().catch(() => undefined);
        } else {
          document.exitFullscreen?.().catch(() => undefined);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    applySelection,
    commitChange,
    cropMode,
    handleApplyCrop,
    handleCancelCrop,
    handleChangePreviewTool,
    handleCopySelected,
    handleDeleteSelected,
    handleDuplicateSelected,
    handlePasteClip,
    handleRedo,
    handleSaveProject,
    handleSeek,
    handleSplitAllAtPlayhead,
    handleSplitAtPlayhead,
    handleStepFrame,
    handleToggleCropMode,
    handleToggleKeyframeDrawer,
    handleTogglePlay,
    handleUndo,
    selectedClipId,
    selectedClipIds,
    showToast,
  ]);

  // Resizable panel pointer helpers
  const startResize = (
    e: React.MouseEvent,
    axis: 'media' | 'inspector' | 'timeline'
  ) => {
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const initMedia = mediaWidth;
    const initInspector = inspectorWidth;
    const initTimeline = timelineHeight;

    const onMove = (ev: MouseEvent) => {
      if (axis === 'media') {
        setMediaWidth(clamp(initMedia + (ev.clientX - startX), 230, 460));
      } else if (axis === 'inspector') {
        setInspectorWidth(clamp(initInspector - (ev.clientX - startX), 240, 440));
      } else {
        setTimelineHeight(clamp(initTimeline - (ev.clientY - startY), 180, 460));
      }
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div
      className="h-screen w-screen overflow-hidden flex flex-col bg-[#0e0d16] text-[#f1effa]"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault();
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          e.preventDefault();
          handleImportFiles(e.dataTransfer.files);
        }
      }}
    >
      {/* Hidden inputs for opening projects & quick import */}
      <input
        ref={projectFileInputRef}
        type="file"
        accept=".cineproj,.json,application/json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            handleOpenProjectFile(file);
            e.target.value = '';
          }
        }}
      />
      <input
        ref={globalImportInputRef}
        type="file"
        multiple
        accept="video/*,image/*,audio/*,.mp4,.webm,.mov,.mkv,.mp3,.wav,.ogg,.m4a,.png,.jpg,.jpeg,.webp"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            handleImportFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* Top Navigation */}
      <TopBar
        projectName={project.name}
        onRenameProject={handleRenameProject}
        canUndo={historyPast.length > 0}
        canRedo={historyFuture.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onNewProject={handleNewProject}
        onOpenProject={handleOpenProjectStable}
        onSaveProject={handleSaveProjectStable}
        onOpenExport={handleOpenExportStable}
        onOpenSettings={handleOpenSettingsStable}
        onOpenDesktopKit={handleOpenDesktopKitStable}
        onOpenProxyManager={handleOpenProxyManagerStable}
        onOpenFrameExtractor={handleOpenSelectedFrameExtractor}
        onOpenThumbnailMaker={handleOpenBlankThumbnailMaker}
        proxyGeneratingPct={proxyGeneratingPct}
        performanceMode={project.settings.performanceMode ?? 'auto'}
        onChangePerformanceMode={handleChangePerformanceMode}
        unsaved={unsaved}
      />

      {/* Non-blocking High-Res Proxy Prompt Banner */}
      {proxyPromptAssetIds.length > 0 && (
        <div className="shrink-0 px-4 py-2 bg-[#1b1730] border-b border-[#362d59] flex items-center justify-between gap-3 flex-wrap text-[12px]">
          <span className="text-[#e6dfff]">
            High-resolution footage imported ({proxyPromptAssetIds.length} clip{proxyPromptAssetIds.length > 1 ? 's' : ''}). Generate{' '}
            <strong>{project.settings.proxy.resolution}p proxies</strong> for smoother editing on low-RAM hardware?
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => {
                const ids = [...proxyPromptAssetIds];
                setProxyPromptAssetIds([]);
                ids.forEach((id) => enqueueProxyGeneration(id));
                showToast(`Queued ${ids.length} prox${ids.length > 1 ? 'ies' : 'y'}`);
              }}
              className="px-2.5 py-1 rounded bg-[#7c3aed] hover:bg-[#8b5cf6] text-white font-semibold"
            >
              Generate Proxy
            </button>
            <button
              onClick={() => {
                const ids = [...proxyPromptAssetIds];
                setProxyPromptAssetIds([]);
                commitChange(
                  (prev) => ({
                    ...prev,
                    settings: {
                      ...prev.settings,
                      proxy: { ...prev.settings.proxy, autoGenerate: true },
                    },
                  }),
                  false
                );
                ids.forEach((id) => enqueueProxyGeneration(id));
                showToast('Auto-proxy enabled for future imports');
              }}
              className="px-2.5 py-1 rounded bg-[#272142] hover:bg-[#352d59] text-[#ddd6fe] font-medium"
            >
              Always Auto-Generate
            </button>
            <button
              onClick={() => setProxyPromptAssetIds([])}
              className="px-2.5 py-1 rounded bg-[#1d1b2d] hover:bg-[#2a2640] text-[#b4adc9] hover:text-white"
            >
              Skip
            </button>
          </div>
        </div>
      )}

      {/* Crash Recovery Banner (only shown if autosave exists) */}
      {recoveryCandidate && (
        <div className="shrink-0 px-4 py-2 bg-[#172130] border-b border-[#283b57] flex items-center justify-between gap-3 text-[12px]">
          <span className="text-[#d6e7ff]">
            Unsaved session found: <strong>{recoveryCandidate.name}</strong> ({recoveryCandidate.clips.length} clips). Restore it?
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => {
                setProject(recoveryCandidate);
                rehydrateCachedProxies(recoveryCandidate.media);
                setRecoveryCandidate(null);
                if (recoveryCandidate.media.some((m) => m.missing)) {
                  setRelinkOpen(true);
                }
              }}
              className="px-2.5 py-1 rounded bg-[#0ea5e9] text-[#071018] font-semibold"
            >
              Restore
            </button>
            <button
              onClick={() => {
                if (isTauriDesktop()) {
                  void clearAutosaveDesktop();
                } else {
                  clearAutosave();
                }
                setRecoveryCandidate(null);
              }}
              className="px-2.5 py-1 rounded bg-[#232b38] text-[#cbd2df] hover:text-white"
            >
              Discard
            </button>
          </div>
        </div>
      )}

      {/* Main Workspace: Keyframe Studio | Full-Focus Live Crop Studio | Main Editor */}
      {keyframeDrawerOpen && selectedClip ? (
        <Suspense
          fallback={
            <div className="flex-1 flex items-center justify-center bg-[#0e0d16] text-[12px] text-[#9e96c2]">
              Loading Keyframe Studio…
            </div>
          }
        >
          <KeyframeDrawer
            clip={selectedClip}
            currentTime={currentTime}
            thumbnailUrl={
              selectedClip.mediaId
                ? project.media.find((m) => m.id === selectedClip.mediaId)?.thumbnailUrl
                : undefined
            }
            isPlaying={isPlaying}
            onTogglePlay={handleTogglePlay}
            onStepFrame={handleStepFrame}
            onSeek={handleSeek}
            onUpdateClip={handleUpdateClip}
            onBeginHistoryBatch={beginHistoryBatch}
            onApplyPreset={handleApplyAnimationPreset}
            onClose={() => setKeyframeDrawerOpen(false)}
          />
        </Suspense>
      ) : (
        <>
          {/* Upper Studio Workspace (or Full-Focus Live Crop Studio) */}
          <div className="flex-1 flex min-h-0 overflow-hidden">
            {!(cropMode && selectedClip && selectedClip.kind !== 'audio' && selectedClip.kind !== 'text') && (
              <>
                <MediaPanel
                  media={project.media}
                  folders={project.folders}
                  activeFolderId={activeFolderId}
                  onSelectFolder={setActiveFolderId}
                  onCreateFolder={(name) =>
                    commitChange((prev) => ({
                      ...prev,
                      folders: [...prev.folders, { id: uid('fld'), name }],
                    }))
                  }
                  onDeleteFolder={(folderId) => {
                    if (activeFolderId === folderId) setActiveFolderId(null);
                    commitChange((prev) => ({
                      ...prev,
                      folders: prev.folders.filter((f) => f.id !== folderId),
                      media: prev.media.map((m) => (m.folderId === folderId ? { ...m, folderId: null } : m)),
                    }));
                  }}
                  onMoveMediaToFolder={(mediaId, folderId) =>
                    commitChange((prev) => ({
                      ...prev,
                      media: prev.media.map((m) => (m.id === mediaId ? { ...m, folderId } : m)),
                    }))
                  }
                  onImportFiles={handleImportFiles}
                  onTriggerNativeImport={
                    isTauriDesktop() ? () => void handleTriggerImport() : undefined
                  }
                  onImportSrt={handleImportSrt}
                  onDeleteMedia={(mediaId) => {
                    handleCancelProxy(mediaId);
                    const target = projectRef.current.media.find((m) => m.id === mediaId);
                    if (target?.proxy?.cacheKey) {
                      deleteProxyBlob(target.proxy.cacheKey).catch(() => undefined);
                    }
                    if (target?.proxy?.objectUrl) URL.revokeObjectURL(target.proxy.objectUrl);
                    if (target?.objectUrl) URL.revokeObjectURL(target.objectUrl);
                    setProxyPromptAssetIds((prev) => prev.filter((id) => id !== mediaId));
                    commitChange((prev) => ({
                      ...prev,
                      media: prev.media.filter((m) => m.id !== mediaId),
                      clips: prev.clips.filter((c) => c.mediaId !== mediaId),
                    }));
                  }}
                  onAddMediaToTimeline={(asset) => addAssetToTrack(asset)}
                  onGenerateProxy={(mediaId) => enqueueProxyGeneration(mediaId)}
                  onAddColorMatte={handleAddColorMatte}
                  onAddTextClip={handleAddTextClip}
                  onAddTitleCard={handleAddTitleCard}
                  onAddGradientMatte={handleAddGradientMatte}
                  onApplyFontToSelected={(family) => {
                    if (!selectedClipId) return;
                    commitChange((prev) => ({
                      ...prev,
                      clips: prev.clips.map((c) =>
                        c.id === selectedClipId && c.textStyle
                          ? { ...c, textStyle: { ...c.textStyle, fontFamily: family } }
                          : c
                      ),
                    }));
                    showToast(`Applied font "${family}"`);
                  }}
                  onReplaceMissingFont={(from, to) => {
                    commitChange((prev) => replaceFontInProject(prev, from, to));
                    showToast(`Replaced "${from}" with "${to}"`);
                  }}
                  onSelectAndSeekClip={(id, time) => {
                    setSelectedClipId(id);
                    handleSeek(time);
                  }}
                  onUpdateClipText={(id, text) => {
                    commitChange(
                      (prev) => ({
                        ...prev,
                        clips: prev.clips.map((c) =>
                          c.id === id && c.textStyle
                            ? { ...c, name: text.slice(0, 24), textStyle: { ...c.textStyle, text } }
                            : c
                        ),
                      }),
                      false
                    );
                  }}
                  onDeleteClip={(id) => {
                    commitChange((prev) => ({
                      ...prev,
                      clips: prev.clips.filter((c) => c.id !== id),
                    }));
                    if (selectedClipId === id) setSelectedClipId(null);
                  }}
                  onShiftAllSubtitles={(delta) => {
                    commitChange((prev) => ({
                      ...prev,
                      clips: prev.clips.map((c) =>
                        c.kind === 'text' && (c.textStyle?.isSubtitle || c.textStyle?.role === 'subtitle')
                          ? { ...c, startTime: Math.max(0, Number((c.startTime + delta).toFixed(3))) }
                          : c
                      ),
                    }));
                    showToast(`Shifted subtitles by ${delta > 0 ? '+' : ''}${delta}s`);
                  }}
                  onApplyStyleToAllSubtitles={(patch) => {
                    commitChange((prev) => ({
                      ...prev,
                      clips: prev.clips.map((c) =>
                        c.kind === 'text' &&
                        c.textStyle &&
                        (c.textStyle.isSubtitle || c.textStyle.role === 'subtitle')
                          ? { ...c, textStyle: { ...c.textStyle, ...patch } }
                          : c
                      ),
                    }));
                  }}
                  onToast={showToast}
                  project={project}
                  currentTime={currentTime}
                  selectedTextClip={selectedClip?.kind === 'text' ? selectedClip : null}
                  onApplyTransition={(target, type: TransitionType, duration) => {
                    if (!selectedClipId) return;
                    commitChange((prev) => ({
                      ...prev,
                      clips: prev.clips.map((c) => {
                        if (c.id !== selectedClipId) return c;
                        return target === 'in'
                          ? { ...c, transitionIn: { type, duration } }
                          : { ...c, transitionOut: { type, duration } };
                      }),
                    }));
                    showToast(`Applied ${target === 'in' ? 'opening' : 'closing'} transition`);
                  }}
                  onApplyEffectPreset={(patch: Partial<ClipEffects>) => {
                    if (!selectedClipId) return;
                    commitChange((prev) => ({
                      ...prev,
                      clips: prev.clips.map((c) =>
                        c.id === selectedClipId ? { ...c, effects: { ...c.effects, ...patch } } : c
                      ),
                    }));
                    showToast('Applied color preset');
                  }}
                  hasSelectedClip={Boolean(selectedClip)}
                  selectedClipIsVisual={Boolean(selectedClip && selectedClip.kind !== 'audio')}
                  importing={importing}
                  importError={importError}
                  onDismissError={() => setImportError(null)}
                  width={mediaWidth}
                />

                {/* Media / Preview Resizer */}
                <div
                  onMouseDown={(e) => startResize(e, 'media')}
                  className="w-1 shrink-0 cursor-col-resize hover:bg-[#8b5cf6]/60 transition-colors"
                  title="Drag to resize media library"
                />
              </>
            )}

            <PreviewPanel
              project={project}
              currentTime={currentTime}
              playTimeRef={playTimeRef}
              effectivePreviewRes={effectivePreviewRes}
              previewQuality={project.settings.previewQuality ?? 'balanced'}
              chromaMaxDim={chromaMaxDim}
              totalDuration={totalDuration}
              isPlaying={isPlaying}
              masterVolume={masterVolume}
              masterMuted={masterMuted}
              selectedClip={selectedClip}
              selectedClipIds={selectedClipIds}
              previewTool={previewTool}
              onChangePreviewTool={handleChangePreviewTool}
              onSelectClipsFromPreview={handleSelectClipsFromPreview}
              onDirectTransformUpdate={handleDirectTransformUpdate}
              onUpdateTextContent={handleUpdateTextContent}
              onBeginHistoryBatch={beginHistoryBatch}
              cropMode={cropMode}
              onToggleCropMode={handleToggleCropMode}
              onApplyCrop={handleApplyCrop}
              onCancelCrop={handleCancelCrop}
              onResetCrop={handleResetCrop}
              onChangeCropRect={handleChangeCropRect}
              onChangeCropAspect={handleChangeCropAspect}
              onFlipHorizontal={() =>
                selectedClipId &&
                handleUpdateClip(selectedClipId, (c) => ({
                  ...c,
                  transform: { ...c.transform, flipH: !c.transform.flipH },
                }))
              }
              onFlipVertical={() =>
                selectedClipId &&
                handleUpdateClip(selectedClipId, (c) => ({
                  ...c,
                  transform: { ...c.transform, flipV: !c.transform.flipV },
                }))
              }
              onRotate90={() =>
                selectedClipId &&
                handleUpdateClip(selectedClipId, (c) => ({
                  ...c,
                  transform: {
                    ...c.transform,
                    rotation: ((c.transform.rotation + 90 + 180) % 360) - 180,
                  },
                }))
              }
              onStampCropKeyframe={handleStampCropKeyframe}
              onTogglePlay={handleTogglePlay}
              onSeek={handleSeek}
              onStepFrame={handleStepFrame}
              onChangePreviewRes={(res: PreviewResolution) =>
                commitChange(
                  (prev) => ({ ...prev, settings: { ...prev.settings, previewResolution: res } }),
                  false
                )
              }
              onChangeAspectRatio={(ratio: AspectRatio) =>
                commitChange(
                  (prev) => ({ ...prev, settings: { ...prev.settings, aspectRatio: ratio } }),
                  true
                )
              }
              onChangeMasterVolume={(vol) => {
                setMasterVolume(vol);
                if (vol > 0 && masterMuted) setMasterMuted(false);
              }}
              onToggleMasterMute={() => setMasterMuted((m) => !m)}
              onTriggerImport={() => void handleTriggerImport()}
              onUpdateGuides={handleUpdateGuides}
              onOpenFrameExtractor={() => handleOpenFrameExtractor(selectedClip?.mediaId ?? null)}
              mediaCache={mediaCacheRef.current}
            />

            {!(cropMode && selectedClip && selectedClip.kind !== 'audio' && selectedClip.kind !== 'text') && (
              /* Preview / Inspector Resizer */
              <div
                onMouseDown={(e) => startResize(e, 'inspector')}
                className="w-1 shrink-0 cursor-col-resize hover:bg-[#8b5cf6]/60 transition-colors"
                title="Drag to resize inspector"
              />
            )}

            <InspectorPanel
              project={project}
              selectedClip={selectedClip}
              currentTime={currentTime}
              width={
                cropMode && selectedClip && selectedClip.kind !== 'audio' && selectedClip.kind !== 'text'
                  ? Math.max(inspectorWidth, 300)
                  : inspectorWidth
              }
              cropMode={cropMode}
              onToggleCropMode={handleToggleCropMode}
              onApplyCrop={handleApplyCrop}
              onCancelCrop={handleCancelCrop}
              onResetCrop={handleResetCrop}
              onChangeCropAspect={handleChangeCropAspect}
              onStampCropKeyframe={handleStampCropKeyframe}
              onOpenKeyframeDrawer={() => setKeyframeDrawerOpen(true)}
              onUpdateClip={handleUpdateClip}
              onAddKeyframe={(clipId, prop: KeyframeProperty, value, easing: EasingType) => {
                commitChange((prev) => ({
                  ...prev,
                  clips: prev.clips.map((c) => {
                    if (c.id !== clipId) return c;
                    const localTime = clamp(playTimeRef.current - c.startTime, 0, c.duration);
                    const nextList = upsertKeyframe(c.keyframes[prop], {
                      id: uid('kf'),
                      time: localTime,
                      value,
                      easing,
                    });
                    return {
                      ...c,
                      keyframes: { ...c.keyframes, [prop]: nextList },
                    };
                  }),
                }));
                showToast(`Added ${prop} keyframe`);
              }}
              onDeleteKeyframe={(clipId, prop, kfId) => {
                commitChange((prev) => ({
                  ...prev,
                  clips: prev.clips.map((c) => {
                    if (c.id !== clipId) return c;
                    return {
                      ...c,
                      keyframes: {
                        ...c.keyframes,
                        [prop]: (c.keyframes[prop] || []).filter((k) => k.id !== kfId),
                      },
                    };
                  }),
                }));
              }}
              onSeek={handleSeek}
              onDetachAudio={handleDetachAudio}
              onToggleFreeze={handleToggleFreeze}
              onUpdateGuides={handleUpdateGuides}
              onToast={showToast}
              autoKfEnabled={autoKfEnabled}
              onToggleAutoKf={() => setAutoKfEnabled((v) => !v)}
            />
          </div>

          {!(cropMode && selectedClip && selectedClip.kind !== 'audio' && selectedClip.kind !== 'text') && (
            <>
              {/* Horizontal Timeline Resizer */}
              <div
                onMouseDown={(e) => startResize(e, 'timeline')}
                className="h-1 shrink-0 cursor-row-resize hover:bg-[#8b5cf6]/60 transition-colors"
                title="Drag to resize timeline"
              />

              {/* Multi-Track Timeline */}
      <TimelinePanel
        project={project}
        currentTime={currentTime}
        totalDuration={totalDuration}
        selectedClipId={selectedClipId}
        selectedClipIds={selectedClipIds}
        selectionSource={selectionSource}
        selectionRevision={selectionRevision}
        cropMode={cropMode}
        keyframeDrawerOpen={keyframeDrawerOpen}
        zoomPxPerSec={zoomPxPerSec}
        height={timelineHeight}
        onSelectClip={handleSelectSingleFromTimeline}
        onSelectClips={handleSelectClipsFromTimeline}
        onSeek={handleSeek}
        onZoomChange={setZoomPxPerSec}
        onSplitAtPlayhead={handleSplitAtPlayhead}
        onDeleteSelected={handleDeleteSelected}
        onDuplicateSelected={handleDuplicateSelected}
        onFreezeSelected={() => selectedClipId && handleToggleFreeze(selectedClipId)}
        onToggleCropMode={handleToggleCropMode}
        onToggleKeyframeDrawer={handleToggleKeyframeDrawer}
        onExtractSelectedFrame={() => handleOpenFrameExtractor(selectedClip?.mediaId ?? null)}
        onAddMarker={() =>
          commitChange((prev) => ({
            ...prev,
            markers: [
              ...prev.markers,
              {
                id: uid('mk'),
                time: playTimeRef.current,
                label: `Marker ${prev.markers.length + 1}`,
                color: '#f59e0b',
              },
            ],
          }))
        }
        onDeleteMarker={(id) =>
          commitChange((prev) => ({
            ...prev,
            markers: prev.markers.filter((m) => m.id !== id),
          }))
        }
        onToggleSnap={() =>
          commitChange(
            (prev) => ({
              ...prev,
              settings: { ...prev.settings, snapEnabled: !prev.settings.snapEnabled },
            }),
            false
          )
        }
        onAddTrack={(kind: TrackKind) => {
          commitChange((prev) => {
            const count = prev.tracks.filter((t) => t.kind === kind).length + 1;
            const name = `${kind.charAt(0).toUpperCase() + kind.slice(1)} ${count}`;
            const newTrack = {
              id: uid(`track-${kind}`),
              name,
              kind,
              visible: true,
              locked: false,
              muted: false,
              solo: false,
            };
            const tracks =
              kind === 'audio' ? [...prev.tracks, newTrack] : [newTrack, ...prev.tracks];
            return { ...prev, tracks };
          });
        }}
        onRemoveTrack={(trackId) => {
          commitChange((prev) => ({
            ...prev,
            tracks: prev.tracks.filter((t) => t.id !== trackId),
            clips: prev.clips.filter((c) => c.trackId !== trackId),
          }));
        }}
        onToggleTrackFlag={(trackId, flag) => {
          commitChange(
            (prev) => ({
              ...prev,
              tracks: prev.tracks.map((t) =>
                t.id === trackId ? { ...t, [flag]: !t[flag] } : t
              ),
            }),
            false
          );
        }}
        onDropMediaOnTrack={(mediaId, trackId, time) => {
          const asset = projectRef.current.media.find((m) => m.id === mediaId);
          if (asset) addAssetToTrack(asset, trackId, time);
        }}
        onMoveClip={(clipId, newTrackId, newStartTime) => {
          setProject((prev) => ({
            ...prev,
            clips: prev.clips.map((c) =>
              c.id === clipId ? { ...c, trackId: newTrackId, startTime: newStartTime } : c
            ),
          }));
          setUnsaved(true);
        }}
        onTrimClip={handleTrimClip}
        onBeginHistoryBatch={beginHistoryBatch}
      />
            </>
          )}
        </>
      )}

      {/* Modals (lazy-loaded on demand to minimize startup time & RAM) */}
      <Suspense fallback={null}>
      {exportOpen && (
        <ExportModal
          project={project}
          onSaveExportConfig={(exportConfig) =>
            setProject((prev) => ({
              ...prev,
              settings: { ...prev.settings, exportConfig },
            }))
          }
          onSaveCustomPresets={(customResolutionPresets) =>
            commitChange(
              (prev) => ({
                ...prev,
                settings: { ...prev.settings, customResolutionPresets },
              }),
              false
            )
          }
          onClose={() => setExportOpen(false)}
        />
      )}
      {settingsOpen && (
        <SettingsModal
          settings={project.settings}
          initialTab={settingsInitialTab}
          cacheRuntimeContext={cacheRuntimeContext}
          onToast={showToast}
          onUpdate={(patch: Partial<EditorSettings>) =>
            commitChange((prev) => ({ ...prev, settings: { ...prev.settings, ...patch } }), false)
          }
          onChangePerformanceMode={handleChangePerformanceMode}
          onClearRenderCache={handleClearRenderCache}
          onClearUnusedProxies={handleClearUnusedProxies}
          onClearAutosave={() => {
            if (isTauriDesktop()) {
              void clearAutosaveDesktop();
            } else {
              clearAutosave();
            }
            setRecoveryCandidate(null);
            showToast('Cleared saved recovery data');
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {proxyManagerOpen && (
        <ProxyManagerModal
          media={project.media}
          settings={project.settings.proxy}
          queuePaused={proxyQueuePaused}
          onToggleQueuePaused={() => setProxyQueuePaused((p) => !p)}
          onChangePlaybackMode={(mode: ProxyPlaybackMode) => {
            commitChange(
              (prev) => ({
                ...prev,
                settings: {
                  ...prev.settings,
                  proxy: { ...prev.settings.proxy, playbackMode: mode },
                },
              }),
              false
            );
            showToast(
              mode === 'auto'
                ? 'Playback mode: Auto (Proxy / Original)'
                : mode === 'proxy'
                  ? 'Playback mode: Proxy'
                  : 'Playback mode: Original'
            );
          }}
          onGenerateProxy={(mediaId, heightOverride) => enqueueProxyGeneration(mediaId, heightOverride)}
          onCancelProxy={handleCancelProxy}
          onDeleteProxy={handleDeleteProxy}
          onGenerateAllMissing={handleGenerateAllMissingProxies}
          onClearUnused={handleClearUnusedProxies}
          onOpenSettings={() => {
            setProxyManagerOpen(false);
            setSettingsInitialTab('proxy');
            setSettingsOpen(true);
          }}
          onClose={() => setProxyManagerOpen(false)}
        />
      )}
      {desktopKitOpen && <DesktopKitModal onClose={() => setDesktopKitOpen(false)} />}
      {relinkOpen && (
        <RelinkModal
          media={project.media}
          onRelinkFiles={handleRelinkFiles}
          onClose={() => setRelinkOpen(false)}
        />
      )}
      {frameExtractorOpen && (
        <FrameExtractorModal
          project={project}
          initialPlayheadTime={playTimeRef.current}
          initialMediaId={frameExtractorMediaId}
          capturedFrames={capturedFrames}
          onRecordCapturedFrame={handleRecordCapturedFrame}
          onAddFrameToLibrary={handleAddExtractedFrameToLibrary}
          onOpenInThumbnailMaker={handleOpenInThumbnailMakerFromExtractor}
          onClose={() => setFrameExtractorOpen(false)}
        />
      )}
      {thumbnailMakerOpen && (
        <ThumbnailMakerModal
          project={project}
          initialPlayheadTime={playTimeRef.current}
          initialFrame={thumbnailInitialFrame}
          capturedFrames={capturedFrames}
          onRecordCapturedFrame={handleRecordCapturedFrame}
          onAddThumbnailToLibrary={handleAddThumbnailToLibrary}
          onClose={() => setThumbnailMakerOpen(false)}
        />
      )}
      </Suspense>

      {/* Brief non-blocking feedback toast */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-3.5 py-2 rounded-md bg-[#1c2330] border border-[#303c52] text-[12px] font-medium text-[#eef0f4] shadow-xl pointer-events-none">
          {toast}
        </div>
      )}
    </div>
  );
}
