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
} from 'lucide-react';
import {
  EditorSettings,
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
import { getTotalCacheBytes } from '../engine/proxyCache';

interface SettingsModalProps {
  settings: EditorSettings;
  onUpdate: (patch: Partial<EditorSettings>) => void;
  onChangePerformanceMode?: (mode: PerformanceMode) => void;
  onClearRenderCache?: () => Promise<number> | number | void;
  onClearUnusedProxies?: () => Promise<void> | void;
  onClearAutosave: () => void;
  onClose: () => void;
  initialTab?: 'general' | 'performance' | 'proxy';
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

function formatMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  onUpdate,
  onChangePerformanceMode,
  onClearRenderCache,
  onClearUnusedProxies,
  onClearAutosave,
  onClose,
  initialTab = 'general',
}) => {
  const [tab, setTab] = useState<'general' | 'performance' | 'proxy'>(initialTab);
  const px = settings.proxy;
  const isCustomRes = !PROXY_PRESETS.some((p) => p.height === px.resolution);
  const [customResOpen, setCustomResOpen] = useState(isCustomRes);

  const [perfSnap, setPerfSnap] = useState<PerformanceSnapshot>(() => performanceManager.getSnapshot());
  const [cacheStats, setCacheStats] = useState<RenderCacheStats>(() => backgroundRenderCache.getStats());
  const [proxyCacheBytes, setProxyCacheBytes] = useState<number | null>(null);
  const [hwDiag, setHwDiag] = useState<HwAccelDiagnostics | null>(() => getCachedHwAccelDiagnostics());
  const [probingHw, setProbingHw] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [clearingProxies, setClearingProxies] = useState(false);

  const updateProxy = (patch: Partial<ProxySettings>) => {
    onUpdate({ proxy: { ...settings.proxy, ...patch } });
  };

  useEffect(() => {
    if (tab !== 'performance') return;
    let active = true;
    const refreshStats = () => {
      if (!active) return;
      setPerfSnap(performanceManager.getSnapshot());
      setCacheStats(backgroundRenderCache.getStats());
    };
    refreshStats();
    const timer = window.setInterval(refreshStats, 1500);
    getTotalCacheBytes()
      .then((b) => {
        if (active) setProxyCacheBytes(b);
      })
      .catch(() => {
        if (active) setProxyCacheBytes(0);
      });
    if (!getCachedHwAccelDiagnostics()) {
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
      window.clearInterval(timer);
    };
  }, [tab]);

  const handleRunHwProbe = async () => {
    setProbingHw(true);
    try {
      const res = await probeHwAccelCapabilities(true);
      setHwDiag(res);
    } finally {
      setProbingHw(false);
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
      setCacheStats(backgroundRenderCache.getStats());
    } finally {
      setClearingCache(false);
    }
  };

  const handleClearProxies = async () => {
    if (!onClearUnusedProxies) return;
    setClearingProxies(true);
    try {
      await onClearUnusedProxies();
      const next = await getTotalCacheBytes().catch(() => 0);
      setProxyCacheBytes(next);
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

  const hwMode: HwAccelMode = settings.hwAccelMode ?? 'auto';
  const previewQuality = settings.previewQuality ?? 'balanced';
  const renderCacheEnabled = settings.renderCacheEnabled ?? true;
  const renderCacheMaxMB =
    settings.renderCacheMaxMB ?? Math.max(8, Math.round(cacheStats.maxBytes / (1024 * 1024)));

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
      <div className="w-full max-w-xl max-h-[90vh] flex flex-col rounded-xl bg-[#13121e] border border-[#2b2742] shadow-2xl overflow-hidden">
        <div className="shrink-0 px-5 py-3.5 border-b border-[#252238] bg-[#100f1a] flex items-center justify-between">
          <h2 className="text-[14px] font-semibold text-[#f7f6fc]">Editor & Performance Settings</h2>
          <button
            onClick={onClose}
            className="text-[#8e87b0] hover:text-white"
            aria-label="Close settings"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="shrink-0 flex border-b border-[#252238] bg-[#151423] px-5 gap-4">
          <button
            onClick={() => setTab('general')}
            className={`py-2.5 text-[12px] font-medium border-b-2 transition-colors ${
              tab === 'general'
                ? 'border-[#8b5cf6] text-white'
                : 'border-transparent text-[#8e87b0] hover:text-white'
            }`}
          >
            General & Shortcuts
          </button>
          <button
            onClick={() => setTab('performance')}
            className={`py-2.5 text-[12px] font-medium border-b-2 transition-colors ${
              tab === 'performance'
                ? 'border-[#8b5cf6] text-white'
                : 'border-transparent text-[#8e87b0] hover:text-white'
            }`}
          >
            Performance
          </button>
          <button
            onClick={() => setTab('proxy')}
            className={`py-2.5 text-[12px] font-medium border-b-2 transition-colors ${
              tab === 'proxy'
                ? 'border-[#8b5cf6] text-white'
                : 'border-transparent text-[#8e87b0] hover:text-white'
            }`}
          >
            Proxy Media
          </button>
        </div>

        <div className="flex-1 min-h-0 p-5 pr-4 space-y-5 overflow-y-auto overscroll-contain">
          {tab === 'general' ? (
            <>
              <div className="grid grid-cols-2 gap-4 text-[12px]">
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
                <h3 className="text-[12px] font-semibold text-[#f3f1fc] mb-2.5">Keyboard Shortcuts</h3>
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
          ) : tab === 'performance' ? (
            <div className="space-y-4 text-[12px]">
              {/* Live System & Memory Pressure */}
              <div className="rounded-lg bg-[#100f1a] border border-[#27233d] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#f3f1fc]">
                    <Activity className="w-3.5 h-3.5 text-[#a78bfa]" />
                    <span>Detected Hardware & Memory</span>
                  </div>
                  <span
                    className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                      cacheStats.memoryPressure === 'high'
                        ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                        : cacheStats.memoryPressure === 'moderate'
                          ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                          : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    }`}
                  >
                    Pressure: {cacheStats.memoryPressure}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5">
                    <div className="text-[#8e87b0]">RAM / Tier</div>
                    <div className="font-mono text-[#f3f1fc]">
                      {perfSnap.deviceMemoryGB ? `${perfSnap.deviceMemoryGB} GB` : 'Unknown'} · {perfSnap.budget.label}
                    </div>
                  </div>
                  <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5">
                    <div className="text-[#8e87b0]">CPU Cores</div>
                    <div className="font-mono text-[#f3f1fc]">
                      {perfSnap.hardwareConcurrency ?? 'Unknown'}
                    </div>
                  </div>
                  <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5">
                    <div className="text-[#8e87b0]">JS Heap</div>
                    <div className="font-mono text-[#f3f1fc]">
                      {perfSnap.heapUsedMB !== null ? `${perfSnap.heapUsedMB} MB` : 'N/A'}
                    </div>
                  </div>
                  <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5">
                    <div className="text-[#8e87b0]">Active Decoders</div>
                    <div className="font-mono text-[#f3f1fc]">
                      {perfSnap.videoDecoders}V · {perfSnap.audioDecoders}A
                    </div>
                  </div>
                </div>
              </div>

              {/* Engine Mode Controls */}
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

              {/* Hardware Acceleration Probe Diagnostics */}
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
                      <div>FFmpeg: {hwDiag.ffmpegAvailable ? 'Available' : hwDiag.environment === 'browser' ? 'Desktop app only' : 'Not found'}</div>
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
                    {hwDiag.runtimeFallbackReason && (
                      <p className="text-[10px] text-amber-300">
                        Fallback reason: {hwDiag.runtimeFallbackReason}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-[11px] text-[#8e87b0]">
                    Run the probe to inspect real GPU renderer, codec decoding support, and native FFmpeg acceleration flags.
                  </p>
                )}
              </div>

              {/* Background Render Cache & Proxy Storage */}
              <div className="rounded-lg bg-[#100f1a] border border-[#27233d] p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#f3f1fc]">
                    <HardDrive className="w-3.5 h-3.5 text-[#a78bfa]" />
                    <span>Background Render Cache & Storage</span>
                  </div>
                  <label className="flex items-center gap-1.5 cursor-pointer select-none text-[11px] text-[#d4cff0]">
                    <input
                      type="checkbox"
                      checked={renderCacheEnabled}
                      onChange={(e) => {
                        backgroundRenderCache.setEnabled(e.target.checked);
                        onUpdate({ renderCacheEnabled: e.target.checked });
                        setCacheStats(backgroundRenderCache.getStats());
                      }}
                      className="w-3.5 h-3.5 accent-[#7c3aed] rounded"
                    />
                    <span>Enabled</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] text-[#9e96c2]">
                      Render Cache Limit (MB, auto-scales under pressure)
                    </label>
                    <input
                      type="number"
                      min={8}
                      max={256}
                      step={4}
                      value={renderCacheMaxMB}
                      onChange={(e) => {
                        const mb = Math.max(8, Math.min(256, Number(e.target.value) || 20));
                        backgroundRenderCache.setCustomMaxMB(mb);
                        onUpdate({ renderCacheMaxMB: mb });
                        setCacheStats(backgroundRenderCache.getStats());
                      }}
                      className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-1.5 font-mono text-white outline-none"
                    />
                  </div>
                  <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5 text-[11px] flex flex-col justify-center">
                    <div className="text-[#8e87b0]">Cache Usage · Hits / Misses</div>
                    <div className="font-mono text-[#f3f1fc]">
                      {formatMB(cacheStats.usedBytes)} / {formatMB(cacheStats.maxBytes)} ({cacheStats.entryCount}f) · {cacheStats.hits}/{cacheStats.misses}
                    </div>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#9e96c2]">Proxy Cache Storage</span>
                    <span className="font-mono text-[#d4cff0]">
                      {proxyCacheBytes === null ? 'Calculating...' : formatMB(proxyCacheBytes)}
                    </span>
                  </div>
                  <input
                    readOnly
                    value={px.storageLocation}
                    className="w-full bg-[#171525] border border-[#26223c] rounded-md px-2.5 py-1.5 font-mono text-[10px] text-[#b4add6] outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    onClick={() => void handleClearRenderCache()}
                    disabled={clearingCache}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#1d1b2d] hover:bg-[#2a2640] border border-[#302c49] text-[11px] text-[#ece9f8] disabled:opacity-50"
                  >
                    <Trash2 className="w-3 h-3" />
                    {clearingCache ? 'Clearing...' : 'Clear Render Cache'}
                  </button>
                  {onClearUnusedProxies && (
                    <button
                      onClick={() => void handleClearProxies()}
                      disabled={clearingProxies}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#1d1b2d] hover:bg-[#2a2640] border border-[#302c49] text-[11px] text-[#ece9f8] disabled:opacity-50"
                    >
                      <Trash2 className="w-3 h-3" />
                      {clearingProxies ? 'Cleaning...' : 'Clear Unused Proxy Cache'}
                    </button>
                  )}
                </div>
                <p className="text-[10px] text-[#847da6] leading-relaxed">
                  Background render caching runs only while idle, invalidates only edited clips, and never alters original media or final export output.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-4 text-[12px]">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-[11px] text-[#9e96c2]">Proxy Resolution</label>
                  <select
                    value={customResOpen ? 'custom' : String(px.resolution)}
                    onChange={(e) => {
                      if (e.target.value === 'custom') {
                        setCustomResOpen(true);
                      } else {
                        setCustomResOpen(false);
                        updateProxy({ resolution: Number(e.target.value) });
                      }
                    }}
                    className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-2 text-white outline-none"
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
                        updateProxy({
                          resolution: Math.max(144, Math.min(720, Number(e.target.value) || 360)),
                        })
                      }
                      className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-2 font-mono text-white outline-none"
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <label className="text-[11px] text-[#9e96c2]">Proxy Codec</label>
                  <select
                    value={px.codec}
                    onChange={(e) => updateProxy({ codec: e.target.value as ProxyCodec })}
                    className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-2 text-white outline-none"
                  >
                    <option value="vp8">VP8 (Fastest / Low RAM)</option>
                    <option value="vp9">VP9 (Smaller Cache Files)</option>
                    <option value="h264">H.264 / MP4 (If supported)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-[#9e96c2]">Playback Preference</label>
                  <select
                    value={px.playbackMode}
                    onChange={(e) => updateProxy({ playbackMode: e.target.value as ProxyPlaybackMode })}
                    className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-2 text-white outline-none"
                  >
                    <option value="auto">Automatic Mode</option>
                    <option value="proxy">Prefer Proxy Media</option>
                    <option value="original">Always Original Media</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-[#9e96c2]">Max Cache Size (MB)</label>
                  <input
                    type="number"
                    min={64}
                    max={4096}
                    step={64}
                    value={px.maxCacheMB}
                    onChange={(e) =>
                      updateProxy({ maxCacheMB: Math.max(64, Number(e.target.value) || 512) })
                    }
                    className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-2 font-mono text-white outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-[#9e96c2]">Max Background Jobs</label>
                  <select
                    value={px.maxConcurrentJobs}
                    onChange={(e) => updateProxy({ maxConcurrentJobs: Number(e.target.value) })}
                    className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-2 text-white outline-none"
                  >
                    <option value={1}>1 job at a time (Low-RAM safe)</option>
                    <option value={2}>2 jobs (8 GB+ RAM)</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-[#9e96c2]">Proxy Storage Location</label>
                <input
                  readOnly
                  value={px.storageLocation}
                  className="w-full bg-[#100f1a] border border-[#2a2640] rounded-md px-2.5 py-2 font-mono text-[11px] text-[#bcb5dc] outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-[#252238]">
                {(
                  [
                    { key: 'autoGenerate', label: 'Generate proxies automatically' },
                    { key: 'promptOnHighRes', label: 'Prompt on 720p / 1080p / 4K import' },
                    { key: 'pauseDuringPlayback', label: 'Pause generation during playback' },
                    { key: 'pauseDuringExport', label: 'Pause generation during export' },
                    { key: 'autoCleanup', label: 'Automatic cache cleanup' },
                    { key: 'useOriginalOnExport', label: 'Always use original media on export' },
                  ] as const
                ).map(({ key, label }) => (
                  <label key={key} className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={Boolean(px[key])}
                      onChange={(e) => updateProxy({ [key]: e.target.checked })}
                      className="w-3.5 h-3.5 accent-[#7c3aed] rounded"
                    />
                    <span className="text-[11px] text-[#d4cff0]">{label}</span>
                  </label>
                ))}
              </div>
              <p className="text-[11px] text-[#847da6] leading-relaxed">
                Recommended defaults: 2 GB RAM → 240p · 4 GB RAM → 360p · 8 GB+ RAM → 480p or 720p. Proxies never alter or delete original source media.
              </p>
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-[#252238] bg-[#100f1a] flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-md bg-[#7c3aed] hover:bg-[#8b5cf6] text-white text-[12px] font-semibold"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
