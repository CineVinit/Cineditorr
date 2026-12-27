import React, { useEffect, useState } from 'react';
import {
  X,
  RotateCcw,
  Cpu,
  HardDrive,
  RefreshCw,
  Trash2,
  Activity,
  CheckCircle2,
  AlertCircle,
  MemoryStick,
  ShieldCheck,
  FolderOpen,
  Settings,
  Database,
  Clock,
  ExternalLink,
} from 'lucide-react';
import {
  EditorSettings,
  MemoryMode,
  PerformanceMode,
  PreviewResolution,
  ProxyCodec,
  ProxyPlaybackMode,
  ProxySettings,
} from '../types/editor';
import { PROXY_PRESETS } from '../engine/proxyEngine';
import {
  HwAccelDiagnostics,
  HwAccelMode,
  getCachedHwAccelDiagnostics,
  probeHwAccelCapabilities,
} from '../engine/hwAccel';
import { RenderCacheStats, backgroundRenderCache } from '../engine/renderCache';
import { PerformanceSnapshot, performanceManager } from '../engine/performanceManager';
import {
  MemoryManagerSnapshot,
  computeCacheAllocation,
  memoryBudgetManager,
} from '../engine/memoryManager';
import {
  AGE_PRESET_DAYS,
  AUTO_CLEANUP_INTERVAL_MS,
  MediaCachePreferences,
  MediaCacheRuntimeContext,
  UnifiedMediaCacheStatus,
  formatBytes,
  getDefaultMediaCachePreferences,
  getUnifiedMediaCacheStatus,
  loadPersistedMediaCachePreferences,
  persistMediaCachePreferences,
  runAutoCacheCleanup,
  validateMediaCachePreferences,
} from '../engine/mediaCacheManager';
import {
  changeMediaCacheDirNative,
  getCacheErrorLogNative,
  isTauriDesktop,
  openCacheDirInExplorerNative,
  pickFolderNative,
} from '../desktop/tauriBridge';
import { DeleteCacheDialog } from './DeleteCacheDialog';

export type PreferencesSection =
  | 'general'
  | 'performance'
  | 'memory'
  | 'media_cache'
  | 'cache_management';

interface SettingsModalProps {
  settings: EditorSettings;
  onUpdate: (patch: Partial<EditorSettings>) => void;
  onChangePerformanceMode?: (mode: PerformanceMode) => void;
  onClearRenderCache?: () => Promise<number> | number | void;
  onClearUnusedProxies?: () => Promise<void> | void;
  onClearAutosave: () => void;
  onClose: () => void;
  cacheRuntimeContext?: MediaCacheRuntimeContext;
  onToast?: (msg: string) => void;
  initialTab?: PreferencesSection | 'proxy';
}

const SHORTCUTS = [
  ['Space', 'Play / Pause'],
  ['Left / Right', 'Step 1 frame backward / forward'],
  ['Home / End', 'Jump to start / end'],
  ['S', 'Split selected clip at playhead'],
  ['C', 'Toggle live crop mode'],
  ['K', 'Toggle keyframe timeline'],
  ['Delete / Backspace', 'Delete selected clip'],
  ['Ctrl + Z', 'Undo'],
  ['Ctrl + Y / Shift+Ctrl+Z', 'Redo'],
  ['Ctrl + D', 'Duplicate selected clip'],
  ['Ctrl + S', 'Save project JSON'],
  ['M', 'Add timeline marker'],
];

const NAV_ITEMS: Array<{
  id: PreferencesSection;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'general', label: 'General', icon: Settings },
  { id: 'performance', label: 'Performance', icon: Cpu },
  { id: 'memory', label: 'Memory', icon: MemoryStick },
  { id: 'media_cache', label: 'Media Cache', icon: Database },
  { id: 'cache_management', label: 'Cache Management', icon: Clock },
];

function formatMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatGB(mb: number | null | undefined): string {
  if (typeof mb !== 'number' || !Number.isFinite(mb)) return 'Unavailable';
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${Math.round(mb)} MB`;
}

function formatSourceLabel(source: MemoryManagerSnapshot['system']['source']): string {
  switch (source) {
    case 'windows_api':
      return 'Windows API';
    case 'linux_proc':
      return 'Linux /proc';
    case 'browser_estimate':
      return 'Browser estimate';
    default:
      return 'Unavailable';
  }
}

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Never';
  return d.toLocaleString();
}

const DEFAULT_CTX: MediaCacheRuntimeContext = {
  activePaths: [],
  protectedMediaPaths: [],
  activeProxyCacheKeys: new Set<string>(),
};

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  onUpdate,
  onChangePerformanceMode,
  onClearRenderCache,
  onClearUnusedProxies,
  onClearAutosave,
  onClose,
  cacheRuntimeContext = DEFAULT_CTX,
  onToast,
  initialTab = 'general',
}) => {
  const normalizedInitial: PreferencesSection =
    initialTab === 'proxy' ? 'media_cache' : initialTab;
  const [section, setSection] = useState<PreferencesSection>(normalizedInitial);

  const px = settings.proxy;
  const isCustomRes = !PROXY_PRESETS.some((p) => p.height === px.resolution);
  const [customResOpen, setCustomResOpen] = useState(isCustomRes);

  const [perfSnap, setPerfSnap] = useState<PerformanceSnapshot>(() => performanceManager.getSnapshot());
  const [cacheStats, setCacheStats] = useState<RenderCacheStats>(() => backgroundRenderCache.getStats());
  const [memSnap, setMemSnap] = useState<MemoryManagerSnapshot>(() => memoryBudgetManager.getSnapshot());
  const [hwDiag, setHwDiag] = useState<HwAccelDiagnostics | null>(() => getCachedHwAccelDiagnostics());
  const [cachePrefs, setCachePrefs] = useState<MediaCachePreferences>(() => getDefaultMediaCachePreferences());
  const [cacheStatus, setCacheStatus] = useState<UnifiedMediaCacheStatus | null>(null);
  const [errorLog, setErrorLog] = useState<string>('');
  const [showErrorLog, setShowErrorLog] = useState(false);

  const [probingHw, setProbingHw] = useState(false);
  const [refreshingMem, setRefreshingMem] = useState(false);
  const [refreshingCache, setRefreshingCache] = useState(false);
  const [runningCleanup, setRunningCleanup] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [clearingProxies, setClearingProxies] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [pendingDir, setPendingDir] = useState<string | null>(null);
  const [movingDir, setMovingDir] = useState(false);
  const [dirError, setDirError] = useState<string | null>(null);
  const [customAgeInput, setCustomAgeInput] = useState<boolean>(
    () => !AGE_PRESET_DAYS.includes(30)
  );
  const [reserveDraft, setReserveDraft] = useState<string>('');

  const updateProxy = (patch: Partial<ProxySettings>) => {
    onUpdate({ proxy: { ...settings.proxy, ...patch } });
  };

  const refreshCacheOverview = async () => {
    setRefreshingCache(true);
    try {
      const next = await getUnifiedMediaCacheStatus(cacheRuntimeContext);
      setCacheStatus(next);
    } finally {
      setRefreshingCache(false);
    }
  };

  useEffect(() => {
    let active = true;
    loadPersistedMediaCachePreferences().then((loaded) => {
      if (!active) return;
      setCachePrefs(loaded);
      setCustomAgeInput(!(AGE_PRESET_DAYS as readonly number[]).includes(loaded.maxAgeDays));
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (section !== 'performance' && section !== 'memory') return;
    let active = true;
    const unsubMem = memoryBudgetManager.subscribe((next) => {
      if (active) setMemSnap(next);
    });
    const refresh = () => {
      if (!active) return;
      setPerfSnap(performanceManager.getSnapshot());
      setCacheStats(backgroundRenderCache.getStats());
      setMemSnap(memoryBudgetManager.getSnapshot());
    };
    refresh();
    const timer = window.setInterval(refresh, 2500);
    if (section === 'performance' && !getCachedHwAccelDiagnostics()) {
      setProbingHw(true);
      probeHwAccelCapabilities(false)
        .then((res) => {
          if (active) setHwDiag(res);
        })
        .finally(() => {
          if (active) setProbingHw(false);
        });
    }
    return () => {
      active = false;
      unsubMem();
      window.clearInterval(timer);
    };
  }, [section]);

  useEffect(() => {
    if (section !== 'media_cache' && section !== 'cache_management') return;
    void refreshCacheOverview();
    if (isTauriDesktop()) {
      getCacheErrorLogNative().then(setErrorLog).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section]);

  const updateCachePrefs = (patch: Partial<MediaCachePreferences>) => {
    setCachePrefs((prev) => {
      const next = validateMediaCachePreferences({ ...prev, ...patch });
      void persistMediaCachePreferences(next);
      return next;
    });
  };

  const handleRunHwProbe = async () => {
    setProbingHw(true);
    try {
      const res = await probeHwAccelCapabilities(true);
      setHwDiag(res);
    } finally {
      setProbingHw(false);
    }
  };

  const handleRefreshMemory = async () => {
    setRefreshingMem(true);
    try {
      await memoryBudgetManager.refreshSystemMemory();
      setMemSnap(memoryBudgetManager.getSnapshot());
      setPerfSnap(performanceManager.getSnapshot());
      setCacheStats(backgroundRenderCache.getStats());
    } finally {
      setRefreshingMem(false);
    }
  };

  const handleClearRenderCache = async () => {
    setClearingCache(true);
    try {
      if (onClearRenderCache) {
        await onClearRenderCache();
      } else {
        backgroundRenderCache.clear();
      }
      memoryBudgetManager.triggerEviction(
        memSnap.pressure,
        memSnap.allocation,
        'Manual cache cleanup',
        true
      );
      setCacheStats(backgroundRenderCache.getStats());
      setMemSnap(memoryBudgetManager.getSnapshot());
    } finally {
      setClearingCache(false);
    }
  };

  const handleClearProxies = async () => {
    if (!onClearUnusedProxies) return;
    setClearingProxies(true);
    try {
      await onClearUnusedProxies();
      await refreshCacheOverview();
    } finally {
      setClearingProxies(false);
    }
  };

  const handlePerformanceModeChange = (mode: PerformanceMode) => {
    if (onChangePerformanceMode) {
      onChangePerformanceMode(mode);
    } else {
      const budget = performanceManager.setMode(mode);
      onUpdate({
        performanceMode: mode,
        maxThumbCache: budget.maxThumbCache,
        previewResolution: mode === 'auto' ? settings.previewResolution : budget.defaultPreviewRes,
      });
    }
    setPerfSnap(performanceManager.getSnapshot());
    setCacheStats(backgroundRenderCache.getStats());
  };

  const handleMemoryModeChange = (mode: MemoryMode) => {
    const applied = memoryBudgetManager.applyPreferences({ mode });
    const nextAlloc = computeCacheAllocation(
      applied,
      memoryBudgetManager.getSystemSnapshot(),
      memoryBudgetManager.getPressure(),
      settings.renderCacheMaxMB ?? null
    );
    onUpdate({
      memory: applied,
      maxThumbCache: nextAlloc.maxThumbCache,
      waveformSamples: nextAlloc.waveformSamples,
    });
    setReserveDraft('');
    setMemSnap(memoryBudgetManager.getSnapshot());
    setPerfSnap(performanceManager.getSnapshot());
    setCacheStats(backgroundRenderCache.getStats());
  };

  const handleReservedChange = (reservedMB: number) => {
    const applied = memoryBudgetManager.applyPreferences({
      mode: 'manual',
      reservedMB,
    });
    const nextAlloc = computeCacheAllocation(
      applied,
      memoryBudgetManager.getSystemSnapshot(),
      memoryBudgetManager.getPressure(),
      settings.renderCacheMaxMB ?? null
    );
    onUpdate({
      memory: applied,
      maxThumbCache: nextAlloc.maxThumbCache,
      waveformSamples: nextAlloc.waveformSamples,
    });
    setMemSnap(memoryBudgetManager.getSnapshot());
    setPerfSnap(performanceManager.getSnapshot());
  };

  const handleRestoreMemoryDefaults = () => {
    const defaults = memoryBudgetManager.restoreDefaults();
    const nextAlloc = memoryBudgetManager.getAllocation();
    onUpdate({
      memory: defaults,
      maxThumbCache: nextAlloc.maxThumbCache,
      waveformSamples: nextAlloc.waveformSamples,
    });
    setReserveDraft('');
    setMemSnap(memoryBudgetManager.getSnapshot());
    setPerfSnap(performanceManager.getSnapshot());
    onToast?.('Restored default memory preferences');
  };

  const handlePickCacheDir = async () => {
    setDirError(null);
    if (!isTauriDesktop()) {
      setDirError('Custom disk cache folders are available in the Windows desktop app.');
      return;
    }
    const picked = await pickFolderNative('Select CineEditor Media Cache Folder');
    if (picked) {
      setPendingDir(picked);
    }
  };

  const handleConfirmChangeDir = async (mode: 'move' | 'recreate') => {
    if (!pendingDir) return;
    setMovingDir(true);
    setDirError(null);
    try {
      const res = await changeMediaCacheDirNative(pendingDir, mode);
      updateProxy({ storageLocation: res.cacheDir });
      setPendingDir(null);
      await refreshCacheOverview();
      onToast?.(
        res.recreated
          ? 'Cache directory updated (fresh folders created)'
          : `Moved ${res.movedCount} cache file(s) (${formatBytes(res.movedBytes)})`
      );
    } catch (err) {
      setDirError(err instanceof Error ? err.message : 'Failed to change cache directory.');
    } finally {
      setMovingDir(false);
    }
  };

  const handleOpenInExplorer = async () => {
    if (!isTauriDesktop()) return;
    try {
      await openCacheDirInExplorerNative();
    } catch (err) {
      setDirError(err instanceof Error ? err.message : 'Unable to open folder.');
    }
  };

  const handleRunCleanupNow = async () => {
    setRunningCleanup(true);
    try {
      const res = await runAutoCacheCleanup(cachePrefs, cacheRuntimeContext);
      setCachePrefs(res.updatedPrefs);
      await refreshCacheOverview();
      if (isTauriDesktop()) {
        getCacheErrorLogNative().then(setErrorLog).catch(() => undefined);
      }
      onToast?.(
        res.deletedCount > 0
          ? `Cleaned ${res.deletedCount} cache item(s) (${formatBytes(res.freedBytes)} freed)`
          : 'No expired or over-limit cache files needed cleanup'
      );
    } finally {
      setRunningCleanup(false);
    }
  };

  const handleRestoreCacheDefaults = () => {
    const defaults = getDefaultMediaCachePreferences();
    setCachePrefs(defaults);
    setCustomAgeInput(false);
    void persistMediaCachePreferences(defaults);
    onToast?.('Restored default cache cleanup policies');
  };

  const hwMode: HwAccelMode = settings.hwAccelMode ?? 'auto';
  const previewQuality = settings.previewQuality ?? 'balanced';
  const renderCacheEnabled = settings.renderCacheEnabled ?? true;
  const renderCacheMaxMB =
    settings.renderCacheMaxMB ?? Math.max(8, Math.round(cacheStats.maxBytes / (1024 * 1024)));

  const { system, bounds, allocation, pressure, usage, preferences } = memSnap;
  const cinePct = Math.max(
    4,
    Math.min(96, Math.round((allocation.cineBudgetMB / Math.max(1, bounds.totalMB)) * 100))
  );
  const reservePct = 100 - cinePct;
  const sliderValue =
    preferences.mode === 'manual' ? preferences.reservedMB : allocation.reservedForOtherMB;

  const pressureBadgeClass =
    pressure === 'critical'
      ? 'border-rose-500/50 bg-rose-500/20 text-rose-200'
      : pressure === 'high'
        ? 'border-orange-500/40 bg-orange-500/15 text-orange-200'
        : pressure === 'moderate'
          ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
          : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';

  const configuredMaxBytes = cachePrefs.maxCacheMB * 1024 * 1024;
  const cacheUsagePct = Math.min(
    100,
    Math.round(((cacheStatus?.diskCacheBytes ?? 0) / Math.max(1, configuredMaxBytes)) * 100)
  );
  const diskFreePct =
    cacheStatus?.freeDiskBytes != null && cacheStatus.totalDiskBytes
      ? Math.round((cacheStatus.freeDiskBytes / cacheStatus.totalDiskBytes) * 100)
      : null;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
      <div className="w-full max-w-4xl h-[86vh] max-h-[700px] flex flex-col rounded-xl bg-[#13121e] border border-[#2b2742] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="shrink-0 px-5 py-3.5 border-b border-[#252238] bg-[#100f1a] flex items-center justify-between">
          <div>
            <h2 className="text-[14px] font-semibold text-[#f7f6fc]">Preferences</h2>
            <p className="text-[10.5px] text-[#8e87b0]">
              General, hardware performance, memory budgets, and media cache management
            </p>
          </div>
          <button
            onClick={onClose}
            className="text-[#8e87b0] hover:text-white"
            aria-label="Close preferences"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body: Left Sidebar + Right Panel */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row">
          <nav
            aria-label="Preferences sections"
            className="shrink-0 md:w-48 bg-[#100f1a] border-b md:border-b-0 md:border-r border-[#252238] p-2 flex md:flex-col gap-1 overflow-x-auto"
          >
            {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
              const active = section === id;
              return (
                <button
                  key={id}
                  onClick={() => setSection(id)}
                  className={`flex items-center gap-2 px-3 py-2 rounded-lg text-[12px] font-medium whitespace-nowrap transition-colors text-left ${
                    active
                      ? 'bg-[#7c3aed]/22 text-white border border-[#8b5cf6]/50'
                      : 'text-[#9e96c2] hover:text-white hover:bg-[#1a1829] border border-transparent'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>

          {/* Content Pane */}
          <div className="flex-1 min-w-0 min-h-0 p-5 overflow-y-auto overscroll-contain space-y-4 text-[12px]">
            {section === 'general' && (
              <>
                <h3 className="text-[13px] font-semibold text-[#f3f1fc]">General & Shortcuts</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="text-[11px] text-[#9e96c2]">Default Preview Resolution</label>
                    <select
                      value={settings.previewResolution}
                      onChange={(e) =>
                        onUpdate({ previewResolution: Number(e.target.value) as PreviewResolution })
                      }
                      className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-2 text-white outline-none"
                    >
                      <option value={144}>144p (Minimum RAM / Celeron)</option>
                      <option value={240}>240p (Ultra-light)</option>
                      <option value={360}>360p (Low-RAM Default)</option>
                      <option value={480}>480p (Balanced)</option>
                      <option value={720}>720p (High Quality)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] text-[#9e96c2]">Project Frame Rate</label>
                    <select
                      value={settings.fps}
                      onChange={(e) => onUpdate({ fps: Number(e.target.value) as 24 | 25 | 30 })}
                      className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-2 text-white outline-none"
                    >
                      <option value={24}>24 FPS</option>
                      <option value={25}>25 FPS</option>
                      <option value={30}>30 FPS</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] text-[#9e96c2]">Autosave Interval</label>
                    <select
                      value={settings.autosaveSeconds}
                      onChange={(e) => onUpdate({ autosaveSeconds: Number(e.target.value) })}
                      className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-2 text-white outline-none"
                    >
                      <option value={10}>Every 10 seconds</option>
                      <option value={15}>Every 15 seconds</option>
                      <option value={30}>Every 30 seconds</option>
                      <option value={60}>Every 60 seconds</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] text-[#9e96c2]">Canvas Background</label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={settings.backgroundColor}
                        onChange={(e) => onUpdate({ backgroundColor: e.target.value })}
                        className="w-10 h-9 rounded border border-[#302c49] bg-transparent cursor-pointer"
                      />
                      <span className="font-mono text-[11px] text-[#d4cff0]">
                        {settings.backgroundColor.toUpperCase()}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] text-[#9e96c2]">
                      Waveform Resolution ({settings.waveformSamples})
                    </label>
                    <input
                      type="range"
                      min={60}
                      max={320}
                      step={20}
                      value={settings.waveformSamples}
                      onChange={(e) => onUpdate({ waveformSamples: Number(e.target.value) })}
                      className="w-full studio-slider mt-2"
                    />
                  </div>

                  <div className="flex items-end pb-1">
                    <button
                      onClick={onClearAutosave}
                      className="flex items-center gap-1.5 px-3 py-2 rounded-md bg-[#1d1b2d] hover:bg-[#2a2640] border border-[#302c49] text-[11px] font-medium text-[#e4e0f5]"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Clear Saved Recovery Data
                    </button>
                  </div>
                </div>

                <div className="pt-3 border-t border-[#252238]">
                  <h4 className="text-[12px] font-semibold text-[#f3f1fc] mb-2.5">Keyboard Shortcuts</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-[11px]">
                    {SHORTCUTS.map(([keys, desc]) => (
                      <div key={keys} className="flex items-center justify-between gap-2 py-0.5">
                        <span className="text-[#9e96c2]">{desc}</span>
                        <span className="font-mono text-[#ece9f8] bg-[#1c1a2c] border border-[#2f2b48] px-1.5 py-0.5 rounded whitespace-nowrap">
                          {keys}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}

            {section === 'performance' && (
              <>
                <div className="flex items-center justify-between">
                  <h3 className="text-[13px] font-semibold text-[#f3f1fc]">Performance & Hardware</h3>
                  <span className={`text-[10px] font-mono px-2 py-0.5 rounded border ${pressureBadgeClass}`}>
                    Pressure: {pressure}
                  </span>
                </div>

                <div className="rounded-lg bg-[#100f1a] border border-[#27233d] p-3.5 space-y-2.5">
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#f3f1fc]">
                    <Activity className="w-3.5 h-3.5 text-[#a78bfa]" />
                    <span>Detected Hardware & Playback Engine</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                    <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5">
                      <div className="text-[#8e87b0] text-[10px]">RAM / Tier</div>
                      <div className="font-mono text-[#f3f1fc]">
                        {formatGB(system.totalMB)} · {perfSnap.budget.label}
                      </div>
                    </div>
                    <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5">
                      <div className="text-[#8e87b0] text-[10px]">CPU Cores</div>
                      <div className="font-mono text-[#f3f1fc]">
                        {perfSnap.hardwareConcurrency ?? 'Unknown'}
                      </div>
                    </div>
                    <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5">
                      <div className="text-[#8e87b0] text-[10px]">JS Heap</div>
                      <div className="font-mono text-[#f3f1fc]">
                        {perfSnap.heapUsedMB !== null ? `${perfSnap.heapUsedMB} MB` : 'N/A'}
                      </div>
                    </div>
                    <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5">
                      <div className="text-[#8e87b0] text-[10px]">Decoders</div>
                      <div className="font-mono text-[#f3f1fc]">
                        {perfSnap.videoDecoders}V · {perfSnap.audioDecoders}A
                      </div>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="space-y-1">
                    <label className="text-[11px] text-[#9e96c2]">Performance Profile</label>
                    <select
                      value={settings.performanceMode ?? 'auto'}
                      onChange={(e) => handlePerformanceModeChange(e.target.value as PerformanceMode)}
                      className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-2 text-white outline-none"
                    >
                      <option value="auto">Auto (Detected: {perfSnap.budget.label})</option>
                      <option value="ultra_low">Low-End / 2 GB RAM (Ultra Low)</option>
                      <option value="low">Balanced / 4 GB RAM (Low)</option>
                      <option value="balanced">Quality / 8 GB+ RAM (Balanced)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] text-[#9e96c2]">Preview Quality Cap</label>
                    <select
                      value={previewQuality}
                      onChange={(e) =>
                        onUpdate({
                          previewQuality: e.target.value as 'performance' | 'balanced' | 'quality',
                        })
                      }
                      className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-2 text-white outline-none"
                    >
                      <option value="performance">Performance (Cap ≤360p, fastest scrub)</option>
                      <option value="balanced">Balanced (Cap ≤480p)</option>
                      <option value="quality">High Quality (Up to 720p)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] text-[#9e96c2]">Proxy Quality Default</label>
                    <select
                      value={String(px.resolution)}
                      onChange={(e) => updateProxy({ resolution: Number(e.target.value) })}
                      className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-2 text-white outline-none"
                    >
                      {PROXY_PRESETS.map((p) => (
                        <option key={p.height} value={String(p.height)}>
                          {p.label} — {p.desc.split('(')[0].trim()}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] text-[#9e96c2]">Hardware Acceleration Mode</label>
                    <select
                      value={hwMode}
                      onChange={(e) => onUpdate({ hwAccelMode: e.target.value as HwAccelMode })}
                      className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-2 text-white outline-none"
                    >
                      <option value="auto">Auto (Use detected HW, else fallback)</option>
                      <option value="hardware">Prefer Hardware (QSV / D3D11VA / MF)</option>
                      <option value="software">Software Only (Most compatible)</option>
                    </select>
                  </div>
                </div>

                {/* Hardware Diagnostics */}
                <div className="rounded-lg bg-[#100f1a] border border-[#27233d] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#f3f1fc]">
                      <Cpu className="w-3.5 h-3.5 text-[#a78bfa]" />
                      <span>Hardware Acceleration Diagnostics</span>
                    </div>
                    <button
                      onClick={() => void handleRunHwProbe()}
                      disabled={probingHw}
                      className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#1d1b2d] hover:bg-[#2a2640] border border-[#343050] text-[11px] text-[#ece9f8] disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${probingHw ? 'animate-spin' : ''}`} />
                      {probingHw ? 'Probing...' : 'Run Hardware Probe'}
                    </button>
                  </div>

                  {hwDiag ? (
                    <div className="space-y-2 text-[11px]">
                      <p className="text-[#d4cff0]">{hwDiag.activeSummary}</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 font-mono text-[10px] text-[#b4add6]">
                        <div>GPU: {hwDiag.gpuRenderer || 'Not reported'}</div>
                        <div>FFmpeg: {hwDiag.ffmpegAvailable ? 'Available' : hwDiag.environment === 'browser' ? 'Desktop app only' : 'Not found (use Export → Locate FFmpeg)'}</div>
                        <div>QSV: {hwDiag.intelQsvDetected ? 'Detected' : 'Not detected'}</div>
                        <div>D3D11VA / MF: {hwDiag.d3d11vaDetected || hwDiag.windowsMfDetected ? 'Detected' : 'Not detected'}</div>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 pt-1">
                        {hwDiag.codecs.map((c) => (
                          <div
                            key={c.codec}
                            className="flex items-center justify-between rounded bg-[#171525] border border-[#26223c] px-2 py-1 text-[10px]"
                          >
                            <span className="text-[#d4cff0]">{c.label}</span>
                            <span className="flex items-center gap-1 font-mono text-[#a8a0cc]">
                              {c.supported ? (
                                <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                              ) : (
                                <AlertCircle className="w-3 h-3 text-amber-400" />
                              )}
                              {c.powerEfficient ? 'HW' : c.supported ? 'SW' : 'No'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11px] text-[#8e87b0]">
                      Run the probe to inspect real GPU renderer, codec decoding support, and native FFmpeg acceleration flags.
                    </p>
                  )}
                </div>

                {/* Background Render Cache */}
                <div className="rounded-lg bg-[#100f1a] border border-[#27233d] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#f3f1fc]">
                      <HardDrive className="w-3.5 h-3.5 text-[#a78bfa]" />
                      <span>Background Render Cache</span>
                    </div>
                    <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-[#d4cff0]">
                      <input
                        type="checkbox"
                        checked={renderCacheEnabled}
                        onChange={(e) => {
                          backgroundRenderCache.setEnabled(e.target.checked);
                          onUpdate({ renderCacheEnabled: e.target.checked });
                          setCacheStats(backgroundRenderCache.getStats());
                        }}
                        className="w-3.5 h-3.5 accent-[#7c3aed]"
                      />
                      Enabled
                    </label>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[11px] text-[#9e96c2]">Limit (MB, capped by Memory Budget)</label>
                      <input
                        type="number"
                        min={8}
                        max={256}
                        step={4}
                        value={renderCacheMaxMB}
                        onChange={(e) => {
                          const mb = Math.max(8, Math.min(256, Number(e.target.value) || 20));
                          backgroundRenderCache.setCustomMaxMB(mb);
                          memoryBudgetManager.setUserRenderCacheCapMB(mb);
                          onUpdate({ renderCacheMaxMB: mb });
                          setCacheStats(backgroundRenderCache.getStats());
                        }}
                        className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-1.5 font-mono text-white outline-none"
                      />
                    </div>
                    <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5 flex flex-col justify-center">
                      <div className="text-[#8e87b0] text-[10px]">Usage · Hits / Misses</div>
                      <div className="font-mono text-[#f3f1fc] text-[11px]">
                        {formatMB(cacheStats.usedBytes)} / {formatMB(cacheStats.maxBytes)} · {cacheStats.hits}/{cacheStats.misses}
                      </div>
                    </div>
                  </div>
                </div>
              </>
            )}

            {section === 'memory' && (
              <>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-[13px] font-semibold text-[#f3f1fc]">Memory</h3>
                    <p className="text-[10.5px] text-[#8e87b0]">
                      Source: {formatSourceLabel(system.source)} · Governs CineEditor caches and background work
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`text-[10px] font-mono px-2 py-0.5 rounded border ${pressureBadgeClass}`}>
                      Pressure: {pressure}
                    </span>
                    <button
                      onClick={() => void handleRefreshMemory()}
                      disabled={refreshingMem}
                      className="flex items-center gap-1 px-2 py-1 rounded bg-[#1d1b2d] hover:bg-[#2a2640] border border-[#343050] text-[10px] text-[#ece9f8] disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${refreshingMem ? 'animate-spin' : ''}`} />
                      Refresh
                    </button>
                  </div>
                </div>

                {/* Live RAM Overview Bar */}
                <div className="rounded-lg bg-[#100f1a] border border-[#27233d] p-3.5 space-y-3">
                  <div className="space-y-1.5">
                    <div className="h-3 w-full rounded overflow-hidden bg-[#1e1b2f] flex border border-[#2f2a48]">
                      <div
                        className="h-full bg-[#7c3aed] transition-all"
                        style={{ width: `${cinePct}%` }}
                      />
                      <div
                        className="h-full bg-[#38bdf8]/45 transition-all"
                        style={{ width: `${reservePct}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[#b4add6]">
                      <span className="flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-sm bg-[#7c3aed] inline-block" />
                        CineEditor budget:{' '}
                        <strong className="font-mono text-white">{formatGB(allocation.cineBudgetMB)}</strong>
                        {allocation.effectiveBudgetMB < allocation.cineBudgetMB && (
                          <span className="font-mono text-amber-300">
                            (active: {formatGB(allocation.effectiveBudgetMB)})
                          </span>
                        )}
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-sm bg-[#38bdf8]/60 inline-block" />
                        Reserved for other apps:{' '}
                        <strong className="font-mono text-white">{formatGB(allocation.reservedForOtherMB)}</strong>
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
                    <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5">
                      <div className="text-[#8e87b0] text-[10px]">Total Installed RAM</div>
                      <div className="font-mono text-[#f3f1fc]">{formatGB(system.totalMB)}</div>
                    </div>
                    <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5">
                      <div className="text-[#8e87b0] text-[10px]">Available System RAM</div>
                      <div className="font-mono text-[#f3f1fc]">
                        {system.availableMB !== null ? formatGB(system.availableMB) : 'Unavailable'}
                      </div>
                    </div>
                    <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5">
                      <div className="text-[#8e87b0] text-[10px]">CineEditor Process</div>
                      <div className="font-mono text-[#f3f1fc]">
                        {system.processWorkingSetMB !== null
                          ? formatGB(system.processWorkingSetMB)
                          : system.heapUsedMB !== null
                            ? `${system.heapUsedMB} MB heap`
                            : 'Unavailable'}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Mode Selector */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'auto' as const, title: 'Automatic', desc: 'Adapts cache & buffer budgets to live memory pressure.' },
                      { id: 'manual' as const, title: 'Manual', desc: 'Uses your reserved-RAM slider for safe budget control.' },
                      { id: 'low_memory' as const, title: 'Low Memory', desc: 'Smaller caches, fewer decoded frames, throttled background work.' },
                    ] as const
                  ).map((opt) => {
                    const active = preferences.mode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        onClick={() => handleMemoryModeChange(opt.id)}
                        className={`text-left rounded-lg p-2.5 border transition-colors ${
                          active
                            ? 'bg-[#7c3aed]/20 border-[#8b5cf6] text-white'
                            : 'bg-[#171525] border-[#28243f] text-[#b8b1d9] hover:border-[#4b4372]'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[11px] font-semibold">
                          <span>{opt.title}</span>
                          {active && <ShieldCheck className="w-3.5 h-3.5 text-[#a78bfa]" />}
                        </div>
                        <p className="text-[10px] text-[#968eb8] mt-1 leading-snug">{opt.desc}</p>
                      </button>
                    );
                  })}
                </div>

                {/* Slider + Numerical Input */}
                <div className="rounded-lg bg-[#100f1a] border border-[#27233d] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <label htmlFor="reserve-ram-slider" className="text-[12px] font-semibold text-[#f3f1fc]">
                      RAM reserved for other applications
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={Number((bounds.minReservedMB / 1024).toFixed(2))}
                        max={Number((bounds.maxReservedMB / 1024).toFixed(2))}
                        step={0.125}
                        value={reserveDraft !== '' ? reserveDraft : (sliderValue / 1024).toFixed(2)}
                        onChange={(e) => setReserveDraft(e.target.value)}
                        onBlur={() => {
                          const gb = parseFloat(reserveDraft);
                          setReserveDraft('');
                          if (Number.isFinite(gb)) {
                            handleReservedChange(Math.round(gb * 1024));
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            const gb = parseFloat(reserveDraft);
                            setReserveDraft('');
                            if (Number.isFinite(gb)) {
                              handleReservedChange(Math.round(gb * 1024));
                            }
                          }
                        }}
                        aria-label="RAM reserved in GB"
                        className="w-20 bg-[#1c1a2c] border border-[#302c49] rounded px-2 py-1 text-right font-mono text-[11px] text-white outline-none"
                      />
                      <span className="text-[11px] text-[#9e96c2] font-mono">GB</span>
                    </div>
                  </div>
                  <input
                    id="reserve-ram-slider"
                    type="range"
                    min={bounds.minReservedMB}
                    max={bounds.maxReservedMB}
                    step={bounds.stepMB}
                    value={Math.max(bounds.minReservedMB, Math.min(bounds.maxReservedMB, sliderValue))}
                    onChange={(e) => {
                      setReserveDraft('');
                      handleReservedChange(Number(e.target.value));
                    }}
                    className="w-full studio-slider"
                  />
                  <div className="flex items-center justify-between text-[10px] font-mono text-[#8e87b0]">
                    <span>Min: {formatGB(bounds.minReservedMB)}</span>
                    <span>Recommended: {formatGB(bounds.recommendedReservedMB)}</span>
                    <span>Max: {formatGB(bounds.maxReservedMB)}</span>
                  </div>
                  <p className="text-[10px] text-[#8e87b0] leading-relaxed">
                    This budget controls CineEditor’s own caches and background tasks — it does not lock physical RAM or call VirtualLock.
                  </p>
                </div>

                {/* Live Cache Budgets */}
                <div className="rounded-lg bg-[#100f1a] border border-[#27233d] p-3.5 space-y-2.5">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
                    <div className="rounded bg-[#171525] border border-[#26223c] px-2 py-1.5">
                      <div className="text-[#8e87b0]">Render Cache</div>
                      <div className="font-mono text-[#f3f1fc]">
                        {formatMB(usage.renderCacheBytes)} / {allocation.renderCacheMaxMB} MB
                      </div>
                    </div>
                    <div className="rounded bg-[#171525] border border-[#26223c] px-2 py-1.5">
                      <div className="text-[#8e87b0]">Decoders</div>
                      <div className="font-mono text-[#f3f1fc]">
                        {usage.videoDecoders}/{allocation.maxVideoDecoders}V · {usage.audioDecoders}/{allocation.maxAudioDecoders}A
                      </div>
                    </div>
                    <div className="rounded bg-[#171525] border border-[#26223c] px-2 py-1.5">
                      <div className="text-[#8e87b0]">Thumbs / Masks</div>
                      <div className="font-mono text-[#f3f1fc]">
                        {allocation.maxThumbCache} / {usage.cornerMaskEntries}/{allocation.maxCornerMaskCache}
                      </div>
                    </div>
                    <div className="rounded bg-[#171525] border border-[#26223c] px-2 py-1.5">
                      <div className="text-[#8e87b0]">Proxy Jobs</div>
                      <div className="font-mono text-[#f3f1fc]">
                        {allocation.maxProxyConcurrentJobs === 0 ? 'Paused' : `${allocation.maxProxyConcurrentJobs} max`}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => void handleClearRenderCache()}
                      disabled={clearingCache}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#1d1b2d] hover:bg-[#2a2640] border border-[#302c49] text-[11px] text-[#ece9f8] disabled:opacity-50"
                    >
                      <Trash2 className="w-3 h-3" />
                      {clearingCache ? 'Freeing...' : 'Free Unused Cache Now'}
                    </button>
                    <button
                      onClick={handleRestoreMemoryDefaults}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#1d1b2d] hover:bg-[#2a2640] border border-[#302c49] text-[11px] text-[#ece9f8]"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Restore Defaults
                    </button>
                  </div>
                </div>
              </>
            )}

            {section === 'media_cache' && (
              <>
                <div className="flex items-center justify-between">
                  <h3 className="text-[13px] font-semibold text-[#f3f1fc]">Media Cache</h3>
                  <button
                    onClick={() => void refreshCacheOverview()}
                    disabled={refreshingCache}
                    className="flex items-center gap-1 px-2 py-1 rounded bg-[#1d1b2d] hover:bg-[#2a2640] border border-[#343050] text-[10px] text-[#ece9f8] disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${refreshingCache ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>

                {/* Cache Location & Disk Space */}
                <div className="rounded-lg bg-[#100f1a] border border-[#27233d] p-3.5 space-y-3">
                  <div className="space-y-1">
                    <label className="text-[11px] text-[#9e96c2]">Current Media Cache Directory</label>
                    <div className="flex flex-wrap sm:flex-nowrap gap-2">
                      <input
                        readOnly
                        value={cacheStatus?.cacheDir ?? px.storageLocation}
                        className="flex-1 min-w-0 bg-[#171525] border border-[#26223c] rounded-md px-2.5 py-2 font-mono text-[10.5px] text-[#d4cff0] outline-none"
                      />
                      <button
                        onClick={() => void handlePickCacheDir()}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#1d1b2d] hover:bg-[#2a2640] border border-[#302c49] text-[11px] text-white whitespace-nowrap"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        Browse...
                      </button>
                      <button
                        onClick={() => void handleOpenInExplorer()}
                        disabled={!isTauriDesktop()}
                        title={isTauriDesktop() ? 'Open in Windows Explorer' : 'Available in desktop app'}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#1d1b2d] hover:bg-[#2a2640] border border-[#302c49] text-[11px] text-[#ece9f8] whitespace-nowrap disabled:opacity-40"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Open
                      </button>
                    </div>
                    {dirError && <p className="text-[10.5px] text-rose-300">{dirError}</p>}
                  </div>

                  {/* Move vs Recreate confirmation */}
                  {pendingDir && (
                    <div className="rounded-lg bg-[#1c1830] border border-[#8b5cf6]/50 p-3 space-y-2">
                      <div className="text-[11px] text-[#f3f1fc]">
                        Change cache folder to <span className="font-mono text-[#ddd6fe] break-all">{pendingDir}</span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          onClick={() => void handleConfirmChangeDir('move')}
                          disabled={movingDir}
                          className="px-3 py-1.5 rounded bg-[#7c3aed] hover:bg-[#8b5cf6] text-white text-[11px] font-semibold disabled:opacity-50"
                        >
                          {movingDir ? 'Moving...' : 'Move Existing Cache'}
                        </button>
                        <button
                          onClick={() => void handleConfirmChangeDir('recreate')}
                          disabled={movingDir}
                          className="px-3 py-1.5 rounded bg-[#24203b] hover:bg-[#312c4f] text-[#ece9f8] text-[11px] disabled:opacity-50"
                        >
                          Start Fresh (Recreate)
                        </button>
                        <button
                          onClick={() => setPendingDir(null)}
                          disabled={movingDir}
                          className="px-3 py-1.5 rounded text-[#9e96c2] hover:text-white text-[11px]"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                    <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5">
                      <div className="text-[#8e87b0] text-[10px]">Total Cache Size</div>
                      <div className="font-mono text-[#f3f1fc]">
                        {formatBytes(cacheStatus?.totalCacheBytes ?? 0)}
                      </div>
                    </div>
                    <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5">
                      <div className="text-[#8e87b0] text-[10px]">Available Disk Space</div>
                      <div className="font-mono text-[#f3f1fc]">
                        {cacheStatus?.freeDiskBytes != null
                          ? `${formatBytes(cacheStatus.freeDiskBytes)}${diskFreePct !== null ? ` (${diskFreePct}%)` : ''}`
                          : 'Desktop app only'}
                      </div>
                    </div>
                    <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5">
                      <div className="text-[#8e87b0] text-[10px]">Recoverable</div>
                      <div className="font-mono text-[#ddd6fe]">
                        {formatBytes(cacheStatus?.recoverableBytes ?? 0)}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => setDeleteDialogOpen(true)}
                      className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-rose-600/85 hover:bg-rose-500 text-white text-[11px] font-semibold"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete Media Cache Files...
                    </button>
                    {onClearUnusedProxies && (
                      <button
                        onClick={() => void handleClearProxies()}
                        disabled={clearingProxies}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#1d1b2d] hover:bg-[#2a2640] border border-[#302c49] text-[11px] text-[#ece9f8] disabled:opacity-50"
                      >
                        {clearingProxies ? 'Cleaning...' : 'Clear Unused Proxies'}
                      </button>
                    )}
                  </div>
                </div>

                {/* 7 Separate Cache Categories */}
                <div className="rounded-lg bg-[#100f1a] border border-[#27233d] p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-semibold text-[#f3f1fc]">Cache Categories (7)</span>
                    <span className="text-[10px] text-[#8e87b0]">
                      Manifest: {cacheStatus?.manifestHealthy === false ? 'Rebuilt safely' : 'Healthy'}
                    </span>
                  </div>
                  <div className="divide-y divide-[#221f36]">
                    {(cacheStatus?.categories ?? []).map((cat) => (
                      <div key={cat.id} className="py-2 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-[11.5px] font-medium text-[#ece9f8]">{cat.label}</div>
                          <div className="text-[10px] text-[#8e87b0]">{cat.description}</div>
                        </div>
                        <div className="text-right font-mono shrink-0">
                          <div className="text-[11px] text-[#f3f1fc]">
                            {formatBytes(cat.diskBytes + cat.memoryBytes)}
                          </div>
                          <div className="text-[9.5px] text-[#8e87b0]">
                            {cat.itemCount} items{cat.tempFileCount > 0 ? ` · ${cat.tempFileCount} tmp` : ''}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Proxy Settings (kept accessible from Media Cache) */}
                <div className="rounded-lg bg-[#100f1a] border border-[#27233d] p-3.5 space-y-3">
                  <h4 className="text-[12px] font-semibold text-[#f3f1fc]">Proxy Media Settings</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[11px] text-[#9e96c2]">Proxy Resolution</label>
                      <select
                        value={customResOpen ? 'custom' : String(px.resolution)}
                        onChange={(e) => {
                          if (e.target.value === 'custom') setCustomResOpen(true);
                          else {
                            setCustomResOpen(false);
                            updateProxy({ resolution: Number(e.target.value) });
                          }
                        }}
                        className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-1.5 text-white outline-none"
                      >
                        {PROXY_PRESETS.map((p) => (
                          <option key={p.height} value={String(p.height)}>
                            {p.label} — {p.desc.split('(')[0].trim()}
                          </option>
                        ))}
                        <option value="custom">Custom height...</option>
                      </select>
                    </div>
                    {customResOpen && (
                      <div className="space-y-1">
                        <label className="text-[11px] text-[#9e96c2]">Custom Height (px)</label>
                        <input
                          type="number"
                          min={144}
                          max={720}
                          step={2}
                          value={px.resolution}
                          onChange={(e) =>
                            updateProxy({ resolution: Math.max(144, Math.min(720, Number(e.target.value) || 360)) })
                          }
                          className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-1.5 font-mono text-white outline-none"
                        />
                      </div>
                    )}
                    <div className="space-y-1">
                      <label className="text-[11px] text-[#9e96c2]">Proxy Codec</label>
                      <select
                        value={px.codec}
                        onChange={(e) => updateProxy({ codec: e.target.value as ProxyCodec })}
                        className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-1.5 text-white outline-none"
                      >
                        <option value="vp8">VP8 (Fastest / Low RAM)</option>
                        <option value="vp9">VP9 (Smaller Files)</option>
                        <option value="h264">H.264 / MP4 (If supported)</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] text-[#9e96c2]">Playback Preference</label>
                      <select
                        value={px.playbackMode}
                        onChange={(e) => updateProxy({ playbackMode: e.target.value as ProxyPlaybackMode })}
                        className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-1.5 text-white outline-none"
                      >
                        <option value="auto">Automatic Mode</option>
                        <option value="proxy">Prefer Proxy Media</option>
                        <option value="original">Always Original Media</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] text-[#9e96c2]">Max Background Proxy Jobs</label>
                      <select
                        value={px.maxConcurrentJobs}
                        onChange={(e) => updateProxy({ maxConcurrentJobs: Number(e.target.value) })}
                        className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-1.5 text-white outline-none"
                      >
                        <option value={1}>1 job at a time (Low-RAM safe)</option>
                        <option value={2}>2 jobs (8 GB+ RAM)</option>
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                    {(
                      [
                        { key: 'autoGenerate', label: 'Generate proxies automatically' },
                        { key: 'promptOnHighRes', label: 'Prompt on 720p / 1080p / 4K import' },
                        { key: 'pauseDuringPlayback', label: 'Pause during playback' },
                        { key: 'pauseDuringExport', label: 'Pause during export' },
                        { key: 'autoCleanup', label: 'Automatic cache cleanup' },
                        { key: 'useOriginalOnExport', label: 'Always use original on export' },
                      ] as const
                    ).map(({ key, label }) => (
                      <label key={key} className="flex items-center gap-2 cursor-pointer text-[11px] text-[#d4cff0]">
                        <input
                          type="checkbox"
                          checked={Boolean(px[key])}
                          onChange={(e) => updateProxy({ [key]: e.target.checked })}
                          className="w-3.5 h-3.5 accent-[#7c3aed]"
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                </div>
              </>
            )}

            {section === 'cache_management' && (
              <>
                <h3 className="text-[13px] font-semibold text-[#f3f1fc]">Automatic Cache Management</h3>

                {/* Status Summary */}
                <div className="rounded-lg bg-[#100f1a] border border-[#27233d] p-3.5 space-y-2.5">
                  <div className="h-2.5 rounded-full bg-[#1e1b2f] overflow-hidden border border-[#2f2a48]">
                    <div
                      className={`h-full transition-all ${
                        cacheUsagePct >= cachePrefs.cleanupThresholdPercent
                          ? 'bg-amber-400'
                          : 'bg-[#7c3aed]'
                      }`}
                      style={{ width: `${cacheUsagePct}%` }}
                    />
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[10.5px]">
                    <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5">
                      <div className="text-[#8e87b0]">Current Cache Size</div>
                      <div className="font-mono text-[#f3f1fc]">
                        {formatBytes(cacheStatus?.diskCacheBytes ?? 0)}
                      </div>
                    </div>
                    <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5">
                      <div className="text-[#8e87b0]">Configured Limit</div>
                      <div className="font-mono text-[#f3f1fc]">{cachePrefs.maxCacheMB} MB</div>
                    </div>
                    <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5">
                      <div className="text-[#8e87b0]">Est. Recoverable</div>
                      <div className="font-mono text-[#ddd6fe]">
                        {formatBytes(cacheStatus?.recoverableBytes ?? 0)}
                      </div>
                    </div>
                    <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5">
                      <div className="text-[#8e87b0]">Last Cleanup</div>
                      <div className="font-mono text-[#f3f1fc] text-[10px]">
                        {formatTimestamp(cachePrefs.lastCleanupAt)}
                      </div>
                    </div>
                    <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5 sm:col-span-2">
                      <div className="text-[#8e87b0]">Next Scheduled Cleanup</div>
                      <div className="font-mono text-[#f3f1fc] text-[10px]">
                        {formatTimestamp(
                          cachePrefs.nextCleanupAt ??
                            new Date(Date.now() + AUTO_CLEANUP_INTERVAL_MS).toISOString()
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Policy A — Age Expiration */}
                <div className="rounded-lg bg-[#100f1a] border border-[#27233d] p-3.5 space-y-2.5">
                  <label className="flex items-center justify-between cursor-pointer">
                    <div>
                      <div className="text-[12px] font-semibold text-[#f3f1fc]">
                        Policy A — Automatically delete cache files older than
                      </div>
                      <div className="text-[10px] text-[#8e87b0]">
                        Removes expired unused files and orphaned temp files older than 1 hour.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={cachePrefs.cleanupByAgeEnabled}
                      onChange={(e) => updateCachePrefs({ cleanupByAgeEnabled: e.target.checked })}
                      className="w-4 h-4 accent-[#7c3aed]"
                    />
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      disabled={!cachePrefs.cleanupByAgeEnabled}
                      value={customAgeInput ? 'custom' : String(cachePrefs.maxAgeDays)}
                      onChange={(e) => {
                        if (e.target.value === 'custom') {
                          setCustomAgeInput(true);
                        } else {
                          setCustomAgeInput(false);
                          updateCachePrefs({ maxAgeDays: Number(e.target.value) });
                        }
                      }}
                      className="bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-1.5 text-white outline-none disabled:opacity-45"
                    >
                      {AGE_PRESET_DAYS.map((d) => (
                        <option key={d} value={String(d)}>
                          {d} days
                        </option>
                      ))}
                      <option value="custom">Custom age...</option>
                    </select>
                    {customAgeInput && (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={1}
                          max={365}
                          disabled={!cachePrefs.cleanupByAgeEnabled}
                          value={cachePrefs.maxAgeDays}
                          onChange={(e) =>
                            updateCachePrefs({
                              maxAgeDays: Math.max(1, Math.min(365, Number(e.target.value) || 30)),
                            })
                          }
                          className="w-20 bg-[#1c1a2c] border border-[#302c49] rounded-md px-2 py-1.5 font-mono text-white outline-none"
                        />
                        <span className="text-[11px] text-[#9e96c2]">days</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Policy B — Size Limit & Free Disk Target */}
                <div className="rounded-lg bg-[#100f1a] border border-[#27233d] p-3.5 space-y-3">
                  <label className="flex items-center justify-between cursor-pointer">
                    <div>
                      <div className="text-[12px] font-semibold text-[#f3f1fc]">
                        Policy B — Delete oldest unused files when cache exceeds limit
                      </div>
                      <div className="text-[10px] text-[#8e87b0]">
                        Protects SSD free space without interrupting active playback or editing.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={cachePrefs.cleanupBySizeEnabled}
                      onChange={(e) => updateCachePrefs({ cleanupBySizeEnabled: e.target.checked })}
                      className="w-4 h-4 accent-[#7c3aed]"
                    />
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <label className="text-[10.5px] text-[#9e96c2]">Max Cache Size (MB)</label>
                      <input
                        type="number"
                        min={64}
                        max={32768}
                        step={64}
                        disabled={!cachePrefs.cleanupBySizeEnabled}
                        value={cachePrefs.maxCacheMB}
                        onChange={(e) => {
                          const mb = Math.max(64, Math.min(32768, Number(e.target.value) || 512));
                          updateCachePrefs({ maxCacheMB: mb });
                          updateProxy({ maxCacheMB: mb });
                        }}
                        className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-1.5 font-mono text-white outline-none disabled:opacity-45"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10.5px] text-[#9e96c2]">Cleanup Threshold (%)</label>
                      <input
                        type="number"
                        min={50}
                        max={100}
                        step={5}
                        disabled={!cachePrefs.cleanupBySizeEnabled}
                        value={cachePrefs.cleanupThresholdPercent}
                        onChange={(e) =>
                          updateCachePrefs({
                            cleanupThresholdPercent: Math.max(50, Math.min(100, Number(e.target.value) || 85)),
                          })
                        }
                        className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-1.5 font-mono text-white outline-none disabled:opacity-45"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10.5px] text-[#9e96c2]">Min Free Disk Target (MB)</label>
                      <input
                        type="number"
                        min={256}
                        max={51200}
                        step={256}
                        disabled={!cachePrefs.cleanupBySizeEnabled}
                        value={cachePrefs.minFreeDiskMB}
                        onChange={(e) =>
                          updateCachePrefs({
                            minFreeDiskMB: Math.max(256, Math.min(51200, Number(e.target.value) || 2048)),
                          })
                        }
                        className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-1.5 font-mono text-white outline-none disabled:opacity-45"
                      />
                    </div>
                  </div>
                </div>

                {/* Actions + Error Log */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => void handleRunCleanupNow()}
                    disabled={runningCleanup}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#7c3aed] hover:bg-[#8b5cf6] text-white text-[11px] font-semibold disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${runningCleanup ? 'animate-spin' : ''}`} />
                    {runningCleanup ? 'Cleaning...' : 'Run Cleanup Now'}
                  </button>
                  <button
                    onClick={() => setDeleteDialogOpen(true)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#1d1b2d] hover:bg-[#2a2640] border border-[#302c49] text-[11px] text-[#ece9f8]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Cache Files...
                  </button>
                  <button
                    onClick={handleRestoreCacheDefaults}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#1d1b2d] hover:bg-[#2a2640] border border-[#302c49] text-[11px] text-[#ece9f8]"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restore Defaults
                  </button>
                  {isTauriDesktop() && (
                    <button
                      onClick={() => setShowErrorLog((v) => !v)}
                      className="ml-auto text-[10.5px] text-[#9e96c2] hover:text-white underline"
                    >
                      {showErrorLog ? 'Hide Error Log' : `Error Log (${cacheStatus?.errorCount ?? 0})`}
                    </button>
                  )}
                </div>

                {showErrorLog && (
                  <pre className="rounded-lg bg-[#0d0c15] border border-[#252238] p-3 text-[10px] font-mono text-[#c4bde6] max-h-36 overflow-auto whitespace-pre-wrap">
                    {errorLog || 'No cache errors logged.'}
                  </pre>
                )}
              </>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="shrink-0 px-5 py-3 border-t border-[#252238] bg-[#100f1a] flex items-center justify-between">
          <span className="text-[10.5px] text-[#847da6]">
            Original media files and unsaved edits are never deleted by cache cleanup.
          </span>
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-md bg-[#7c3aed] hover:bg-[#8b5cf6] text-white text-[12px] font-semibold"
          >
            Done
          </button>
        </div>
      </div>

      {deleteDialogOpen && (
        <DeleteCacheDialog
          prefs={cachePrefs}
          runtimeContext={cacheRuntimeContext}
          onCleanupComplete={(res) => {
            void refreshCacheOverview();
            updateCachePrefs({
              lastCleanupAt: res.completedAt,
              lastCleanupFreedBytes: res.deletedBytes,
              lastCleanupRemovedCount: res.deletedCount,
            });
          }}
          onClose={() => setDeleteDialogOpen(false)}
        />
      )}
    </div>
  );
};
