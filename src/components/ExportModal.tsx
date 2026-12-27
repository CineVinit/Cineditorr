import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Monitor,
  Sliders,
  Rocket,
  Play,
  Pause,
  Youtube,
  Clapperboard,
  Video,
  Lock,
  Unlock,
  RotateCcw,
  BookmarkPlus,
  Pencil,
  Trash2,
  Check,
} from 'lucide-react';
import {
  CustomResolutionPreset,
  ExportAspectPreset,
  ExportResolution,
  ExportScalingMode,
  ExportSettings,
  PersistedExportConfig,
  ProjectData,
} from '../types/editor';
import {
  detectExportCapabilities,
  exportTimelineToBlob,
  ExportProgress,
  getProjectDuration,
  inspectVideoBlobMetadata,
  saveExportBlobDesktop,
} from '../engine/exportEngine';
import { createMediaElementCache, disposeMediaElementCache, renderFrame } from '../engine/renderer';
import { detectDeviceMemoryGB } from '../engine/performanceManager';
import {
  detectMatchingExportAspect,
  formatFileSize,
  formatTimecode,
  getDimensionsForAspect,
  getExportAspectValue,
  resolveExportDimensions,
  uid,
  validateExportDimensions,
} from '../utils/format';

const LAST_EXPORT_KEY = 'cineeditor_last_export_config_v1';
const CUSTOM_PRESETS_KEY = 'cineeditor_custom_export_presets_v1';

interface ExportModalProps {
  project: ProjectData;
  onSaveExportConfig?: (config: PersistedExportConfig) => void;
  onSaveCustomPresets?: (presets: CustomResolutionPreset[]) => void;
  onClose: () => void;
}

const STANDARD_RESOLUTIONS: Array<{ value: Exclude<ExportResolution, 'custom'>; label: string }> = [
  { value: 144, label: '144p (Minimum)' },
  { value: 240, label: '240p (Ultra-light)' },
  { value: 360, label: '360p (Low-End Fast)' },
  { value: 480, label: '480p (Balanced)' },
  { value: 720, label: '720p HD' },
  { value: 1080, label: '1080p Full HD' },
  { value: 1440, label: '1440p QHD' },
  { value: 2160, label: '2160p (4K)' },
];

const ASPECT_OPTIONS: Array<{ value: ExportAspectPreset; label: string }> = [
  { value: '16:9', label: '16:9' },
  { value: '9:16', label: '9:16' },
  { value: '1:1', label: '1:1' },
  { value: '4:3', label: '4:3' },
  { value: '3:2', label: '3:2' },
  { value: '21:9', label: '21:9' },
  { value: 'custom', label: 'Custom Ratio' },
];

const QUICK_CUSTOM_SIZES: Array<{ w: number; h: number; label: string }> = [
  { w: 854, h: 480, label: '854×480' },
  { w: 1280, h: 720, label: '1280×720' },
  { w: 1920, h: 1080, label: '1920×1080' },
  { w: 1080, h: 1920, label: '1080×1920' },
  { w: 1080, h: 1080, label: '1080×1080' },
];

function loadStoredExportConfig(): Partial<PersistedExportConfig> | null {
  try {
    const raw = localStorage.getItem(LAST_EXPORT_KEY);
    return raw ? (JSON.parse(raw) as Partial<PersistedExportConfig>) : null;
  } catch {
    return null;
  }
}

function saveStoredExportConfig(config: PersistedExportConfig): void {
  try {
    localStorage.setItem(LAST_EXPORT_KEY, JSON.stringify(config));
  } catch {
    // ignore storage errors
  }
}

function loadStoredPresets(): CustomResolutionPreset[] {
  try {
    const raw = localStorage.getItem(CUSTOM_PRESETS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveStoredPresets(presets: CustomResolutionPreset[]): void {
  try {
    localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(presets));
  } catch {
    // ignore storage errors
  }
}

type PresetId = 'local' | 'youtube' | 'tiktok' | 'vimeo' | 'custom';

interface PlatformPreset {
  id: PresetId;
  label: string;
  desc: string;
  resolution: ExportResolution;
  fps: 24 | 25 | 30;
  bitrateMbps: number;
  icon: React.ComponentType<{ className?: string }>;
  iconColor: string;
  recommendedAspect?: string;
}

const PLATFORM_PRESETS: PlatformPreset[] = [
  {
    id: 'local',
    label: 'Local Export',
    desc: 'Balanced 720p HD for everyday playback',
    resolution: 720,
    fps: 30,
    bitrateMbps: 3.5,
    icon: Monitor,
    iconColor: '#a78bfa',
  },
  {
    id: 'youtube',
    label: 'YouTube',
    desc: 'Crisp 1080p HD stream bitrate',
    resolution: 1080,
    fps: 30,
    bitrateMbps: 8,
    icon: Youtube,
    iconColor: '#f43f5e',
    recommendedAspect: '16:9',
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    desc: 'Mobile vertical-ready social preset',
    resolution: 720,
    fps: 30,
    bitrateMbps: 4.5,
    icon: Clapperboard,
    iconColor: '#22d3ee',
    recommendedAspect: '9:16',
  },
  {
    id: 'vimeo',
    label: 'Vimeo',
    desc: 'High-clarity cinematic web delivery',
    resolution: 1080,
    fps: 24,
    bitrateMbps: 10,
    icon: Video,
    iconColor: '#38bdf8',
    recommendedAspect: '16:9',
  },
  {
    id: 'custom',
    label: 'Custom Preset',
    desc: 'Fine-tune every encoding setting',
    resolution: 720,
    fps: 30,
    bitrateMbps: 5,
    icon: Sliders,
    iconColor: '#c084fc',
  },
];

export const ExportModal: React.FC<ExportModalProps> = ({
  project,
  onSaveExportConfig,
  onSaveCustomPresets,
  onClose,
}) => {
  const caps = useMemo(() => detectExportCapabilities(), []);
  const totalDuration = useMemo(() => getProjectDuration(project), [project]);
  const deviceMem = useMemo(() => detectDeviceMemoryGB(), []);

  const initialConfig = useMemo<PersistedExportConfig>(() => {
    const projCfg = project.settings.exportConfig;
    const storedCfg = loadStoredExportConfig();
    const defaultDims = getDimensionsForAspect(project.settings.aspectRatio, 720);
    const merged = projCfg || storedCfg;
    const customW = merged?.customWidth && merged.customWidth > 0 ? merged.customWidth : defaultDims.width;
    const customH = merged?.customHeight && merged.customHeight > 0 ? merged.customHeight : defaultDims.height;
    return {
      resolution: merged?.resolution ?? 720,
      customWidth: customW,
      customHeight: customH,
      customAspect: merged?.customAspect ?? detectMatchingExportAspect(customW, customH),
      lockAspect: merged?.lockAspect ?? true,
      scalingMode: merged?.scalingMode ?? 'fit',
      fps: merged?.fps ?? project.settings.fps,
      bitrateMbps: merged?.bitrateMbps ?? 3.5,
      format:
        merged?.format === 'mp4' && caps.supportsMp4
          ? 'mp4'
          : merged?.format === 'webm' && caps.supportsWebm
          ? 'webm'
          : caps.recommendedFormat,
      exportMode: merged?.exportMode ?? 'final',
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [presetId, setPresetId] = useState<PresetId>(
    initialConfig.resolution === 'custom' ? 'custom' : 'local'
  );
  const [hwAccel, setHwAccel] = useState(true);
  const [settings, setSettings] = useState<ExportSettings>({
    resolution: initialConfig.resolution,
    customWidth: initialConfig.customWidth,
    customHeight: initialConfig.customHeight,
    customAspect: initialConfig.customAspect,
    lockAspect: initialConfig.lockAspect,
    scalingMode: initialConfig.scalingMode,
    fps: initialConfig.fps,
    bitrateMbps: initialConfig.bitrateMbps,
    format: initialConfig.format,
    exportMode: initialConfig.exportMode,
  });

  // Raw string inputs preserve exact user typing so invalid entries are caught without silent coercion
  const [widthInput, setWidthInput] = useState(String(initialConfig.customWidth));
  const [heightInput, setHeightInput] = useState(String(initialConfig.customHeight));
  const lockedRatioRef = useRef(
    initialConfig.customWidth > 0 && initialConfig.customHeight > 0
      ? initialConfig.customWidth / initialConfig.customHeight
      : 16 / 9
  );

  const [customPresets, setCustomPresets] = useState<CustomResolutionPreset[]>(() => {
    const fromProj = project.settings.customResolutionPresets;
    if (fromProj && fromProj.length > 0) return fromProj;
    return loadStoredPresets();
  });
  const [presetNameInput, setPresetNameInput] = useState('');
  const [showSavePreset, setShowSavePreset] = useState(false);
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
  const [editingPresetName, setEditingPresetName] = useState('');

  const readyProxyCount = useMemo(
    () => project.media.filter((m) => m.kind === 'video' && m.proxy?.status === 'ready').length,
    [project.media]
  );

  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewTime, setPreviewTime] = useState(0);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const previewCacheRef = useRef(createMediaElementCache());

  const [status, setStatus] = useState<'idle' | 'exporting' | 'done' | 'error'>('idle');
  const [progress, setProgress] = useState<ExportProgress>({
    progress: 0,
    currentTime: 0,
    totalDuration,
    elapsedSeconds: 0,
  });
  const [error, setError] = useState<string | null>(null);
  const [outputInfo, setOutputInfo] = useState<{
    size: number;
    filename: string;
    savedNative?: boolean;
    savedPath?: string;
    requestedW: number;
    requestedH: number;
    verifiedW: number | null;
    verifiedH: number | null;
  } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const isCustomRes = settings.resolution === 'custom';
  const validation = useMemo(() => {
    if (!isCustomRes) {
      const std = getDimensionsForAspect(project.settings.aspectRatio, settings.resolution as number);
      return validateExportDimensions(std.width, std.height, settings.format, deviceMem);
    }
    return validateExportDimensions(widthInput, heightInput, settings.format, deviceMem);
  }, [isCustomRes, project.settings.aspectRatio, settings.resolution, settings.format, widthInput, heightInput, deviceMem]);

  const dims = useMemo(() => {
    if (isCustomRes) {
      const w = Number(widthInput);
      const h = Number(heightInput);
      if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
        return { width: Math.round(w), height: Math.round(h) };
      }
      return { width: settings.customWidth || 1280, height: settings.customHeight || 720 };
    }
    return resolveExportDimensions(project.settings.aspectRatio, settings.resolution);
  }, [isCustomRes, widthInput, heightInput, settings.customWidth, settings.customHeight, project.settings.aspectRatio, settings.resolution]);

  // Keep modal preview thumbnail bounded (never allocate 4K preview frames on low-end PCs!)
  const previewDims = useMemo(() => {
    const safeW = Math.max(16, dims.width);
    const safeH = Math.max(16, dims.height);
    const maxEdge = 480;
    const scale = Math.min(1, maxEdge / Math.max(safeW, safeH));
    return {
      width: Math.max(64, Math.round(safeW * scale)),
      height: Math.max(64, Math.round(safeH * scale)),
    };
  }, [dims.width, dims.height]);

  const estimatedBytes = Math.round(((settings.bitrateMbps + 0.128) * 1_000_000 * totalDuration) / 8);
  const activePreset = PLATFORM_PRESETS.find((p) => p.id === presetId) || PLATFORM_PRESETS[0];

  // Persist export config whenever settings change (debounced gently via effect)
  useEffect(() => {
    const cfg: PersistedExportConfig = {
      resolution: settings.resolution,
      customWidth: settings.customWidth ?? 1280,
      customHeight: settings.customHeight ?? 720,
      customAspect: settings.customAspect ?? '16:9',
      lockAspect: settings.lockAspect ?? true,
      scalingMode: settings.scalingMode ?? 'fit',
      fps: settings.fps,
      bitrateMbps: settings.bitrateMbps,
      format: settings.format,
      exportMode: settings.exportMode,
    };
    saveStoredExportConfig(cfg);
    onSaveExportConfig?.(cfg);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    settings.resolution,
    settings.customWidth,
    settings.customHeight,
    settings.customAspect,
    settings.lockAspect,
    settings.scalingMode,
    settings.fps,
    settings.bitrateMbps,
    settings.format,
    settings.exportMode,
  ]);

  // Clean up modal preview cache
  useEffect(() => {
    const cache = previewCacheRef.current;
    return () => disposeMediaElementCache(cache);
  }, []);

  // Draw live preview thumbnail reflecting exact scaling mode & aspect ratio
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    if (canvas.width !== previewDims.width || canvas.height !== previewDims.height) {
      canvas.width = previewDims.width;
      canvas.height = previewDims.height;
    }
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;
    renderFrame(ctx, project, previewTime, previewDims.width, previewDims.height, previewCacheRef.current, {
      scalingMode: settings.scalingMode ?? 'fit',
    });
  }, [project, previewTime, previewDims.width, previewDims.height, settings.scalingMode]);

  // Mini preview playback inside modal
  useEffect(() => {
    if (!previewPlaying || totalDuration <= 0.05) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      setPreviewTime((t) => (t + dt >= totalDuration ? 0 : t + dt));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [previewPlaying, totalDuration]);

  const commitPresets = (next: CustomResolutionPreset[]) => {
    setCustomPresets(next);
    saveStoredPresets(next);
    onSaveCustomPresets?.(next);
  };

  const applyCustomSize = (w: number, h: number, aspectOverride?: ExportAspectPreset) => {
    const aspect = aspectOverride ?? detectMatchingExportAspect(w, h);
    if (w > 0 && h > 0) lockedRatioRef.current = w / h;
    setWidthInput(String(w));
    setHeightInput(String(h));
    setPresetId('custom');
    setSettings((s) => ({
      ...s,
      resolution: 'custom',
      customWidth: w,
      customHeight: h,
      customAspect: aspect,
    }));
  };

  const handleWidthChange = (raw: string) => {
    setWidthInput(raw);
    const w = Number(raw);
    if (!Number.isFinite(w) || w <= 0) return;
    if (settings.lockAspect && Number.isInteger(w)) {
      const ratio = getExportAspectValue(settings.customAspect ?? 'custom', lockedRatioRef.current);
      const nextH = Math.max(2, Math.round(w / ratio / 2) * 2);
      setHeightInput(String(nextH));
      setSettings((s) => ({ ...s, customWidth: w, customHeight: nextH }));
    } else {
      const currH = Number(heightInput);
      const nextAspect =
        Number.isFinite(currH) && currH > 0 ? detectMatchingExportAspect(w, currH) : settings.customAspect;
      setSettings((s) => ({ ...s, customWidth: w, customAspect: nextAspect }));
    }
  };

  const handleHeightChange = (raw: string) => {
    setHeightInput(raw);
    const h = Number(raw);
    if (!Number.isFinite(h) || h <= 0) return;
    if (settings.lockAspect && Number.isInteger(h)) {
      const ratio = getExportAspectValue(settings.customAspect ?? 'custom', lockedRatioRef.current);
      const nextW = Math.max(2, Math.round((h * ratio) / 2) * 2);
      setWidthInput(String(nextW));
      setSettings((s) => ({ ...s, customWidth: nextW, customHeight: h }));
    } else {
      const currW = Number(widthInput);
      const nextAspect =
        Number.isFinite(currW) && currW > 0 ? detectMatchingExportAspect(currW, h) : settings.customAspect;
      setSettings((s) => ({ ...s, customHeight: h, customAspect: nextAspect }));
    }
  };

  const handleAspectPresetChange = (aspect: ExportAspectPreset) => {
    if (aspect === 'custom') {
      const currW = Number(widthInput);
      const currH = Number(heightInput);
      if (Number.isFinite(currW) && currW > 0 && Number.isFinite(currH) && currH > 0) {
        lockedRatioRef.current = currW / currH;
      }
      setSettings((s) => ({ ...s, customAspect: 'custom' }));
      return;
    }
    const ratio = getExportAspectValue(aspect, 16 / 9);
    lockedRatioRef.current = ratio;
    const baseW = Number(widthInput) > 0 ? Number(widthInput) : 1280;
    const nextW = Math.max(16, Math.round(baseW / 2) * 2);
    const nextH = Math.max(16, Math.round(nextW / ratio / 2) * 2);
    setWidthInput(String(nextW));
    setHeightInput(String(nextH));
    setSettings((s) => ({
      ...s,
      customAspect: aspect,
      customWidth: nextW,
      customHeight: nextH,
    }));
  };

  const handleResetCustom = () => {
    const def = getDimensionsForAspect(project.settings.aspectRatio, 720);
    applyCustomSize(def.width, def.height, detectMatchingExportAspect(def.width, def.height));
    setSettings((s) => ({ ...s, lockAspect: true, scalingMode: 'fit' }));
  };

  const handleSaveCustomPreset = () => {
    if (!validation.valid) return;
    const w = Number(widthInput);
    const h = Number(heightInput);
    const trimmed = presetNameInput.trim() || `${w}×${h}`;
    const preset: CustomResolutionPreset = {
      id: uid('exp-res'),
      name: trimmed,
      width: w,
      height: h,
      aspect: settings.customAspect ?? detectMatchingExportAspect(w, h),
      scalingMode: settings.scalingMode ?? 'fit',
    };
    commitPresets([...customPresets, preset]);
    setPresetNameInput('');
    setShowSavePreset(false);
  };

  const applyPreset = (preset: PlatformPreset) => {
    setPresetId(preset.id);
    if (preset.id !== 'custom') {
      setSettings((s) => ({
        ...s,
        resolution: preset.resolution,
        fps: preset.fps,
        bitrateMbps: preset.bitrateMbps,
      }));
    }
  };

  const bitrateTier =
    settings.bitrateMbps <= 2.5
      ? 'low'
      : settings.bitrateMbps <= 5.5
      ? 'recommended'
      : settings.bitrateMbps <= 8.5
      ? 'high'
      : 'custom';

  const handleStart = async () => {
    if (isCustomRes && !validation.valid) {
      setError(validation.error || 'Please fix the custom resolution before exporting.');
      setStatus('error');
      return;
    }
    setError(null);
    setPreviewPlaying(false);
    setStatus('exporting');
    const controller = new AbortController();
    abortRef.current = controller;

    const exportPayload: ExportSettings = isCustomRes
      ? {
          ...settings,
          customWidth: Number(widthInput),
          customHeight: Number(heightInput),
        }
      : settings;

    try {
      const result = await exportTimelineToBlob(
        project,
        exportPayload,
        (p) => setProgress(p),
        controller.signal
      );
      const slug = (project.name || 'cineeditor')
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-')
        .replace(/^-+|-+$/g, '');
      const resLabel = isCustomRes
        ? `${result.requestedWidth}x${result.requestedHeight}`
        : `${settings.resolution}p`;
      const filename = `${slug || 'video'}-${resLabel}.${result.extension}`;
      const saved = await saveExportBlobDesktop(result.blob, filename, result.extension);
      if (!saved) {
        setStatus('idle');
        return;
      }
      setOutputInfo({
        size: result.blob.size,
        filename: saved.filename,
        savedNative: saved.native,
        savedPath: saved.native ? saved.path : undefined,
        requestedW: result.requestedWidth,
        requestedH: result.requestedHeight,
        verifiedW: null,
        verifiedH: null,
      });
      setStatus('done');

      // Inspect actual encoded Blob metadata to verify exported file dimensions
      inspectVideoBlobMetadata(result.blob).then((meta) => {
        if (!meta || meta.width <= 0 || meta.height <= 0) return;
        setOutputInfo((prev) =>
          prev ? { ...prev, verifiedW: meta.width, verifiedH: meta.height } : prev
        );
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
      setStatus('error');
    } finally {
      abortRef.current = null;
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[3px] flex items-center justify-center p-4">
      <div className="w-full max-w-[920px] rounded-xl bg-[#13121e] border border-[#2b2742] shadow-2xl overflow-hidden flex flex-col max-h-[90vh] relative">
        <button
          onClick={() => {
            if (status === 'exporting') handleCancel();
            onClose();
          }}
          className="absolute top-3.5 right-4 z-20 p-1 text-[#8e87b0] hover:text-white transition-colors"
          aria-label="Close export studio"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Main 3-Zone Studio Body matching Showcase Bottom-Right */}
        <div className="flex-1 flex min-h-0 overflow-hidden flex-col md:flex-row">
          {/* Left Sidebar: Brand + Platform Presets */}
          <aside className="md:w-[216px] shrink-0 bg-[#171528] border-b md:border-b-0 md:border-r border-[#27233d] p-3 flex md:flex-col gap-1.5 min-h-0 overflow-x-auto md:overflow-x-hidden md:overflow-y-auto overscroll-contain">
            <div className="hidden md:flex items-center gap-2.5 px-2 pt-1 pb-4">
              <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
                <defs>
                  <linearGradient id="ceExpGrad" x1="0" y1="0" x2="28" y2="28" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#c084fc" />
                    <stop offset="0.5" stopColor="#8b5cf6" />
                    <stop offset="1" stopColor="#6d28d9" />
                  </linearGradient>
                </defs>
                <path
                  d="M4.5 5.2C4.5 3.1 6.8 1.8 8.6 2.9L23.5 11.7C25.2 12.7 25.2 15.3 23.5 16.3L8.6 25.1C6.8 26.2 4.5 24.9 4.5 22.8V5.2Z"
                  fill="url(#ceExpGrad)"
                />
                <path d="M11 9.5L18.5 14L11 18.5V9.5Z" fill="#ffffff" />
              </svg>
              <span className="text-[17px] font-bold tracking-tight text-white">CineEditor</span>
            </div>

            {PLATFORM_PRESETS.map((preset) => {
              const Icon = preset.icon;
              const active = presetId === preset.id;
              return (
                <button
                  key={preset.id}
                  disabled={status === 'exporting'}
                  onClick={() => applyPreset(preset)}
                  className={`flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 text-left ${
                    active
                      ? 'bg-[#3c2378] text-white shadow-sm'
                      : 'text-[#cfc9e8] hover:bg-[#221e38] hover:text-white'
                  }`}
                >
                  <span style={{ color: preset.iconColor }} className="shrink-0">
                    <Icon className="w-4 h-4" />
                  </span>
                  <span>{preset.label}</span>
                </button>
              );
            })}
          </aside>

          {/* Center Settings + Right Preview */}
          <div className="flex-1 min-h-0 p-5 pr-4 overflow-y-auto overscroll-contain flex flex-col lg:flex-row gap-5 min-w-0">
            <div className="flex-1 space-y-4 min-w-0">
              <div>
                <h3 className="text-[14px] font-semibold text-[#f5f3ff]">
                  Export Settings
                </h3>
                <p className="text-[11px] text-[#8d86b0] mt-0.5">{activePreset.desc}</p>
              </div>

              {totalDuration <= 0.05 ? (
                <div className="p-3 rounded-lg bg-[#2a1a1f] border border-[#5f2b3c] text-[#fda4af] text-[12px] flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>Your timeline is empty. Add at least one clip before exporting.</span>
                </div>
              ) : (
                <div className="space-y-3 text-[12px]">
                  {/* Quick Speed / Quality Export Presets */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] text-[#9e96c2]">Encoding Profile</label>
                    <div className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-[#100f1a] border border-[#2a2640]">
                      {(
                        [
                          {
                            id: 'fast',
                            label: 'Fast Export',
                            desc: '480p · 24fps · 2 Mbps',
                            res: 480 as ExportResolution,
                            fps: 24 as const,
                            bitrate: 2,
                          },
                          {
                            id: 'balanced',
                            label: 'Balanced',
                            desc: '720p · 30fps · 3.5 Mbps',
                            res: 720 as ExportResolution,
                            fps: 30 as const,
                            bitrate: 3.5,
                          },
                          {
                            id: 'high',
                            label: 'High Quality',
                            desc: '1080p · 30fps · 8 Mbps',
                            res: 1080 as ExportResolution,
                            fps: 30 as const,
                            bitrate: 8,
                          },
                        ] as const
                      ).map((prof) => {
                        const isActive =
                          settings.resolution === prof.res &&
                          settings.fps === prof.fps &&
                          Math.abs(settings.bitrateMbps - prof.bitrate) < 0.1;
                        return (
                          <button
                            key={prof.id}
                            type="button"
                            disabled={status === 'exporting'}
                            title={prof.desc}
                            onClick={() => {
                              setPresetId('custom');
                              setSettings((s) => ({
                                ...s,
                                resolution: prof.res,
                                fps: prof.fps,
                                bitrateMbps: prof.bitrate,
                              }));
                            }}
                            className={`py-1.5 px-2 rounded-md text-[11px] font-medium transition-colors truncate ${
                              isActive
                                ? 'bg-[#5b21b6] text-white'
                                : 'text-[#9e96c2] hover:text-white hover:bg-[#1a1829]'
                            }`}
                          >
                            {prof.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Export Source Quality Mode */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] text-[#9e96c2]">Export Source Mode</label>
                    <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-[#100f1a] border border-[#2a2640]">
                      <button
                        type="button"
                        disabled={status === 'exporting'}
                        onClick={() => setSettings((s) => ({ ...s, exportMode: 'final' }))}
                        className={`py-1.5 px-2 rounded-md text-[11px] font-medium transition-colors ${
                          settings.exportMode === 'final'
                            ? 'bg-[#7c3aed] text-white'
                            : 'text-[#9e96c2] hover:text-white'
                        }`}
                      >
                        Final Quality (Original)
                      </button>
                      <button
                        type="button"
                        disabled={status === 'exporting' || readyProxyCount === 0}
                        title={
                          readyProxyCount === 0
                            ? 'Generate at least one proxy first to enable fast draft export'
                            : 'Use cached low-res proxy files for a quick preview export'
                        }
                        onClick={() => setSettings((s) => ({ ...s, exportMode: 'proxy' }))}
                        className={`py-1.5 px-2 rounded-md text-[11px] font-medium transition-colors disabled:opacity-35 disabled:pointer-events-none ${
                          settings.exportMode === 'proxy'
                            ? 'bg-[#d97706] text-white'
                            : 'text-[#9e96c2] hover:text-white'
                        }`}
                      >
                        Fast Proxy Preview
                      </button>
                    </div>
                    {settings.exportMode === 'proxy' && (
                      <p className="text-[11px] text-[#fcd34d] bg-[#2a2011] border border-[#61471c] rounded-md px-2.5 py-1.5">
                        Draft mode: exporting with {readyProxyCount} cached proxy clip{readyProxyCount === 1 ? '' : 's'} for faster preview. Switch to Final Quality for original resolution.
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-4">
                    <label className="text-[#b5aed6] shrink-0">Format</label>
                    <select
                      disabled={status === 'exporting'}
                      value={settings.format}
                      onChange={(e) => {
                        setPresetId('custom');
                        setSettings((s) => ({ ...s, format: e.target.value as 'mp4' | 'webm' }));
                      }}
                      className="w-48 bg-[#1c1a2c] border border-[#302c49] focus:border-[#8b5cf6] rounded-md px-2.5 py-2 text-white outline-none cursor-pointer"
                    >
                      {caps.supportsMp4 && <option value="mp4">MP4 (H.264 / AAC)</option>}
                      {caps.supportsWebm && <option value="webm">WebM (VP8/VP9 / Opus)</option>}
                    </select>
                  </div>

                  <div className="flex items-center justify-between gap-4">
                    <label className="text-[#b5aed6] shrink-0">Resolution</label>
                    <select
                      disabled={status === 'exporting'}
                      value={String(settings.resolution)}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setPresetId('custom');
                        if (raw === 'custom') {
                          const currW = settings.customWidth || dims.width;
                          const currH = settings.customHeight || dims.height;
                          setWidthInput(String(currW));
                          setHeightInput(String(currH));
                          lockedRatioRef.current = currW / Math.max(1, currH);
                          setSettings((s) => ({
                            ...s,
                            resolution: 'custom',
                            customWidth: currW,
                            customHeight: currH,
                          }));
                        } else {
                          setSettings((s) => ({
                            ...s,
                            resolution: Number(raw) as ExportResolution,
                          }));
                        }
                      }}
                      className="w-48 bg-[#1c1a2c] border border-[#302c49] focus:border-[#8b5cf6] rounded-md px-2.5 py-2 text-white outline-none cursor-pointer"
                    >
                      {STANDARD_RESOLUTIONS.map((opt) => (
                        <option key={opt.value} value={String(opt.value)}>
                          {opt.label}
                        </option>
                      ))}
                      <option value="custom">Custom</option>
                    </select>
                  </div>

                  {/* Custom Resolution Panel (shown ONLY when Custom is selected) */}
                  {isCustomRes && (
                    <div className="rounded-lg bg-[#100f1a] border border-[#2d2945] p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-[#ddd6fe]">
                          Custom Dimensions
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={status === 'exporting'}
                            onClick={() => {
                              const nextLock = !(settings.lockAspect ?? true);
                              if (nextLock) {
                                const w = Number(widthInput);
                                const h = Number(heightInput);
                                if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
                                  lockedRatioRef.current = w / h;
                                }
                              }
                              setSettings((s) => ({ ...s, lockAspect: nextLock }));
                            }}
                            title={settings.lockAspect ? 'Unlock aspect ratio' : 'Lock aspect ratio'}
                            className={`flex items-center gap-1 px-2 py-1 rounded text-[10px] font-medium border transition-colors ${
                              settings.lockAspect
                                ? 'bg-[#3c2378] border-[#7c3aed] text-white'
                                : 'bg-[#1c1a2c] border-[#302c49] text-[#9e96c2] hover:text-white'
                            }`}
                          >
                            {settings.lockAspect ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                            <span>{settings.lockAspect ? 'Locked' : 'Unlocked'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={status === 'exporting'}
                            onClick={handleResetCustom}
                            title="Reset custom dimensions"
                            className="p-1 rounded bg-[#1c1a2c] border border-[#302c49] text-[#9e96c2] hover:text-white"
                          >
                            <RotateCcw className="w-3 h-3" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1">
                          <span className="text-[10px] text-[#8d86b0]">Width (px)</span>
                          <input
                            type="number"
                            disabled={status === 'exporting'}
                            value={widthInput}
                            onChange={(e) => handleWidthChange(e.target.value)}
                            step={2}
                            min={16}
                            max={7680}
                            aria-label="Custom export width"
                            className="w-full bg-[#1c1a2c] border border-[#302c49] focus:border-[#8b5cf6] rounded px-2 py-1.5 font-mono tabular-nums text-[12px] text-white outline-none"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10px] text-[#8d86b0]">Height (px)</span>
                          <input
                            type="number"
                            disabled={status === 'exporting'}
                            value={heightInput}
                            onChange={(e) => handleHeightChange(e.target.value)}
                            step={2}
                            min={16}
                            max={4320}
                            aria-label="Custom export height"
                            className="w-full bg-[#1c1a2c] border border-[#302c49] focus:border-[#8b5cf6] rounded px-2 py-1.5 font-mono tabular-nums text-[12px] text-white outline-none"
                          />
                        </label>
                      </div>

                      <div className="grid grid-cols-2 gap-2 items-end">
                        <label className="space-y-1">
                          <span className="text-[10px] text-[#8d86b0]">Aspect Ratio</span>
                          <select
                            disabled={status === 'exporting'}
                            value={settings.customAspect ?? 'custom'}
                            onChange={(e) => handleAspectPresetChange(e.target.value as ExportAspectPreset)}
                            aria-label="Custom aspect ratio"
                            className="w-full bg-[#1c1a2c] border border-[#302c49] focus:border-[#8b5cf6] rounded px-2 py-1.5 text-[11px] text-white outline-none cursor-pointer"
                          >
                            {ASPECT_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <div className="space-y-1">
                          <span className="text-[10px] text-[#8d86b0] block">Scaling Mode</span>
                          <div className="grid grid-cols-3 gap-0.5 p-0.5 rounded bg-[#181627] border border-[#2a2640]">
                            {(['fit', 'fill', 'crop'] as ExportScalingMode[]).map((mode) => (
                              <button
                                key={mode}
                                type="button"
                                disabled={status === 'exporting'}
                                onClick={() => setSettings((s) => ({ ...s, scalingMode: mode }))}
                                className={`py-1 rounded text-[10px] font-medium capitalize transition-colors ${
                                  (settings.scalingMode ?? 'fit') === mode
                                    ? 'bg-[#7c3aed] text-white'
                                    : 'text-[#9e96c2] hover:text-white'
                                }`}
                              >
                                {mode}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Quick common dimensions */}
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {QUICK_CUSTOM_SIZES.map((sz) => (
                          <button
                            key={sz.label}
                            type="button"
                            disabled={status === 'exporting'}
                            onClick={() => applyCustomSize(sz.w, sz.h)}
                            className="px-1.5 py-0.5 rounded bg-[#1a1829] hover:bg-[#2a2544] border border-[#2d2945] font-mono text-[10px] text-[#cfc9e8] transition-colors"
                          >
                            {sz.label}
                          </button>
                        ))}
                      </div>

                      {/* Saved Custom Presets (Save / Load / Rename / Delete) */}
                      <div className="pt-2 border-t border-[#232035] space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] text-[#8d86b0]">Saved Resolution Presets</span>
                          <button
                            type="button"
                            disabled={status === 'exporting' || !validation.valid}
                            onClick={() => setShowSavePreset((v) => !v)}
                            className="flex items-center gap-1 text-[10px] text-[#c4b5fd] hover:text-white disabled:opacity-40"
                          >
                            <BookmarkPlus className="w-3 h-3" />
                            <span>Save Preset</span>
                          </button>
                        </div>

                        {showSavePreset && (
                          <div className="flex gap-1.5">
                            <input
                              type="text"
                              value={presetNameInput}
                              onChange={(e) => setPresetNameInput(e.target.value)}
                              placeholder={`Preset name (${widthInput}×${heightInput})`}
                              className="flex-1 min-w-0 bg-[#1c1a2c] border border-[#302c49] focus:border-[#8b5cf6] rounded px-2 py-1 text-[11px] text-white outline-none"
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleSaveCustomPreset();
                              }}
                            />
                            <button
                              type="button"
                              onClick={handleSaveCustomPreset}
                              className="px-2 py-1 rounded bg-[#7c3aed] hover:bg-[#8b5cf6] text-[10px] font-semibold text-white"
                            >
                              Save
                            </button>
                          </div>
                        )}

                        {customPresets.length > 0 && (
                          <div className="space-y-1 max-h-24 overflow-y-auto overscroll-contain pr-0.5">
                            {customPresets.map((p) => (
                              <div
                                key={p.id}
                                className="flex items-center justify-between gap-1.5 px-2 py-1 rounded bg-[#171525] border border-[#26233a]"
                              >
                                {editingPresetId === p.id ? (
                                  <div className="flex items-center gap-1 flex-1 min-w-0">
                                    <input
                                      type="text"
                                      value={editingPresetName}
                                      onChange={(e) => setEditingPresetName(e.target.value)}
                                      className="flex-1 min-w-0 bg-[#100f1a] border border-[#8b5cf6] rounded px-1.5 py-0.5 text-[10px] text-white outline-none"
                                    />
                                    <button
                                      type="button"
                                      aria-label="Confirm rename"
                                      onClick={() => {
                                        const name = editingPresetName.trim() || p.name;
                                        commitPresets(
                                          customPresets.map((item) =>
                                            item.id === p.id ? { ...item, name } : item
                                          )
                                        );
                                        setEditingPresetId(null);
                                      }}
                                      className="p-0.5 text-[#34d399] hover:text-white"
                                    >
                                      <Check className="w-3 h-3" />
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={status === 'exporting'}
                                    onClick={() => {
                                      applyCustomSize(p.width, p.height, p.aspect);
                                      setSettings((s) => ({ ...s, scalingMode: p.scalingMode }));
                                    }}
                                    className="flex-1 min-w-0 text-left flex items-center gap-1.5 text-[10px] text-[#e4e0f5] hover:text-white truncate"
                                  >
                                    <span className="truncate font-medium">{p.name}</span>
                                    <span className="font-mono text-[#8d86b0] shrink-0">
                                      {p.width}×{p.height}
                                    </span>
                                  </button>
                                )}
                                <div className="flex items-center gap-0.5 shrink-0">
                                  <button
                                    type="button"
                                    title="Rename preset"
                                    onClick={() => {
                                      setEditingPresetId(p.id);
                                      setEditingPresetName(p.name);
                                    }}
                                    className="p-0.5 text-[#8d86b0] hover:text-white"
                                  >
                                    <Pencil className="w-2.5 h-2.5" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Delete preset"
                                    onClick={() =>
                                      commitPresets(customPresets.filter((item) => item.id !== p.id))
                                    }
                                    className="p-0.5 text-[#8d86b0] hover:text-[#f43f5e]"
                                  >
                                    <Trash2 className="w-2.5 h-2.5" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Scaling mode for standard presets when aspect differs */}
                  {!isCustomRes && (
                    <div className="flex items-center justify-between gap-4">
                      <label className="text-[#b5aed6] shrink-0">Scaling Mode</label>
                      <div className="w-48 grid grid-cols-3 gap-0.5 p-0.5 rounded-md bg-[#100f1a] border border-[#2a2640]">
                        {(['fit', 'fill', 'crop'] as ExportScalingMode[]).map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            disabled={status === 'exporting'}
                            onClick={() => setSettings((s) => ({ ...s, scalingMode: mode }))}
                            className={`py-1 rounded text-[11px] font-medium capitalize transition-colors ${
                              (settings.scalingMode ?? 'fit') === mode
                                ? 'bg-[#7c3aed] text-white'
                                : 'text-[#9e96c2] hover:text-white'
                            }`}
                          >
                            {mode}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Validation Error & Low-End Hardware Warning */}
                  {!validation.valid && validation.error && (
                    <div className="p-2.5 rounded-lg bg-[#2e1620] border border-[#61273b] text-[#fecdd3] text-[11px] flex items-start gap-2">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#f43f5e]" />
                      <span>{validation.error}</span>
                    </div>
                  )}
                  {validation.valid && validation.warning && (
                    <div className="p-2.5 rounded-lg bg-[#2a2011] border border-[#61471c] text-[#fcd34d] text-[11px] flex items-start gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#fbbf24]" />
                      <span>{validation.warning}</span>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-4">
                    <label className="text-[#b5aed6] shrink-0">Frame Rate</label>
                    <select
                      disabled={status === 'exporting'}
                      value={settings.fps}
                      onChange={(e) => {
                        setPresetId('custom');
                        setSettings((s) => ({ ...s, fps: Number(e.target.value) as 24 | 25 | 30 }));
                      }}
                      className="w-48 bg-[#1c1a2c] border border-[#302c49] focus:border-[#8b5cf6] rounded-md px-2.5 py-2 text-white outline-none cursor-pointer"
                    >
                      <option value={24}>24 FPS</option>
                      <option value={25}>25 FPS</option>
                      <option value={30}>30 FPS</option>
                    </select>
                  </div>

                  <div className="flex items-center justify-between gap-4">
                    <label className="text-[#b5aed6] shrink-0">Bitrate</label>
                    <select
                      disabled={status === 'exporting'}
                      value={bitrateTier}
                      onChange={(e) => {
                        const val = e.target.value;
                        const map: Record<string, number> = {
                          low: 2,
                          recommended: 3.5,
                          high: 8,
                          custom: settings.bitrateMbps,
                        };
                        setPresetId('custom');
                        setSettings((s) => ({ ...s, bitrateMbps: map[val] ?? 3.5 }));
                      }}
                      className="w-48 bg-[#1c1a2c] border border-[#302c49] focus:border-[#8b5cf6] rounded-md px-2.5 py-2 text-white outline-none cursor-pointer"
                    >
                      <option value="low">Compact (2.0 Mbps)</option>
                      <option value="recommended">Recommended (3.5 Mbps)</option>
                      <option value="high">High (8.0 Mbps)</option>
                      <option value="custom">Custom ({settings.bitrateMbps.toFixed(1)} Mbps)</option>
                    </select>
                  </div>

                  <div className="space-y-1 pt-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-[#8d86b0]">Fine-tune bitrate</span>
                      <span className="font-mono tabular-nums text-[#e9ddff]">
                        {settings.bitrateMbps.toFixed(1)} Mbps
                      </span>
                    </div>
                    <input
                      disabled={status === 'exporting'}
                      type="range"
                      min={1}
                      max={12}
                      step={0.5}
                      value={settings.bitrateMbps}
                      onChange={(e) => {
                        setPresetId('custom');
                        setSettings((s) => ({ ...s, bitrateMbps: parseFloat(e.target.value) }));
                      }}
                      className="w-full studio-slider"
                    />
                  </div>

                  <label className="pt-2 flex items-center gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={hwAccel}
                      onChange={(e) => setHwAccel(e.target.checked)}
                      className="w-4 h-4 accent-[#7c3aed] rounded"
                    />
                    <span className="text-[12px] text-[#d4cff0]">
                      Hardware Acceleration (if available)
                    </span>
                  </label>

                  {activePreset.recommendedAspect &&
                    activePreset.recommendedAspect !== project.settings.aspectRatio && (
                      <p className="text-[11px] text-[#c4b5fd] bg-[#211b3b] border border-[#3f346b] rounded-md px-3 py-2">
                        Tip: {activePreset.label} recommends {activePreset.recommendedAspect}. Current canvas is {project.settings.aspectRatio}.
                      </p>
                    )}

                  {!caps.supportsMp4 && (
                    <p className="text-[11px] text-[#9790b8] leading-relaxed">
                      This browser exports natively to WebM. For H.264/MP4 FFmpeg encoding on Windows, download the C++17 Desktop Kit from the top bar.
                    </p>
                  )}
                </div>
              )}

              {status === 'exporting' && (
                <div className="space-y-2 pt-2">
                  <div className="flex justify-between text-[11px] font-mono tabular-nums text-[#e9ddff]">
                    <span>Rendering video frames...</span>
                    <span>{Math.round(progress.progress * 100)}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-[#242038] overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[#7c3aed] to-[#a855f7] transition-all duration-150"
                      style={{ width: `${Math.round(progress.progress * 100)}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-[10px] font-mono tabular-nums text-[#8d86b0]">
                    <span>
                      {formatTimecode(progress.currentTime)} / {formatTimecode(progress.totalDuration)}
                    </span>
                    <span>Elapsed {progress.elapsedSeconds.toFixed(1)}s</span>
                  </div>
                </div>
              )}

              {status === 'done' && outputInfo && (
                <div className="p-3 rounded-lg bg-[#102924] border border-[#1d5e50] text-[#a7f3d0] text-[12px] space-y-1">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-[#34d399]" />
                    <span>
                      {outputInfo.savedNative ? 'Saved ' : 'Downloaded '}
                      <strong>{outputInfo.filename}</strong> ({formatFileSize(outputInfo.size)}).
                    </span>
                  </div>
                  {outputInfo.savedPath && (
                    <div className="pl-6 text-[10px] font-mono text-[#6ee7b7] truncate" title={outputInfo.savedPath}>
                      {outputInfo.savedPath}
                    </div>
                  )}
                  {outputInfo.verifiedW !== null && outputInfo.verifiedH !== null && (
                    <div className="pl-6 text-[11px] font-mono tabular-nums text-[#6ee7b7]">
                      {outputInfo.verifiedW === outputInfo.requestedW &&
                      outputInfo.verifiedH === outputInfo.requestedH
                        ? `Verified file metadata: ${outputInfo.verifiedW} × ${outputInfo.verifiedH} px`
                        : `Warning: encoder produced ${outputInfo.verifiedW} × ${outputInfo.verifiedH} px (requested ${outputInfo.requestedW} × ${outputInfo.requestedH} px)`}
                    </div>
                  )}
                </div>
              )}

              {status === 'error' && error && (
                <div className="p-3 rounded-lg bg-[#2e1620] border border-[#61273b] text-[#fecdd3] text-[12px] flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#f43f5e]" />
                  <span>{error}</span>
                </div>
              )}
            </div>

            {/* Right Live Video Preview Card (bounded thumbnail canvas matching output aspect) */}
            <div className="lg:w-[270px] shrink-0 flex flex-col justify-center items-center gap-2.5">
              <div
                className="relative w-full max-h-[260px] rounded-lg overflow-hidden bg-black border border-[#2d2945] shadow-xl flex items-center justify-center"
                style={{ aspectRatio: `${previewDims.width} / ${previewDims.height}` }}
              >
                <canvas
                  ref={previewCanvasRef}
                  width={previewDims.width}
                  height={previewDims.height}
                  className="w-full h-full object-contain block"
                />
                {totalDuration > 0.05 && (
                  <button
                    onClick={() => setPreviewPlaying((p) => !p)}
                    aria-label={previewPlaying ? 'Pause preview' : 'Play preview'}
                    className="absolute inset-0 m-auto w-11 h-11 rounded-full bg-black/55 hover:bg-[#7c3aed]/90 border border-white/30 text-white flex items-center justify-center transition-colors"
                  >
                    {previewPlaying ? (
                      <Pause className="w-4 h-4 fill-current" />
                    ) : (
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    )}
                  </button>
                )}
              </div>
              <div className="w-full flex items-center justify-between text-[11px] font-mono tabular-nums text-[#9e96c2]">
                <span>{dims.width} × {dims.height}</span>
                <span>{formatTimecode(previewTime)}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Summary & Action Bar */}
        <div className="px-5 py-3.5 border-t border-[#252238] bg-[#100f1a] flex items-center justify-between gap-4">
          <div className="flex items-center gap-5 text-[12px]">
            <div>
              <span className="text-[#8d86b0] mr-1.5">Duration:</span>
              <span className="font-mono tabular-nums text-[#f3f1fc] font-medium">
                {formatTimecode(totalDuration)}
              </span>
            </div>
            <div>
              <span className="text-[#8d86b0] mr-1.5">File Size:</span>
              <span className="font-mono tabular-nums text-[#f3f1fc] font-medium">
                ~{formatFileSize(estimatedBytes)}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {status === 'exporting' ? (
              <button
                onClick={handleCancel}
                className="px-4 py-2 rounded-lg bg-[#2e1920] hover:bg-[#42232d] text-[#fda4af] text-[12px] font-semibold"
              >
                Cancel Export
              </button>
            ) : (
              <>
                <button
                  onClick={onClose}
                  className="px-4 py-2 rounded-lg bg-[#1d1b2d] hover:bg-[#2a2640] text-[#d4cff0] text-[12px] font-medium"
                >
                  Close
                </button>
                <button
                  disabled={totalDuration <= 0.05 || !validation.valid}
                  onClick={handleStart}
                  className="flex items-center gap-2 px-5 py-2 rounded-lg bg-[#7c3aed] hover:bg-[#8b5cf6] disabled:opacity-40 text-white text-[12px] font-semibold shadow-lg transition-colors"
                >
                  <Rocket className="w-3.5 h-3.5" />
                  <span>{status === 'done' ? 'Export Again' : 'Export'}</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
