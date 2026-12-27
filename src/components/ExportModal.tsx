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
  FolderOpen,
  Cpu,
  HardDrive,
} from 'lucide-react';
import {
  CustomResolutionPreset,
  ExportAspectPreset,
  ExportAudioBitrateKbps,
  ExportAudioSampleRate,
  ExportEncoderPreference,
  ExportQualityPreset,
  ExportResolution,
  ExportScalingMode,
  ExportSettings,
  ExportVideoCodec,
  PersistedExportConfig,
  ProjectData,
} from '../types/editor';
import {
  AUDIO_BITRATE_OPTIONS,
  AUDIO_SAMPLE_RATE_OPTIONS,
  computeMaxSourceHeight,
  detectExportCapabilities,
  estimateExportBytes,
  exportTimelineAudioOnlyWav,
  exportTimelineNativeFfmpeg,
  exportTimelineToBlob,
  ExportProgress,
  getProjectDuration,
  getRecommendedBitrateMbps,
  inspectVideoBlobMetadata,
  QUALITY_PRESETS,
  saveExportBlobDesktop,
  validateClientExportFilename,
} from '../engine/exportEngine';
import {
  isTauriDesktop,
  NativeExportCapabilities,
  NativeExportDestinationValidation,
  openFolderInExplorerNative,
  pickFfmpegExeNative,
  pickFolderNative,
  probeExportCapabilitiesNative,
  setCustomFfmpegPathNative,
  validateExportDestinationNative,
} from '../desktop/tauriBridge';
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

const LAST_EXPORT_KEY = 'cineeditor_last_export_config_v2';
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
  { value: 480, label: '480p (Balanced SD)' },
  { value: 720, label: '720p HD (Recommended)' },
  { value: 1080, label: '1080p Full HD' },
  { value: 1440, label: '1440p QHD' },
  { value: 2160, label: '2160p (4K UHD)' },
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

function slugifyName(raw: string): string {
  const s = (raw || 'cineeditor-video')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s || 'cineeditor-video';
}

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

function formatDurationShort(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec) || sec < 0) return 'Calculating...';
  const total = Math.round(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
}

type PresetId = 'local' | 'youtube' | 'tiktok' | 'vimeo' | 'custom';

interface PlatformPreset {
  id: PresetId;
  label: string;
  desc: string;
  resolution: ExportResolution;
  fps: 24 | 25 | 30;
  qualityPreset: ExportQualityPreset;
  icon: React.ComponentType<{ className?: string }>;
  iconColor: string;
  recommendedAspect?: string;
}

const PLATFORM_PRESETS: PlatformPreset[] = [
  {
    id: 'local',
    label: 'MP4 Standard',
    desc: 'Universal 720p H.264/AAC MP4 for everyday playback',
    resolution: 720,
    fps: 30,
    qualityPreset: 'medium',
    icon: Monitor,
    iconColor: '#a78bfa',
  },
  {
    id: 'youtube',
    label: 'YouTube',
    desc: 'Crisp 1080p Full HD H.264/AAC delivery',
    resolution: 1080,
    fps: 30,
    qualityPreset: 'high',
    icon: Youtube,
    iconColor: '#f43f5e',
    recommendedAspect: '16:9',
  },
  {
    id: 'tiktok',
    label: 'TikTok / Reels',
    desc: 'Compact mobile-ready MP4 export',
    resolution: 720,
    fps: 30,
    qualityPreset: 'medium',
    icon: Clapperboard,
    iconColor: '#22d3ee',
    recommendedAspect: '9:16',
  },
  {
    id: 'vimeo',
    label: 'Vimeo',
    desc: 'High-clarity cinematic 24 fps MP4 delivery',
    resolution: 1080,
    fps: 24,
    qualityPreset: 'best',
    icon: Video,
    iconColor: '#38bdf8',
    recommendedAspect: '16:9',
  },
  {
    id: 'custom',
    label: 'Custom',
    desc: 'Fine-tune codec, audio, bitrate, and resolution',
    resolution: 720,
    fps: 30,
    qualityPreset: 'custom',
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
  const isDesktop = isTauriDesktop();
  const browserCaps = useMemo(() => detectExportCapabilities(), []);
  const totalDuration = useMemo(() => getProjectDuration(project), [project]);
  const deviceMem = useMemo(() => detectDeviceMemoryGB(), []);
  const maxSourceHeight = useMemo(() => computeMaxSourceHeight(project), [project]);

  const [nativeCaps, setNativeCaps] = useState<NativeExportCapabilities | null>(null);
  const [capsLoading, setCapsLoading] = useState<boolean>(isDesktop);

  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    probeExportCapabilitiesNative()
      .then((res) => {
        if (!active) return;
        setNativeCaps(res);
      })
      .finally(() => {
        if (active) setCapsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isDesktop]);

  const initialConfig = useMemo<PersistedExportConfig>(() => {
    const projCfg = project.settings.exportConfig;
    const storedCfg = loadStoredExportConfig();
    const defaultDims = getDimensionsForAspect(project.settings.aspectRatio, 720);
    const merged = projCfg || storedCfg;
    const customW = merged?.customWidth && merged.customWidth > 0 ? merged.customWidth : defaultDims.width;
    const customH = merged?.customHeight && merged.customHeight > 0 ? merged.customHeight : defaultDims.height;
    const defaultLowEnd = (deviceMem ?? 4) <= 4;
    return {
      resolution: merged?.resolution ?? 720,
      customWidth: customW,
      customHeight: customH,
      customAspect: merged?.customAspect ?? detectMatchingExportAspect(customW, customH),
      lockAspect: merged?.lockAspect ?? true,
      scalingMode: merged?.scalingMode ?? 'fit',
      fps: merged?.fps ?? project.settings.fps,
      bitrateMbps: merged?.bitrateMbps ?? 3.5,
      format: 'mp4', // MP4 is always the default export format
      exportMode: merged?.exportMode ?? 'final',
      videoCodec: merged?.videoCodec ?? 'h264',
      encoderPreference: merged?.encoderPreference ?? 'auto',
      audioSampleRate: merged?.audioSampleRate ?? 48000,
      audioBitrateKbps: merged?.audioBitrateKbps ?? 128,
      qualityPreset: merged?.qualityPreset ?? 'medium',
      lowEndMode: merged?.lowEndMode ?? defaultLowEnd,
      outputDir: merged?.outputDir ?? '',
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [presetId, setPresetId] = useState<PresetId>(
    initialConfig.resolution === 'custom' ? 'custom' : 'local'
  );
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
    videoCodec: initialConfig.videoCodec ?? 'h264',
    encoderPreference: initialConfig.encoderPreference ?? 'auto',
    audioSampleRate: initialConfig.audioSampleRate ?? 48000,
    audioBitrateKbps: initialConfig.audioBitrateKbps ?? 128,
    qualityPreset: initialConfig.qualityPreset ?? 'medium',
    lowEndMode: initialConfig.lowEndMode ?? (deviceMem ?? 4) <= 4,
    outputDir: initialConfig.outputDir ?? '',
  });

  const [outputDir, setOutputDir] = useState<string>(initialConfig.outputDir ?? '');
  const [filenameInput, setFilenameInput] = useState<string>(() => {
    const resLabel =
      initialConfig.resolution === 'custom'
        ? `${initialConfig.customWidth}x${initialConfig.customHeight}`
        : `${initialConfig.resolution}p`;
    return `${slugifyName(project.name)}-${resLabel}.mp4`;
  });
  const [destValidation, setDestValidation] = useState<NativeExportDestinationValidation | null>(null);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);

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
    etaSeconds: null,
    stage: 'Preparing export...',
    framesRendered: 0,
    totalFrames: Math.max(1, Math.round(totalDuration * settings.fps)),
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
    duration?: number | null;
    videoCodec?: string | null;
    audioCodec?: string | null;
    encoderUsed?: string;
    framesWritten?: number;
    warnings?: string[];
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

  const upscalingWarning =
    maxSourceHeight > 0 && dims.height > maxSourceHeight
      ? `Selected height (${dims.height}p) exceeds your highest source clip (${maxSourceHeight}p). Exporting higher than source adds file size without adding real detail.`
      : null;

  const estimatedBytes = useMemo(
    () => estimateExportBytes(totalDuration, settings.bitrateMbps, settings.audioBitrateKbps ?? 128),
    [totalDuration, settings.bitrateMbps, settings.audioBitrateKbps]
  );

  // Sync extension on filename when user switches MP4 <-> WebM
  useEffect(() => {
    setFilenameInput((prev) => {
      const clean = prev.trim().replace(/\.(mp4|webm)$/i, '');
      return `${clean || slugifyName(project.name)}.${settings.format}`;
    });
  }, [settings.format, project.name]);

  const clientFilenameCheck = useMemo(
    () => validateClientExportFilename(filenameInput, settings.format),
    [filenameInput, settings.format]
  );

  // Real-time destination & disk-space validation on desktop
  useEffect(() => {
    if (!isDesktop) {
      setDestValidation(null);
      return;
    }
    if (!outputDir.trim() || !clientFilenameCheck.valid) {
      setDestValidation(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      validateExportDestinationNative({
        folder: outputDir,
        filename: filenameInput,
        extension: settings.format,
        estimatedBytes,
      })
        .then((res) => {
          if (!cancelled) setDestValidation(res);
        })
        .catch(() => {
          if (!cancelled) setDestValidation(null);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isDesktop, outputDir, filenameInput, settings.format, estimatedBytes, clientFilenameCheck.valid]);

  // Real codec availability (never show unavailable hardware encoders as active!)
  const videoCodec: ExportVideoCodec = settings.videoCodec ?? 'h264';
  const encoderPref: ExportEncoderPreference = settings.encoderPreference ?? 'auto';
  const h264HwList = nativeCaps?.hwH264Encoders ?? [];
  const hevcHwList = nativeCaps?.hwHevcEncoders ?? [];
  const activeHwList = videoCodec === 'h265' ? hevcHwList : h264HwList;
  const hevcSupported = isDesktop
    ? Boolean(nativeCaps?.ffmpegAvailable && (nativeCaps.hasLibx265 || hevcHwList.length > 0))
    : false;
  const h264Supported = isDesktop
    ? Boolean(nativeCaps?.ffmpegAvailable && (nativeCaps.hasLibx264 || h264HwList.length > 0))
    : browserCaps.supportsMp4;
  const hwAvailableForCodec = isDesktop && activeHwList.length > 0;
  const nativeFfmpegReady = Boolean(isDesktop && nativeCaps?.ffmpegAvailable);

  const [locatingFfmpeg, setLocatingFfmpeg] = useState(false);
  const [exportingAudio, setExportingAudio] = useState(false);

  const handleExportAudioOnly = async () => {
    if (totalDuration <= 0.05 || exportingAudio) return;
    setExportingAudio(true);
    setError(null);
    try {
      const res = await exportTimelineAudioOnlyWav(project, settings.audioSampleRate ?? 48000);
      const url = URL.createObjectURL(res.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Audio export failed.');
    } finally {
      setExportingAudio(false);
    }
  };

  const handleLocateFfmpeg = async () => {
    if (!isDesktop) return;
    setLocatingFfmpeg(true);
    setError(null);
    try {
      const picked = await pickFfmpegExeNative();
      if (!picked) return;
      await setCustomFfmpegPathNative(picked);
      const refreshed = await probeExportCapabilitiesNative();
      if (refreshed) {
        setNativeCaps(refreshed);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not validate selected FFmpeg executable.');
    } finally {
      setLocatingFfmpeg(false);
    }
  };

  // Auto-keep codec valid if user switched from native -> browser or codec unsupported
  const codecError = useMemo(() => {
    if (settings.format === 'mp4') {
      if (isDesktop && !capsLoading && nativeCaps && !nativeCaps.ffmpegAvailable) {
        return 'FFmpeg was not found automatically. Click "Locate FFmpeg..." to select ffmpeg.exe, or rebuild the Windows installer with bundled FFmpeg.';
      }
      if (isDesktop && !capsLoading && nativeCaps?.ffmpegAvailable) {
        if (videoCodec === 'h265' && !hevcSupported) {
          return 'H.265 / HEVC encoder is not available in this FFmpeg build. Select H.264 instead.';
        }
        if (videoCodec === 'h264' && !h264Supported) {
          return 'H.264 encoder is not available in this FFmpeg build.';
        }
        if (encoderPref === 'hardware' && !hwAvailableForCodec) {
          return `No hardware ${videoCodec.toUpperCase()} encoder is available on this system. Switch to Auto or Software.`;
        }
      }
    }
    return null;
  }, [
    settings.format,
    isDesktop,
    capsLoading,
    nativeCaps,
    videoCodec,
    hevcSupported,
    h264Supported,
    encoderPref,
    hwAvailableForCodec,
  ]);

  // Bounded modal preview thumbnail (never allocate 4K preview frames on low-end PCs)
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

  const activePreset = PLATFORM_PRESETS.find((p) => p.id === presetId) || PLATFORM_PRESETS[0];
  const activeQualitySpec =
    QUALITY_PRESETS.find((q) => q.id === (settings.qualityPreset ?? 'medium')) ?? QUALITY_PRESETS[2];

  // Persist export config without mutating project canvas/timeline settings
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
      videoCodec,
      encoderPreference: encoderPref,
      audioSampleRate: settings.audioSampleRate ?? 48000,
      audioBitrateKbps: settings.audioBitrateKbps ?? 128,
      qualityPreset: settings.qualityPreset ?? 'medium',
      lowEndMode: settings.lowEndMode ?? (deviceMem ?? 4) <= 4,
      outputDir,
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
    videoCodec,
    encoderPref,
    settings.audioSampleRate,
    settings.audioBitrateKbps,
    settings.qualityPreset,
    settings.lowEndMode,
    outputDir,
  ]);

  useEffect(() => {
    const cache = previewCacheRef.current;
    return () => disposeMediaElementCache(cache);
  }, []);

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
    setSettings((s) => {
      const qp = s.qualityPreset ?? 'medium';
      const nextBitrate =
        qp === 'custom' ? s.bitrateMbps : getRecommendedBitrateMbps(qp, h, s.fps, s.videoCodec ?? 'h264');
      return {
        ...s,
        resolution: 'custom',
        customWidth: w,
        customHeight: h,
        customAspect: aspect,
        bitrateMbps: nextBitrate,
      };
    });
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
      const targetDims = getDimensionsForAspect(
        project.settings.aspectRatio,
        typeof preset.resolution === 'number' ? preset.resolution : 720
      );
      const nextBitrate = getRecommendedBitrateMbps(
        preset.qualityPreset,
        targetDims.height,
        preset.fps,
        videoCodec
      );
      setSettings((s) => ({
        ...s,
        format: 'mp4',
        resolution: preset.resolution,
        fps: preset.fps,
        qualityPreset: preset.qualityPreset,
        bitrateMbps: nextBitrate,
      }));
    }
  };

  const handleBrowseFolder = async () => {
    const picked = await pickFolderNative('Choose Export Output Folder');
    if (picked) {
      setOutputDir(picked);
      setSettings((s) => ({ ...s, outputDir: picked }));
    }
  };

  const runExportNow = async (skipOverwriteCheck = false) => {
    if (isCustomRes && !validation.valid) {
      setError(validation.error || 'Please fix the custom resolution before exporting.');
      setStatus('error');
      return;
    }
    if (!clientFilenameCheck.valid) {
      setError(clientFilenameCheck.error || 'Invalid output filename.');
      setStatus('error');
      return;
    }
    if (codecError) {
      setError(codecError);
      setStatus('error');
      return;
    }

    // Desktop native FFmpeg export path
    if (nativeFfmpegReady) {
      let chosenDir = outputDir.trim();
      if (!chosenDir) {
        const picked = await pickFolderNative('Choose Export Output Folder');
        if (!picked) return;
        chosenDir = picked;
        setOutputDir(picked);
        setSettings((s) => ({ ...s, outputDir: picked }));
      }

      const check = await validateExportDestinationNative({
        folder: chosenDir,
        filename: filenameInput,
        extension: settings.format,
        estimatedBytes,
      });
      if (!check || !check.valid) {
        setError(check?.error || 'Could not validate export destination folder.');
        setStatus('error');
        return;
      }
      if (check.fileExists && !skipOverwriteCheck) {
        setDestValidation(check);
        setConfirmOverwrite(true);
        return;
      }

      setConfirmOverwrite(false);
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
            outputDir: chosenDir,
            outputFilename: check.normalizedFilename,
          }
        : {
            ...settings,
            outputDir: chosenDir,
            outputFilename: check.normalizedFilename,
          };

      try {
        const result = await exportTimelineNativeFfmpeg(
          project,
          exportPayload,
          check.fullPath,
          (p) => setProgress(p),
          controller.signal
        );
        setOutputInfo({
          size: result.fileSize,
          filename: result.fileName,
          savedNative: true,
          savedPath: result.path,
          requestedW: result.requestedWidth,
          requestedH: result.requestedHeight,
          verifiedW: result.verifiedWidth,
          verifiedH: result.verifiedHeight,
          duration: result.duration,
          videoCodec: result.videoCodec,
          audioCodec: result.audioCodec,
          encoderUsed: result.encoderUsed,
          framesWritten: result.framesWritten,
          warnings: result.warnings,
        });
        setStatus('done');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Export failed.');
        setStatus('error');
      } finally {
        abortRef.current = null;
      }
      return;
    }

    // Browser / web preview fallback path (MediaRecorder)
    setError(null);
    setPreviewPlaying(false);
    setStatus('exporting');
    const controller = new AbortController();
    abortRef.current = controller;

    const exportPayload: ExportSettings = isCustomRes
      ? { ...settings, customWidth: Number(widthInput), customHeight: Number(heightInput) }
      : settings;

    try {
      const result = await exportTimelineToBlob(
        project,
        exportPayload,
        (p) => setProgress(p),
        controller.signal
      );
      const baseName = clientFilenameCheck.normalized.replace(/\.(mp4|webm)$/i, '');
      const filename = `${baseName}.${result.extension}`;
      const saved = await saveExportBlobDesktop(result.blob, filename, result.extension);
      if (!saved) {
        setStatus('idle');
        return;
      }
      const warnList: string[] = [];
      if (settings.format === 'mp4' && result.extension !== 'mp4') {
        warnList.push(
          'Browser preview MediaRecorder does not support H.264/MP4 natively and produced WebM. Use the Windows desktop app with FFmpeg for genuine H.264/AAC MP4 exports.'
        );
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
        encoderUsed: `Browser MediaRecorder (${result.extension.toUpperCase()})`,
        warnings: warnList,
      });
      setStatus('done');

      inspectVideoBlobMetadata(result.blob).then((meta) => {
        if (!meta || meta.width <= 0 || meta.height <= 0) return;
        setOutputInfo((prev) =>
          prev
            ? {
                ...prev,
                verifiedW: meta.width,
                verifiedH: meta.height,
                duration: meta.duration || prev.duration,
              }
            : prev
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

  const handleOpenFolder = async () => {
    const target = outputInfo?.savedPath || outputDir;
    if (!target) return;
    try {
      await openFolderInExplorerNative(target);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open output folder.');
    }
  };

  const canStart =
    totalDuration > 0.05 &&
    validation.valid &&
    clientFilenameCheck.valid &&
    !codecError &&
    !(isDesktop && destValidation && !destValidation.valid);

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
      <div className="w-full max-w-[960px] rounded-xl bg-[#13121e] border border-[#2b2742] shadow-2xl overflow-hidden flex flex-col max-h-[92vh] relative">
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

        <div className="flex-1 flex min-h-0 overflow-hidden flex-col md:flex-row">
          {/* Left Sidebar: Brand + Delivery Presets */}
          <aside className="md:w-[208px] shrink-0 bg-[#171528] border-b md:border-b-0 md:border-r border-[#27233d] p-3 flex md:flex-col gap-1.5 min-h-0 overflow-x-auto md:overflow-x-hidden md:overflow-y-auto overscroll-contain">
            <div className="hidden md:flex items-center gap-2.5 px-2 pt-1 pb-3">
              <svg width="26" height="26" viewBox="0 0 28 28" fill="none" aria-hidden="true">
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
              <div>
                <div className="text-[15px] font-bold tracking-tight text-white leading-none">
                  Export Studio
                </div>
                <div className="text-[10px] text-[#8d86b0] mt-1">
                  {nativeFfmpegReady ? 'Native FFmpeg Engine' : isDesktop ? 'Checking FFmpeg...' : 'Browser Preview'}
                </div>
              </div>
            </div>

            {PLATFORM_PRESETS.map((preset) => {
              const Icon = preset.icon;
              const active = presetId === preset.id;
              return (
                <button
                  key={preset.id}
                  disabled={status === 'exporting'}
                  onClick={() => applyPreset(preset)}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 text-left ${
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

            <div className="hidden md:block mt-auto pt-3 border-t border-[#27233d] space-y-1.5 px-1 text-[10px] text-[#8d86b0]">
              <div className="flex items-center gap-1.5 text-[#c4b5fd] font-medium">
                <Cpu className="w-3.5 h-3.5 shrink-0" />
                <span>Low-End Engine</span>
              </div>
              <p className="leading-relaxed">
                Streams frames directly to FFmpeg with bounded decoder memory — safe for Celeron N3150 &amp; 4 GB RAM.
              </p>
              {isDesktop && nativeCaps?.ffmpegAvailable && (
                <div className="pt-1 space-y-0.5 font-mono text-[9px]">
                  <div className="text-[#6ee7b7] truncate">
                    FFmpeg ready · {hwAvailableForCodec ? `HW: ${activeHwList[0]}` : 'SW fallback'}
                  </div>
                  {nativeCaps.ffmpegVersion && (
                    <div className="text-[#a5b4fc] truncate" title={nativeCaps.ffmpegVersion}>
                      {nativeCaps.ffmpegVersion}
                    </div>
                  )}
                  {nativeCaps.ffmpegPath && (
                    <div className="text-[#8d86b0] truncate" title={nativeCaps.ffmpegPath}>
                      {nativeCaps.ffmpegPath}
                    </div>
                  )}
                </div>
              )}
              {isDesktop && !capsLoading && nativeCaps && !nativeCaps.ffmpegAvailable && (
                <button
                  type="button"
                  onClick={() => void handleLocateFfmpeg()}
                  disabled={locatingFfmpeg}
                  className="mt-1 w-full px-2 py-1 rounded bg-[#2d1a26] hover:bg-[#3f2234] border border-[#61273b] text-[10px] font-medium text-[#fecdd3] transition-colors disabled:opacity-50"
                >
                  {locatingFfmpeg ? 'Checking...' : 'Locate ffmpeg.exe...'}
                </button>
              )}
            </div>
          </aside>

          {/* Center Controls + Right Preview / Progress */}
          <div className="flex-1 min-h-0 p-5 pr-4 overflow-y-auto overscroll-contain flex flex-col lg:flex-row gap-5 min-w-0">
            <div className="flex-1 space-y-3.5 min-w-0">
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
                  {/* Output File & Folder */}
                  <div className="rounded-lg bg-[#100f1a] border border-[#2a2640] p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] text-[#9e96c2] font-medium">Output File</label>
                      {destValidation?.freeDiskBytes != null && (
                        <span className="flex items-center gap-1 text-[10px] font-mono tabular-nums text-[#8d86b0]">
                          <HardDrive className="w-3 h-3" />
                          {formatFileSize(destValidation.freeDiskBytes)} free
                        </span>
                      )}
                    </div>
                    <input
                      type="text"
                      disabled={status === 'exporting'}
                      value={filenameInput}
                      onChange={(e) => {
                        setFilenameInput(e.target.value);
                        setConfirmOverwrite(false);
                      }}
                      placeholder={`my-video.${settings.format}`}
                      aria-label="Output filename"
                      className="w-full bg-[#1c1a2c] border border-[#302c49] focus:border-[#8b5cf6] rounded px-2.5 py-1.5 text-[12px] font-mono text-white outline-none"
                    />
                    {!clientFilenameCheck.valid && clientFilenameCheck.error && (
                      <p className="text-[10px] text-[#fda4af]">{clientFilenameCheck.error}</p>
                    )}

                    {isDesktop && (
                      <div className="space-y-1 pt-0.5">
                        <label className="text-[10px] text-[#8d86b0]">Output Folder</label>
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            disabled={status === 'exporting'}
                            value={outputDir}
                            onChange={(e) => {
                              setOutputDir(e.target.value);
                              setConfirmOverwrite(false);
                            }}
                            placeholder="Choose folder (or prompt on Export)..."
                            aria-label="Output folder"
                            className="flex-1 min-w-0 bg-[#1c1a2c] border border-[#302c49] focus:border-[#8b5cf6] rounded px-2.5 py-1.5 text-[11px] font-mono text-[#d4cff0] outline-none"
                          />
                          <button
                            type="button"
                            disabled={status === 'exporting'}
                            onClick={handleBrowseFolder}
                            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#231f3a] hover:bg-[#322c52] border border-[#3a345c] text-[11px] font-medium text-white shrink-0"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                            <span>Browse</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {destValidation && !destValidation.valid && destValidation.error && (
                      <p className="text-[10px] text-[#fda4af]">{destValidation.error}</p>
                    )}
                    {destValidation?.valid && destValidation.warning && (
                      <p className="text-[10px] text-[#fcd34d]">{destValidation.warning}</p>
                    )}
                    {destValidation?.valid && destValidation.fileExists && !confirmOverwrite && (
                      <p className="text-[10px] text-[#fbbf24]">
                        A file with this name already exists. You will be asked to confirm overwrite before exporting.
                      </p>
                    )}
                  </div>

                  {/* Format & Video Codec */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <label className="space-y-1">
                      <span className="text-[11px] text-[#b5aed6] block">Format</span>
                      <select
                        disabled={status === 'exporting'}
                        value={settings.format}
                        onChange={(e) => {
                          setPresetId('custom');
                          setSettings((s) => ({ ...s, format: e.target.value as 'mp4' | 'webm' }));
                        }}
                        className="w-full bg-[#1c1a2c] border border-[#302c49] focus:border-[#8b5cf6] rounded-md px-2.5 py-1.5 text-white outline-none cursor-pointer"
                      >
                        <option value="mp4">MP4 (.mp4)</option>
                        <option value="webm">WebM (.webm)</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] text-[#b5aed6] block">Video Codec</span>
                      <select
                        disabled={status === 'exporting' || settings.format === 'webm'}
                        value={videoCodec}
                        onChange={(e) => {
                          const nextCodec = e.target.value as ExportVideoCodec;
                          setPresetId('custom');
                          setSettings((s) => {
                            const qp = s.qualityPreset ?? 'medium';
                            const nextBitrate =
                              qp === 'custom'
                                ? s.bitrateMbps
                                : getRecommendedBitrateMbps(qp, dims.height, s.fps, nextCodec);
                            return { ...s, videoCodec: nextCodec, bitrateMbps: nextBitrate };
                          });
                        }}
                        className="w-full bg-[#1c1a2c] border border-[#302c49] focus:border-[#8b5cf6] rounded-md px-2.5 py-1.5 text-white outline-none cursor-pointer disabled:opacity-50"
                      >
                        <option value="h264">H.264 / AVC (Default)</option>
                        <option value="h265" disabled={isDesktop ? !hevcSupported : true}>
                          H.265 / HEVC {isDesktop ? (hevcSupported ? '(Available)' : '(Unavailable)') : '(Desktop Only)'}
                        </option>
                      </select>
                    </label>
                  </div>

                  {/* Encoder Mode (strictly honest about real HW availability) */}
                  {settings.format === 'mp4' && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] text-[#b5aed6]">Encoder</span>
                        <span className="text-[10px] font-mono text-[#8d86b0]">
                          {nativeFfmpegReady
                            ? hwAvailableForCodec
                              ? `Detected: ${activeHwList.join(', ')}`
                              : `Software: ${videoCodec === 'h265' ? 'libx265' : 'libx264'}`
                            : isDesktop
                            ? 'Probing encoders...'
                            : 'Browser fallback'}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#100f1a] border border-[#2a2640]">
                        {(
                          [
                            { id: 'auto', label: 'Auto (Safe)' },
                            { id: 'hardware', label: hwAvailableForCodec ? 'Hardware' : 'Hardware (N/A)' },
                            { id: 'software', label: 'Software' },
                          ] as const
                        ).map((opt) => {
                          const disabledOpt =
                            status === 'exporting' ||
                            (opt.id === 'hardware' && !hwAvailableForCodec);
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              disabled={disabledOpt}
                              onClick={() =>
                                setSettings((s) => ({ ...s, encoderPreference: opt.id }))
                              }
                              className={`py-1 px-2 rounded text-[11px] font-medium transition-colors disabled:opacity-40 disabled:pointer-events-none ${
                                encoderPref === opt.id
                                  ? 'bg-[#5b21b6] text-white'
                                  : 'text-[#9e96c2] hover:text-white'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {codecError && (
                    <div className="p-2.5 rounded-lg bg-[#2e1620] border border-[#61273b] text-[#fecdd3] text-[11px] flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-start gap-2 min-w-0 flex-1">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#f43f5e]" />
                        <span>{codecError}</span>
                      </div>
                      {isDesktop && !nativeCaps?.ffmpegAvailable && (
                        <button
                          type="button"
                          onClick={() => void handleLocateFfmpeg()}
                          disabled={locatingFfmpeg}
                          className="px-2.5 py-1 rounded bg-[#7c3aed] hover:bg-[#8b5cf6] text-white text-[10px] font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
                        >
                          {locatingFfmpeg ? 'Validating...' : 'Locate FFmpeg...'}
                        </button>
                      )}
                    </div>
                  )}

                  {/* Resolution & Frame Rate */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <label className="space-y-1">
                      <span className="text-[11px] text-[#b5aed6] block">Resolution</span>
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
                            const resNum = Number(raw) as Exclude<ExportResolution, 'custom'>;
                            const targetDims = getDimensionsForAspect(project.settings.aspectRatio, resNum);
                            setSettings((s) => {
                              const qp = s.qualityPreset ?? 'medium';
                              const nextBitrate =
                                qp === 'custom'
                                  ? s.bitrateMbps
                                  : getRecommendedBitrateMbps(qp, targetDims.height, s.fps, s.videoCodec ?? 'h264');
                              return { ...s, resolution: resNum, bitrateMbps: nextBitrate };
                            });
                          }
                        }}
                        className="w-full bg-[#1c1a2c] border border-[#302c49] focus:border-[#8b5cf6] rounded-md px-2.5 py-1.5 text-white outline-none cursor-pointer"
                      >
                        {STANDARD_RESOLUTIONS.map((opt) => (
                          <option key={opt.value} value={String(opt.value)}>
                            {opt.label}
                          </option>
                        ))}
                        <option value="custom">Custom Resolution</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] text-[#b5aed6] block">Frame Rate</span>
                      <select
                        disabled={status === 'exporting'}
                        value={settings.fps}
                        onChange={(e) => {
                          setPresetId('custom');
                          setSettings((s) => ({ ...s, fps: Number(e.target.value) as 24 | 25 | 30 }));
                        }}
                        className="w-full bg-[#1c1a2c] border border-[#302c49] focus:border-[#8b5cf6] rounded-md px-2.5 py-1.5 text-white outline-none cursor-pointer"
                      >
                        <option value={24}>24 FPS (Film)</option>
                        <option value={25}>25 FPS (PAL)</option>
                        <option value={30}>30 FPS (Standard)</option>
                      </select>
                    </label>
                  </div>

                  {/* Custom Resolution Panel */}
                  {isCustomRes && (
                    <div className="rounded-lg bg-[#100f1a] border border-[#2d2945] p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-[#ddd6fe]">Custom Dimensions</span>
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

                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {QUICK_CUSTOM_SIZES.map((sz) => (
                          <button
                            key={sz.label}
                            type="button"
                            disabled={status === 'exporting'}
                            onClick={() => applyCustomSize(sz.w, sz.h)}
                            className="px-1.5 py-0.5 rounded bg-[#1a1829] hover:bg-[#2a2544] border border-[#2d2945] font-mono text-[10px] text-[#cfc9e8]"
                          >
                            {sz.label}
                          </button>
                        ))}
                      </div>

                      {/* Saved Custom Presets */}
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

                  {/* Dimension & Upscaling Warnings */}
                  {!validation.valid && validation.error && (
                    <div className="p-2.5 rounded-lg bg-[#2e1620] border border-[#61273b] text-[#fecdd3] text-[11px] flex items-start gap-2">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#f43f5e]" />
                      <span>{validation.error}</span>
                    </div>
                  )}
                  {validation.valid && (validation.warning || upscalingWarning) && (
                    <div className="p-2.5 rounded-lg bg-[#2a2011] border border-[#61471c] text-[#fcd34d] text-[11px] flex items-start gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#fbbf24]" />
                      <span>{validation.warning || upscalingWarning}</span>
                    </div>
                  )}

                  {/* Quality Preset & Bitrate */}
                  <div className="rounded-lg bg-[#100f1a] border border-[#2a2640] p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] text-[#b5aed6] font-medium">Quality Preset</label>
                      <select
                        disabled={status === 'exporting'}
                        value={settings.qualityPreset ?? 'medium'}
                        onChange={(e) => {
                          const qp = e.target.value as ExportQualityPreset;
                          setPresetId('custom');
                          setSettings((s) => ({
                            ...s,
                            qualityPreset: qp,
                            bitrateMbps:
                              qp === 'custom'
                                ? s.bitrateMbps
                                : getRecommendedBitrateMbps(qp, dims.height, s.fps, s.videoCodec ?? 'h264'),
                          }));
                        }}
                        className="w-44 bg-[#1c1a2c] border border-[#302c49] focus:border-[#8b5cf6] rounded px-2 py-1 text-[11px] text-white outline-none cursor-pointer"
                      >
                        {QUALITY_PRESETS.map((q) => (
                          <option key={q.id} value={q.id}>
                            {q.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <p className="text-[10px] text-[#8d86b0] leading-relaxed">
                      {activeQualitySpec.shortDesc}. Higher bitrate keeps sharper detail and motion at the cost of a larger file; lower bitrate shrinks file size but may soften dark or fast scenes.
                    </p>
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#9e96c2]">Video Bitrate</span>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            disabled={status === 'exporting'}
                            min={0.25}
                            max={60}
                            step={0.25}
                            value={settings.bitrateMbps}
                            onChange={(e) => {
                              const v = parseFloat(e.target.value);
                              if (!Number.isFinite(v)) return;
                              setPresetId('custom');
                              setSettings((s) => ({
                                ...s,
                                qualityPreset: 'custom',
                                bitrateMbps: Math.max(0.25, Math.min(60, v)),
                              }));
                            }}
                            aria-label="Video bitrate in Mbps"
                            className="w-16 bg-[#1c1a2c] border border-[#302c49] focus:border-[#8b5cf6] rounded px-1.5 py-0.5 font-mono tabular-nums text-[11px] text-right text-white outline-none"
                          />
                          <span className="text-[10px] font-mono text-[#8d86b0]">Mbps</span>
                        </div>
                      </div>
                      <input
                        disabled={status === 'exporting'}
                        type="range"
                        min={0.5}
                        max={25}
                        step={0.25}
                        value={Math.min(25, settings.bitrateMbps)}
                        onChange={(e) => {
                          setPresetId('custom');
                          setSettings((s) => ({
                            ...s,
                            qualityPreset: 'custom',
                            bitrateMbps: parseFloat(e.target.value),
                          }));
                        }}
                        className="w-full studio-slider"
                      />
                    </div>
                  </div>

                  {/* Audio Settings */}
                  <div className="grid grid-cols-3 gap-2">
                    <div className="space-y-1">
                      <span className="text-[10px] text-[#8d86b0] block">Audio Codec</span>
                      <div className="bg-[#181627] border border-[#2a2640] rounded px-2 py-1.5 text-[11px] font-mono text-[#d4cff0]">
                        {settings.format === 'mp4' ? 'AAC · Stereo' : 'Opus · Stereo'}
                      </div>
                    </div>
                    <label className="space-y-1">
                      <span className="text-[10px] text-[#8d86b0] block">Sample Rate</span>
                      <select
                        disabled={status === 'exporting' || settings.format === 'webm'}
                        value={settings.audioSampleRate ?? 48000}
                        onChange={(e) =>
                          setSettings((s) => ({
                            ...s,
                            audioSampleRate: Number(e.target.value) as ExportAudioSampleRate,
                          }))
                        }
                        className="w-full bg-[#1c1a2c] border border-[#302c49] focus:border-[#8b5cf6] rounded px-2 py-1.5 text-[11px] font-mono text-white outline-none cursor-pointer disabled:opacity-50"
                      >
                        {AUDIO_SAMPLE_RATE_OPTIONS.map((sr) => (
                          <option key={sr} value={sr}>
                            {sr === 44100 ? '44.1 kHz' : '48 kHz'}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] text-[#8d86b0] block">Audio Bitrate</span>
                      <select
                        disabled={status === 'exporting'}
                        value={settings.audioBitrateKbps ?? 128}
                        onChange={(e) =>
                          setSettings((s) => ({
                            ...s,
                            audioBitrateKbps: Number(e.target.value) as ExportAudioBitrateKbps,
                          }))
                        }
                        className="w-full bg-[#1c1a2c] border border-[#302c49] focus:border-[#8b5cf6] rounded px-2 py-1.5 text-[11px] font-mono text-white outline-none cursor-pointer"
                      >
                        {AUDIO_BITRATE_OPTIONS.map((kbps) => (
                          <option key={kbps} value={kbps}>
                            {kbps} kbps
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {/* Low-End Export Mode & Source Mode */}
                  <div className="space-y-2 pt-0.5">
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
                        onClick={() => setSettings((s) => ({ ...s, exportMode: 'proxy' }))}
                        className={`py-1.5 px-2 rounded-md text-[11px] font-medium transition-colors disabled:opacity-35 disabled:pointer-events-none ${
                          settings.exportMode === 'proxy'
                            ? 'bg-[#d97706] text-white'
                            : 'text-[#9e96c2] hover:text-white'
                        }`}
                      >
                        Fast Proxy Draft ({readyProxyCount})
                      </button>
                    </div>

                    <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-[#171528] border border-[#2a2640] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        disabled={status === 'exporting'}
                        checked={Boolean(settings.lowEndMode)}
                        onChange={(e) => setSettings((s) => ({ ...s, lowEndMode: e.target.checked }))}
                        className="w-4 h-4 mt-0.5 accent-[#7c3aed] rounded shrink-0"
                      />
                      <span className="text-[11px] leading-relaxed text-[#d4cff0]">
                        <strong>Low-End Export Mode</strong>{' '}
                        <span className="text-[#8d86b0]">
                          — Recommended for Celeron N3150 / 4 GB RAM. Caps encoding to 2 threads, uses bounded decoder caches, preset <code>veryfast</code>, and yields between frames to keep Windows responsive.
                        </span>
                      </span>
                    </label>
                  </div>

                  {activePreset.recommendedAspect &&
                    activePreset.recommendedAspect !== project.settings.aspectRatio && (
                      <p className="text-[11px] text-[#c4b5fd] bg-[#211b3b] border border-[#3f346b] rounded-md px-3 py-2">
                        Tip: {activePreset.label} recommends {activePreset.recommendedAspect}. Project canvas is {project.settings.aspectRatio} and will remain unchanged.
                      </p>
                    )}

                  {!isDesktop && (
                    <p className="text-[11px] text-[#9790b8] leading-relaxed">
                      Running in browser preview mode. For genuine FFmpeg H.264/H.265 + AAC MP4 rendering with offline frame-accurate audio sync, export inside the CineEditor Windows desktop app.
                    </p>
                  )}
                </div>
              )}

              {/* Export Progress Panel */}
              {status === 'exporting' && (
                <div className="p-3.5 rounded-lg bg-[#171528] border border-[#3a2d66] space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-medium text-[#e9ddff] truncate">{progress.stage}</span>
                    <span className="font-mono tabular-nums text-[#c4b5fd] font-semibold shrink-0">
                      {Math.round(progress.progress * 100)}%
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[#242038] overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[#7c3aed] to-[#a855f7] transition-all duration-150"
                      style={{ width: `${Math.round(progress.progress * 100)}%` }}
                    />
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px] font-mono tabular-nums text-[#9e96c2]">
                    <div>
                      <span className="text-[#6f6891] block">Elapsed</span>
                      {progress.elapsedSeconds.toFixed(1)}s
                    </div>
                    <div>
                      <span className="text-[#6f6891] block">Remaining</span>
                      {formatDurationShort(progress.etaSeconds)}
                    </div>
                    <div>
                      <span className="text-[#6f6891] block">Frames</span>
                      {progress.framesRendered}/{progress.totalFrames}
                    </div>
                    <div>
                      <span className="text-[#6f6891] block">Output</span>
                      {dims.width}×{dims.height} · {settings.fps}p
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[10px] font-mono text-[#8d86b0] pt-0.5">
                    <span>
                      {settings.format.toUpperCase()} · {progress.encoderUsed || videoCodec.toUpperCase()}
                    </span>
                    <span>Est. ~{formatFileSize(estimatedBytes)}</span>
                  </div>
                </div>
              )}

              {/* Export Completed Panel */}
              {status === 'done' && outputInfo && (
                <div className="p-3.5 rounded-lg bg-[#102924] border border-[#1d5e50] text-[#a7f3d0] text-[12px] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 shrink-0 text-[#34d399]" />
                      <span className="font-semibold">Export completed</span>
                    </div>
                    <span className="font-mono tabular-nums text-[11px] text-[#6ee7b7]">
                      {formatFileSize(outputInfo.size)}
                    </span>
                  </div>
                  <div className="pl-6 space-y-1 text-[11px]">
                    <div className="font-medium text-white break-all">{outputInfo.filename}</div>
                    {outputInfo.savedPath && (
                      <div className="font-mono text-[10px] text-[#6ee7b7] break-all">
                        {outputInfo.savedPath}
                      </div>
                    )}
                    <div className="font-mono text-[10px] text-[#a7f3d0] pt-0.5">
                      {outputInfo.verifiedW && outputInfo.verifiedH
                        ? `Verified: ${outputInfo.verifiedW}×${outputInfo.verifiedH} px`
                        : `Requested: ${outputInfo.requestedW}×${outputInfo.requestedH} px`}
                      {outputInfo.duration != null ? ` · ${outputInfo.duration.toFixed(2)}s` : ''}
                      {outputInfo.videoCodec ? ` · ${outputInfo.videoCodec.toUpperCase()}` : ''}
                      {outputInfo.audioCodec ? ` / ${outputInfo.audioCodec.toUpperCase()}` : ''}
                      {outputInfo.encoderUsed ? ` (${outputInfo.encoderUsed})` : ''}
                    </div>
                    {outputInfo.warnings && outputInfo.warnings.length > 0 && (
                      <div className="pt-1 space-y-0.5 text-[10px] text-[#fcd34d]">
                        {outputInfo.warnings.map((w, idx) => (
                          <div key={idx}>• {w}</div>
                        ))}
                      </div>
                    )}
                  </div>
                  {isDesktop && outputInfo.savedPath && (
                    <div className="pl-6 pt-1">
                      <button
                        type="button"
                        onClick={handleOpenFolder}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#164239] hover:bg-[#1c574b] border border-[#2a7d6c] text-[11px] font-medium text-white"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>Open Folder</span>
                      </button>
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

            {/* Right Live Video Preview Card */}
            <div className="lg:w-[252px] shrink-0 flex flex-col justify-start items-center gap-2.5 lg:pt-6">
              <div
                className="relative w-full max-h-[250px] rounded-lg overflow-hidden bg-black border border-[#2d2945] shadow-xl flex items-center justify-center"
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
              <div className="w-full rounded-lg bg-[#100f1a] border border-[#252238] p-2.5 space-y-1 text-[10px] font-mono tabular-nums text-[#9e96c2]">
                <div className="flex justify-between">
                  <span className="text-[#6f6891]">Format</span>
                  <span className="text-[#e9ddff]">
                    {settings.format.toUpperCase()} · {settings.format === 'mp4' ? videoCodec.toUpperCase() : 'VP8/VP9'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#6f6891]">Dimensions</span>
                  <span className="text-[#e9ddff]">{dims.width} × {dims.height}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#6f6891]">Frame Rate</span>
                  <span className="text-[#e9ddff]">{settings.fps} FPS</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#6f6891]">Audio</span>
                  <span className="text-[#e9ddff]">
                    {settings.format === 'mp4' ? 'AAC' : 'Opus'} {((settings.audioSampleRate ?? 48000) / 1000).toFixed(1)}kHz · {settings.audioBitrateKbps ?? 128}k
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#6f6891]">Preview</span>
                  <span>{formatTimecode(previewTime)}</span>
                </div>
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
              <span className="text-[#8d86b0] mr-1.5">Est. Size:</span>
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
                  type="button"
                  disabled={totalDuration <= 0.05 || exportingAudio}
                  onClick={() => void handleExportAudioOnly()}
                  className="px-3 py-2 rounded-lg bg-[#1d1b2d] hover:bg-[#2a2640] border border-[#343050] disabled:opacity-40 text-[#d4cff0] text-[12px] font-medium whitespace-nowrap"
                  title="Export mixed timeline audio as lossless stereo WAV"
                >
                  {exportingAudio ? 'Mixing WAV...' : 'Audio Only (WAV)'}
                </button>
                <button
                  onClick={onClose}
                  className="px-4 py-2 rounded-lg bg-[#1d1b2d] hover:bg-[#2a2640] text-[#d4cff0] text-[12px] font-medium"
                >
                  Close
                </button>
                <button
                  disabled={!canStart}
                  onClick={() => runExportNow(false)}
                  className="flex items-center gap-2 px-5 py-2 rounded-lg bg-[#7c3aed] hover:bg-[#8b5cf6] disabled:opacity-40 text-white text-[12px] font-semibold shadow-lg transition-colors"
                >
                  <Rocket className="w-3.5 h-3.5" />
                  <span>{status === 'done' ? 'Export Again' : settings.format === 'mp4' ? 'Export MP4' : 'Export WebM'}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Overwrite Confirmation Modal */}
        {confirmOverwrite && destValidation && (
          <div className="absolute inset-0 z-30 bg-black/75 flex items-center justify-center p-4">
            <div className="w-full max-w-[400px] rounded-xl bg-[#181627] border border-[#3d3560] p-5 shadow-2xl space-y-3">
              <div className="flex items-center gap-2 text-[#fbbf24]">
                <AlertTriangle className="w-5 h-5 shrink-0" />
                <h4 className="text-[14px] font-semibold text-white">Replace Existing File?</h4>
              </div>
              <p className="text-[12px] text-[#cfc9e8] leading-relaxed">
                <strong>{destValidation.normalizedFilename}</strong> already exists in this folder. Exporting will safely replace it only after the new file finishes rendering.
              </p>
              <div className="font-mono text-[10px] text-[#8d86b0] break-all">
                {destValidation.fullPath}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmOverwrite(false)}
                  className="px-3.5 py-1.5 rounded-lg bg-[#231f3a] hover:bg-[#312b4f] text-[12px] text-[#d4cff0]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => runExportNow(true)}
                  className="px-3.5 py-1.5 rounded-lg bg-[#d97706] hover:bg-[#f59e0b] text-[12px] font-semibold text-white"
                >
                  Overwrite &amp; Export
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
