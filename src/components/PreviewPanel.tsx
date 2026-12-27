import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  ChevronLeft,
  ChevronRight,
  Volume2,
  VolumeX,
  Maximize2,
  Upload,
  Crop,
  Grid3X3,
  MousePointer2,
  Hand,
  Type,
  Move,
  RotateCcw,
  Camera,
  Activity,
} from 'lucide-react';
import {
  AspectRatio,
  CropAspectPreset,
  GuideSettings,
  PreviewResolution,
  PreviewToolMode,
  ProjectData,
  TimelineClip,
  defaultGuides,
} from '../types/editor';
import { clamp, formatTimecode, getDimensionsForAspect } from '../utils/format';
import {
  computeFittedMediaBox,
  evaluatePassthroughPlan,
  MediaElementCache,
  renderFrame,
  renderOverlayFrame,
} from '../engine/renderer';
import { performanceManager } from '../engine/performanceManager';
import { backgroundRenderCache } from '../engine/renderCache';
import { CropOverlay, CropRect } from './CropOverlay';
import { TextGuidesOverlay } from './TextGuidesOverlay';
import {
  DirectTransformUpdate,
  PreviewSelectionOverlay,
} from './PreviewSelectionOverlay';

interface PreviewPanelProps {
  project: ProjectData;
  currentTime: number;
  playTimeRef: React.MutableRefObject<number>;
  effectivePreviewRes: PreviewResolution;
  previewQuality?: 'performance' | 'balanced' | 'quality';
  isScrubbing?: boolean;
  chromaMaxDim: number;
  totalDuration: number;
  isPlaying: boolean;
  masterVolume: number;
  masterMuted: boolean;
  selectedClip: TimelineClip | null;
  selectedClipIds: string[];
  previewTool: PreviewToolMode;
  onChangePreviewTool: (tool: PreviewToolMode) => void;
  onSelectClipsFromPreview: (clipIds: string[], primaryClipId?: string | null) => void;
  onDirectTransformUpdate: (updates: DirectTransformUpdate[]) => void;
  onUpdateTextContent: (clipId: string, text: string) => void;
  onBeginHistoryBatch: () => void;
  cropMode: boolean;
  onToggleCropMode: () => void;
  onApplyCrop: () => void;
  onCancelCrop: () => void;
  onResetCrop: () => void;
  onChangeCropRect: (rect: CropRect) => void;
  onChangeCropAspect: (preset: CropAspectPreset) => void;
  onFlipHorizontal: () => void;
  onFlipVertical: () => void;
  onRotate90: () => void;
  onStampCropKeyframe: () => void;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onStepFrame: (direction: -1 | 1) => void;
  onChangePreviewRes: (res: PreviewResolution) => void;
  onChangeAspectRatio: (ratio: AspectRatio) => void;
  onChangeMasterVolume: (vol: number) => void;
  onToggleMasterMute: () => void;
  onTriggerImport: () => void;
  onUpdateGuides?: (patch: Partial<GuideSettings>) => void;
  onOpenFrameExtractor?: () => void;
  mediaCache: MediaElementCache;
}

const CROP_PRESETS: { value: CropAspectPreset; label: string }[] = [
  { value: 'original', label: 'Original' },
  { value: '16:9', label: '16:9' },
  { value: '9:16', label: '9:16' },
  { value: '1:1', label: '1:1' },
  { value: '4:3', label: '4:3' },
  { value: '3:4', label: '3:4' },
  { value: 'free', label: 'Freeform' },
];

const PreviewPanelInner: React.FC<PreviewPanelProps> = ({
  project,
  currentTime,
  playTimeRef,
  effectivePreviewRes,
  previewQuality = 'balanced',
  isScrubbing = false,
  chromaMaxDim,
  totalDuration,
  isPlaying,
  masterVolume,
  masterMuted,
  selectedClip,
  selectedClipIds,
  previewTool,
  onChangePreviewTool,
  onSelectClipsFromPreview,
  onDirectTransformUpdate,
  onUpdateTextContent,
  onBeginHistoryBatch,
  cropMode,
  onToggleCropMode,
  onApplyCrop,
  onCancelCrop,
  onResetCrop,
  onChangeCropRect,
  onChangeCropAspect,
  onFlipHorizontal,
  onFlipVertical,
  onRotate90,
  onStampCropKeyframe,
  onTogglePlay,
  onSeek,
  onStepFrame,
  onChangePreviewRes,
  onChangeAspectRatio,
  onChangeMasterVolume,
  onToggleMasterMute,
  onTriggerImport,
  onUpdateGuides,
  onOpenFrameExtractor,
  mediaCache,
}) => {
  const [guidesMenuOpen, setGuidesMenuOpen] = useState(false);
  const [diagOpen, setDiagOpen] = useState(false);
  const [diagSnap, setDiagSnap] = useState(() => performanceManager.getSnapshot());
  const [localScrubbing, setLocalScrubbing] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const panDragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const guides = useMemo<GuideSettings>(
    () => ({ ...defaultGuides(), ...(project.settings.guides || {}) }),
    [project.settings.guides]
  );
  const anyGuideActive = guides.showSafeArea || guides.showCenterGuides || guides.showGrid;
  const containerRef = useRef<HTMLDivElement>(null);
  const viewportFrameRef = useRef<HTMLDivElement>(null);
  const passthroughHostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const mountedVideoRef = useRef<{
    clipId: string;
    el: HTMLVideoElement;
    transform: string;
    origin: string;
    opacity: string;
    filter: string;
    borderRadius: string;
  } | null>(null);
  const overlayCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const lastOverlaySigRef = useRef<string>('');
  const renderModeRef = useRef<'native' | 'canvas'>('canvas');
  const [diagMode, setDiagMode] = useState<'native' | 'canvas'>('canvas');
  const scrubbingActive = isScrubbing || localScrubbing;
  const tier = performanceManager.getBudget().tier;
  const qualityCap: PreviewResolution =
    previewQuality === 'performance' ? 360 : previewQuality === 'balanced' ? 480 : 720;
  const scrubCap: PreviewResolution = tier === 'balanced' ? 360 : 240;
  const baseRenderRes = Math.min(effectivePreviewRes, qualityCap) as PreviewResolution;
  const activeRenderRes = (
    scrubbingActive && !cropMode ? Math.min(baseRenderRes, scrubCap) : baseRenderRes
  ) as PreviewResolution;
  const dims = getDimensionsForAspect(
    project.settings.aspectRatio,
    activeRenderRes
  );

  const canCropSelected = Boolean(
    selectedClip && (selectedClip.kind === 'video' || selectedClip.kind === 'image' || selectedClip.kind === 'color')
  );

  const cropTargetAsset = useMemo(() => {
    if (!cropMode || !selectedClip || !selectedClip.mediaId) return null;
    return project.media.find((m) => m.id === selectedClip.mediaId) || null;
  }, [cropMode, selectedClip, project.media]);

  const cropNaturalDims = useMemo(() => {
    if (cropTargetAsset && cropTargetAsset.width > 0 && cropTargetAsset.height > 0) {
      return { width: cropTargetAsset.width, height: cropTargetAsset.height };
    }
    return { width: dims.width, height: dims.height };
  }, [cropTargetAsset, dims.width, dims.height]);

  const fittedMediaBox = useMemo(
    () =>
      computeFittedMediaBox(
        cropNaturalDims.width,
        cropNaturalDims.height,
        dims.width,
        dims.height
      ),
    [cropNaturalDims.width, cropNaturalDims.height, dims.width, dims.height]
  );

  // Precompute reusable maps so 60 FPS canvas draw allocates zero Maps/track arrays
  const mediaMap = useMemo(() => {
    const map = new Map<string, (typeof project.media)[number]>();
    for (let i = 0; i < project.media.length; i++) {
      map.set(project.media[i].id, project.media[i]);
    }
    return map;
  }, [project.media]);

  const renderTracks = useMemo(
    () => project.tracks.filter((t) => t.kind !== 'audio' && t.visible).reverse(),
    [project.tracks]
  );

  // Refs so DOM listeners & rAF playback loop read latest values without re-subscribing
  const projectRef = useRef(project);
  projectRef.current = project;
  const mediaMapRef = useRef(mediaMap);
  mediaMapRef.current = mediaMap;
  const renderTracksRef = useRef(renderTracks);
  renderTracksRef.current = renderTracks;
  const dimsRef = useRef(dims);
  dimsRef.current = dims;
  const cropIdRef = useRef<string | null>(cropMode && selectedClip ? selectedClip.id : null);
  cropIdRef.current = cropMode && selectedClip ? selectedClip.id : null;
  const chromaMaxDimRef = useRef(chromaMaxDim);
  chromaMaxDimRef.current = chromaMaxDim;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const scrubbingActiveRef = useRef(scrubbingActive);
  scrubbingActiveRef.current = scrubbingActive;

  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const lastDrawnTimeRef = useRef<number>(-1);
  const avgRenderMsRef = useRef<number>(8);

  const detachPassthroughVideo = () => {
    const mounted = mountedVideoRef.current;
    if (mounted) {
      try {
        if (mounted.el.parentElement === passthroughHostRef.current) {
          passthroughHostRef.current?.removeChild(mounted.el);
        }
        mounted.el.style.transform = '';
        mounted.el.style.transformOrigin = '';
        mounted.el.style.opacity = '';
        mounted.el.style.filter = '';
        mounted.el.style.borderRadius = '';
        mounted.el.style.position = '';
        mounted.el.style.inset = '';
        mounted.el.style.width = '';
        mounted.el.style.height = '';
        mounted.el.style.objectFit = '';
        mounted.el.style.pointerEvents = '';
        mounted.el.style.willChange = '';
      } catch {
        // ignore detached node errors
      }
      mountedVideoRef.current = null;
    }
    const overlayCanvas = overlayCanvasRef.current;
    if (overlayCanvas && overlayCanvas.style.visibility !== 'hidden') {
      overlayCanvas.style.visibility = 'hidden';
    }
    const mainCanvas = canvasRef.current;
    if (mainCanvas && mainCanvas.style.visibility !== 'visible') {
      mainCanvas.style.visibility = 'visible';
    }
    lastOverlaySigRef.current = '';
    renderModeRef.current = 'canvas';
  };

  useEffect(() => {
    return () => detachPassthroughVideo();
  }, []);

  const drawFrameAt = (time: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return 0;
    const d = dimsRef.current;
    const t0 = performance.now();

    // CapRocket-style Native <video> Passthrough during active playback:
    // lets Chromium/WebView2 display the hardware-decoded video plane directly
    // without copying every frame through Canvas 2D, and only redraws the
    // transparent text overlay canvas when text changes or animates.
    if (isPlayingRef.current && !scrubbingActiveRef.current) {
      const plan = evaluatePassthroughPlan(
        projectRef.current,
        time,
        mediaMapRef.current,
        renderTracksRef.current,
        cropIdRef.current,
        mediaCache.images
      );
      if (plan.eligible && plan.clip && passthroughHostRef.current) {
        const video = mediaCache.videos.get(plan.clip.id);
        if (video && video.readyState >= 2) {
          const prev = mountedVideoRef.current;
          if (!prev || prev.clipId !== plan.clip.id || prev.el !== video) {
            if (prev && prev.el !== video && prev.el.parentElement === passthroughHostRef.current) {
              passthroughHostRef.current.removeChild(prev.el);
            }
            video.controls = false;
            video.playsInline = true;
            video.disablePictureInPicture = true;
            video.style.position = 'absolute';
            video.style.inset = '0';
            video.style.width = '100%';
            video.style.height = '100%';
            video.style.objectFit = 'contain';
            video.style.pointerEvents = 'none';
            video.style.willChange = 'transform';
            if (video.parentElement !== passthroughHostRef.current) {
              passthroughHostRef.current.appendChild(video);
            }
            if (video.paused && !video.seeking && video.readyState >= 1) {
              video.play().catch(() => undefined);
            }
            mountedVideoRef.current = {
              clipId: plan.clip.id,
              el: video,
              transform: '',
              origin: '',
              opacity: '',
              filter: '',
              borderRadius: '',
            };
          }

          const state = mountedVideoRef.current!;
          const opStr = String(plan.cssOpacity);
          if (state.transform !== plan.cssTransform) {
            video.style.transform = plan.cssTransform;
            state.transform = plan.cssTransform;
          }
          if (state.origin !== plan.cssTransformOrigin) {
            video.style.transformOrigin = plan.cssTransformOrigin;
            state.origin = plan.cssTransformOrigin;
          }
          if (state.opacity !== opStr) {
            video.style.opacity = opStr;
            state.opacity = opStr;
          }
          if (state.filter !== plan.cssFilter) {
            video.style.filter = plan.cssFilter;
            state.filter = plan.cssFilter;
          }
          if (state.borderRadius !== plan.cssBorderRadius) {
            video.style.borderRadius = plan.cssBorderRadius;
            state.borderRadius = plan.cssBorderRadius;
          }

          if (canvas.style.visibility !== 'hidden') {
            canvas.style.visibility = 'hidden';
          }

          const overlayCanvas = overlayCanvasRef.current;
          if (plan.overlayClips.length > 0 && overlayCanvas) {
            let resized = false;
            if (overlayCanvas.width !== d.width || overlayCanvas.height !== d.height) {
              overlayCanvas.width = d.width;
              overlayCanvas.height = d.height;
              overlayCtxRef.current = null;
              resized = true;
            }
            if (overlayCanvas.style.visibility !== 'visible') {
              overlayCanvas.style.visibility = 'visible';
            }
            if (resized || plan.hasAnimatedOverlay || lastOverlaySigRef.current !== plan.overlaySig) {
              let oCtx = overlayCtxRef.current;
              if (!oCtx) {
                oCtx = overlayCanvas.getContext('2d', { alpha: true });
                overlayCtxRef.current = oCtx;
              }
              if (oCtx) {
                const budget = performanceManager.getBudget();
                renderOverlayFrame(oCtx, plan.overlayClips, time, d.width, d.height, {
                  lowPerfPlayback:
                    budget.tier === 'ultra_low' || budget.tier === 'low' || avgRenderMsRef.current > 18,
                  mediaCache,
                  mediaMap: mediaMapRef.current,
                });
                lastOverlaySigRef.current = plan.overlaySig;
              }
            }
          } else if (overlayCanvas && overlayCanvas.style.visibility !== 'hidden') {
            overlayCanvas.style.visibility = 'hidden';
            lastOverlaySigRef.current = '';
          }

          renderModeRef.current = 'native';
          lastDrawnTimeRef.current = time;
          const dt = performance.now() - t0;
          avgRenderMsRef.current = avgRenderMsRef.current * 0.8 + dt * 0.2;
          return dt;
        }
      }
    }

    // Fallback to full Canvas 2D compositor (paused, scrubbing, transitions, chroma key, blend modes, multi-video)
    if (mountedVideoRef.current || renderModeRef.current === 'native') {
      detachPassthroughVideo();
    }

    if (canvas.width !== d.width || canvas.height !== d.height) {
      canvas.width = d.width;
      canvas.height = d.height;
      ctxRef.current = null;
    }
    let ctx = ctxRef.current;
    if (!ctx) {
      ctx = canvas.getContext('2d', { alpha: false });
      ctxRef.current = ctx;
    }
    if (!ctx) return 0;

    // Only reuse cached composite frames when PAUSED/IDLE (never freeze live playing video behind text overlays!)
    if (!isPlayingRef.current && !cropIdRef.current && !scrubbingActiveRef.current) {
      const cached = backgroundRenderCache.lookup(projectRef.current, time, d.width, d.height, false);
      if (cached) {
        ctx.drawImage(cached, 0, 0, d.width, d.height);
        lastDrawnTimeRef.current = time;
        return performance.now() - t0;
      }
    }
    const budget = performanceManager.getBudget();
    let activeVisuals = 0;
    const clips = projectRef.current.clips;
    for (let i = 0; i < clips.length; i++) {
      const c = clips[i];
      if (c.kind !== 'audio' && time >= c.startTime && time <= c.startTime + c.duration) {
        activeVisuals++;
        if (activeVisuals >= 3) break;
      }
    }
    const lowPerfPlayback =
      isPlayingRef.current &&
      (budget.tier === 'ultra_low' ||
        budget.tier === 'low' ||
        activeVisuals >= 3 ||
        avgRenderMsRef.current > 18);
    renderFrame(ctx, projectRef.current, time, d.width, d.height, mediaCache, {
      cropModeClipId: cropIdRef.current,
      chromaMaxDim: chromaMaxDimRef.current,
      lowPerfPlayback,
      mediaMap: mediaMapRef.current,
      renderTracks: renderTracksRef.current,
    });
    lastDrawnTimeRef.current = time;
    const dt = performance.now() - t0;
    if (isPlayingRef.current) {
      avgRenderMsRef.current = avgRenderMsRef.current * 0.8 + dt * 0.2;
    }
    return dt;
  };

  // Immediate render when paused, scrubbing, or editing properties
  useEffect(() => {
    if (isPlaying) return;
    detachPassthroughVideo();
    drawFrameAt(currentTime);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, currentTime, dims.width, dims.height, mediaCache, cropMode, selectedClip, chromaMaxDim, isPlaying]);

  // Direct rAF canvas loop during playback — decoupled from React re-renders with real dropped-frame tracking
  useEffect(() => {
    if (!isPlaying) return;
    performanceManager.resetPlaybackStats();
    let rafId = 0;
    let lastDrawTs = 0;
    lastDrawnTimeRef.current = -1;
    const targetFps = Math.max(15, projectRef.current.settings.fps || 30);
    const minIntervalMs = 1000 / targetFps;

    const tick = (now: number) => {
      const elapsed = now - lastDrawTs;
      const playT = playTimeRef.current;
      // Only redraw when the target frame interval elapsed and playhead actually advanced
      if (elapsed >= minIntervalMs - 2) {
        if (lastDrawTs > 0 && elapsed > minIntervalMs * 1.9) {
          performanceManager.recordFrameRender(0, true, targetFps);
        }
        if (Math.abs(playT - lastDrawnTimeRef.current) > 0.001 || lastDrawTs === 0) {
          const renderMs = drawFrameAt(playT);
          performanceManager.recordFrameRender(renderMs, false, targetFps);
        }
        lastDrawTs = now;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, mediaCache, playTimeRef]);

  // Subscribe to real performance metrics only when diagnostics HUD is toggled open
  useEffect(() => {
    if (!diagOpen) return;
    setDiagSnap(performanceManager.getSnapshot());
    setDiagMode(renderModeRef.current);
    const unsub = performanceManager.subscribe((s) => setDiagSnap(s));
    const timer = window.setInterval(() => {
      setDiagSnap(performanceManager.getSnapshot());
      setDiagMode(renderModeRef.current);
    }, 600);
    return () => {
      unsub();
      window.clearInterval(timer);
    };
  }, [diagOpen]);

  const activeLayerCounts = useMemo(() => {
    if (!diagOpen) return { video: 0, text: 0 };
    let video = 0;
    let text = 0;
    for (let i = 0; i < project.clips.length; i++) {
      const c = project.clips[i];
      if (currentTime >= c.startTime && currentTime <= c.startTime + c.duration) {
        if (c.kind === 'video' || c.kind === 'image') video++;
        else if (c.kind === 'text') text++;
      }
    }
    return { video, text };
  }, [diagOpen, project.clips, currentTime]);

  // Stable DOM event listener signature (only re-attaches when active clip IDs change, NOT 60x/sec!)
  const activeClipSignature = useMemo(() => {
    const ids: string[] = [];
    for (let i = 0; i < project.clips.length; i++) {
      const c = project.clips[i];
      if (
        (c.kind === 'video' || c.kind === 'image') &&
        currentTime >= c.startTime &&
        currentTime <= c.startTime + c.duration
      ) {
        ids.push(c.id);
      }
    }
    return ids.join(',');
  }, [project.clips, currentTime]);

  useEffect(() => {
    if (isPlaying) return;
    const listeners: Array<() => void> = [];
    const activeIds = new Set(activeClipSignature ? activeClipSignature.split(',') : []);
    const redraw = () => {
      drawFrameAt(playTimeRef.current);
    };

    mediaCache.videos.forEach((video, clipId) => {
      if (!activeIds.has(clipId)) return;
      video.addEventListener('seeked', redraw);
      video.addEventListener('loadeddata', redraw);
      listeners.push(() => {
        video.removeEventListener('seeked', redraw);
        video.removeEventListener('loadeddata', redraw);
      });
    });
    mediaCache.images.forEach((img) => {
      if (!img.complete) {
        img.addEventListener('load', redraw);
        listeners.push(() => img.removeEventListener('load', redraw));
      }
    });

    return () => {
      listeners.forEach((off) => off());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeClipSignature, isPlaying, mediaCache, playTimeRef]);

  const handleFullscreen = () => {
    const target = viewportFrameRef.current || canvasRef.current || containerRef.current;
    if (!target) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => undefined);
    } else {
      target.requestFullscreen?.().catch(() => undefined);
    }
  };

  const hasClips = project.clips.length > 0;
  const activeCropRect: CropRect = selectedClip
    ? {
        x: selectedClip.transform.cropX ?? 0,
        y: selectedClip.transform.cropY ?? 0,
        width: selectedClip.transform.cropWidth ?? 100,
        height: selectedClip.transform.cropHeight ?? 100,
      }
    : { x: 0, y: 0, width: 100, height: 100 };

  const progressPct = totalDuration > 0.01 ? Math.min(100, (currentTime / totalDuration) * 100) : 0;

  const handleResetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handleViewportWheel = (e: React.WheelEvent) => {
    if (previewTool !== 'hand' && !e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    setZoom((z) => clamp(Number((z * factor).toFixed(2)), 0.5, 4));
  };

  const handleViewportPointerDown = (e: React.PointerEvent) => {
    if (previewTool !== 'hand' || cropMode) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    panDragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
  };

  const handleViewportPointerMove = (e: React.PointerEvent) => {
    const p = panDragRef.current;
    if (!p) return;
    setPan({
      x: p.origX + (e.clientX - p.startX),
      y: p.origY + (e.clientY - p.startY),
    });
  };

  const handleViewportPointerUp = () => {
    panDragRef.current = null;
  };

  const isViewTransformed = zoom !== 1 || pan.x !== 0 || pan.y !== 0;

  return (
    <section
      ref={containerRef}
      className="flex-1 min-w-0 min-h-0 bg-[#0b0a12] flex flex-col justify-between"
    >
      {/* Monitor Canvas Viewport */}
      <div
        onWheel={handleViewportWheel}
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handleViewportPointerMove}
        onPointerUp={handleViewportPointerUp}
        onPointerCancel={handleViewportPointerUp}
        className={`flex-1 min-h-0 p-4 flex items-center justify-center relative overflow-hidden ${
          previewTool === 'hand' && !cropMode ? 'cursor-grab active:cursor-grabbing' : ''
        }`}
      >
        {/* Compact Preview Tool Mode Strip (floating left-center edge, unobtrusive dark-violet) */}
        {hasClips && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute left-2.5 top-1/2 -translate-y-1/2 z-30 flex flex-col gap-0.5 p-1 rounded-lg bg-[#141322]/95 border border-[#2d2945] shadow-xl"
            role="toolbar"
            aria-label="Preview editing tools"
          >
            {(
              [
                { id: 'select' as const, label: 'Select (V)', icon: MousePointer2, disabled: false },
                { id: 'transform' as const, label: 'Transform (T)', icon: Move, disabled: false },
                { id: 'text' as const, label: 'Text Edit', icon: Type, disabled: false },
                { id: 'crop' as const, label: 'Crop (C)', icon: Crop, disabled: !canCropSelected && !cropMode },
                { id: 'hand' as const, label: 'Pan / Hand (H)', icon: Hand, disabled: false },
              ] as const
            ).map(({ id, label, icon: Icon, disabled }) => {
              const active = id === 'crop' ? cropMode : !cropMode && previewTool === id;
              return (
                <button
                  key={id}
                  type="button"
                  disabled={disabled}
                  onClick={() => onChangePreviewTool(id)}
                  title={label}
                  aria-label={label}
                  className={`w-7 h-7 rounded flex items-center justify-center transition-colors disabled:opacity-30 disabled:pointer-events-none ${
                    active
                      ? 'bg-[#7c3aed] text-white shadow'
                      : 'text-[#9e96c2] hover:text-white hover:bg-[#24203b]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                </button>
              );
            })}
          </div>
        )}

        {/* Zoom Reset Pill (only visible when zoomed or panned) */}
        {isViewTransformed && (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={handleResetView}
            title="Reset preview zoom and pan"
            className="absolute top-2.5 right-2.5 z-30 flex items-center gap-1 px-2 py-1 rounded bg-[#181626]/90 border border-[#3a345c] text-[10px] font-mono text-[#e9d5ff] hover:bg-[#272340] shadow"
          >
            <RotateCcw className="w-2.5 h-2.5" />
            <span>{Math.round(zoom * 100)}%</span>
          </button>
        )}

        {/* Real-data Performance Diagnostic HUD (opt-in toggle in footer) */}
        {diagOpen && (
          <div className="absolute top-2.5 left-2.5 z-30 px-2.5 py-1.5 rounded-md bg-[#0e0c1a]/92 border border-[#343050] text-[10px] font-mono text-[#e4e0f5] space-y-0.5 pointer-events-none select-none shadow-xl">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[#9e96c2]">FPS</span>
              <span className={diagSnap.fps >= 24 || !isPlaying ? 'text-emerald-400' : 'text-amber-400'}>
                {isPlaying ? `${diagSnap.fps} fps` : 'idle'} ({diagSnap.avgFrameMs} ms)
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[#9e96c2]">Dropped</span>
              <span>{diagSnap.droppedFrames}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[#9e96c2]">Layers</span>
              <span>{activeLayerCounts.video}V / {activeLayerCounts.text}T</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[#9e96c2]">Preview</span>
              <span>{dims.width}×{dims.height}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[#9e96c2]">Mode</span>
              <span className={diagMode === 'native' ? 'text-emerald-400' : 'text-[#c4b5fd]'}>
                {diagMode === 'native' ? 'Native GPU' : 'Canvas 2D'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[#9e96c2]">Heap RAM</span>
              <span>{diagSnap.heapUsedMB !== null ? `${diagSnap.heapUsedMB} MB` : 'N/A'}</span>
            </div>
          </div>
        )}

        <div
          ref={viewportFrameRef}
          className="relative max-w-full max-h-full flex items-center justify-center rounded-md overflow-hidden ring-1 ring-[#2a2640] shadow-2xl"
          style={{
            aspectRatio: `${dims.width} / ${dims.height}`,
            backgroundColor: project.settings.backgroundColor || '#000000',
            height: project.settings.aspectRatio === '9:16' ? '100%' : undefined,
            width: project.settings.aspectRatio !== '9:16' ? '100%' : undefined,
            maxWidth: '100%',
            maxHeight: '100%',
            contain: 'layout paint style',
            transform: isViewTransformed
              ? `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`
              : undefined,
          }}
        >
          {/* GPU-composited native <video> host (CapRocket-style passthrough during playback) */}
          <div
            ref={passthroughHostRef}
            className="absolute inset-0 overflow-hidden pointer-events-none z-0"
          />
          <canvas
            ref={canvasRef}
            width={dims.width}
            height={dims.height}
            className="relative z-[5] w-full h-full object-contain block"
          />
          {/* Transparent text & image overlay canvas drawn only when active overlays change/animate */}
          <canvas
            ref={overlayCanvasRef}
            width={dims.width}
            height={dims.height}
            style={{ visibility: 'hidden' }}
            className="absolute inset-0 z-10 w-full h-full object-contain pointer-events-none will-change-transform"
          />

          {/* Live 8-Handle Interactive Crop Overlay */}
          {cropMode && selectedClip && canCropSelected && (
            <CropOverlay
              mediaBox={fittedMediaBox}
              naturalWidth={cropNaturalDims.width}
              naturalHeight={cropNaturalDims.height}
              crop={activeCropRect}
              aspectPreset={selectedClip.transform.cropAspect || 'original'}
              onChangeCrop={onChangeCropRect}
            />
          )}

          {/* Static Safe Area / Center / Grid Guides (DOM/SVG only, never exported) */}
          {!cropMode && anyGuideActive && <TextGuidesOverlay guides={guides} />}

          {/* Direct Preview-to-Timeline Selection & Manipulation Overlay (hidden during active playback for smooth 60fps & clean monitor) */}
          {!cropMode && !isPlaying && hasClips && (
            <PreviewSelectionOverlay
              project={project}
              currentTime={currentTime}
              canvasW={dims.width}
              canvasH={dims.height}
              mediaMap={mediaMap}
              guides={guides}
              previewTool={previewTool}
              selectedClipIds={selectedClipIds}
              primarySelectedClipId={selectedClip?.id ?? null}
              onSelectClips={onSelectClipsFromPreview}
              onUpdateTransforms={onDirectTransformUpdate}
              onUpdateTextContent={onUpdateTextContent}
              onBeginHistoryBatch={onBeginHistoryBatch}
            />
          )}

          {!hasClips && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center bg-[#0e0d17]/90">
              <p className="text-[14px] font-semibold text-[#f3f1fc]">
                Timeline preview is ready
              </p>
              <p className="text-[12px] text-[#8d86b0] max-w-xs leading-relaxed">
                Import a video, image, or audio file — or add a text overlay or color matte to begin editing.
              </p>
              <button
                onClick={onTriggerImport}
                className="flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#7c3aed] hover:bg-[#8b5cf6] text-[12px] font-semibold text-white transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Import Media</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Slim Violet Playback Scrubber Bar */}
      <div className="shrink-0 bg-[#11101b] px-4 pt-2 flex items-center gap-2">
        <div className="relative flex-1 h-4 flex items-center">
          <div className="w-full h-1 rounded-full bg-[#2a2640] overflow-hidden pointer-events-none">
            <div
              className="h-full bg-gradient-to-r from-[#7c3aed] to-[#a78bfa]"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <input
            type="range"
            min={0}
            max={Math.max(0.1, totalDuration)}
            step={0.02}
            value={Math.min(currentTime, Math.max(0.1, totalDuration))}
            disabled={!hasClips}
            onPointerDown={() => setLocalScrubbing(true)}
            onPointerUp={() => setLocalScrubbing(false)}
            onPointerCancel={() => setLocalScrubbing(false)}
            onBlur={() => setLocalScrubbing(false)}
            onChange={(e) => onSeek(parseFloat(e.target.value))}
            aria-label="Seek timeline preview"
            className="absolute inset-0 w-full opacity-0 cursor-pointer disabled:cursor-default"
          />
          <div
            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-white border-2 border-[#8b5cf6] shadow pointer-events-none"
            style={{ left: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* Clean Showcase Transport Bar in Live Crop Mode OR Normal Mode */}
      {cropMode && selectedClip && canCropSelected ? (
        <div className="h-[52px] shrink-0 bg-[#11101b] border-t border-[#221f34] px-5 flex items-center justify-center gap-6 select-none relative">
          <div className="flex items-center gap-2">
            <button
              onClick={() => onSeek(0)}
              title="Go to start (Home)"
              aria-label="Go to start"
              className="p-1.5 rounded text-[#cfc9e8] hover:text-white hover:bg-[#1e1b2f] transition-colors"
            >
              <SkipBack className="w-4 h-4" />
            </button>
            <button
              onClick={() => onStepFrame(-1)}
              title="Previous frame"
              aria-label="Previous frame"
              className="p-1.5 rounded text-[#cfc9e8] hover:text-white hover:bg-[#1e1b2f] transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              onClick={onTogglePlay}
              title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="w-8 h-8 rounded-full bg-[#1e1b2f] hover:bg-[#7c3aed] text-white flex items-center justify-center transition-colors"
            >
              {isPlaying ? (
                <Pause className="w-3.5 h-3.5 fill-current" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
              )}
            </button>
            <button
              onClick={() => onStepFrame(1)}
              title="Next frame"
              aria-label="Next frame"
              className="p-1.5 rounded text-[#cfc9e8] hover:text-white hover:bg-[#1e1b2f] transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              onClick={() => onSeek(totalDuration)}
              title="Go to end (End)"
              aria-label="Go to end"
              className="p-1.5 rounded text-[#cfc9e8] hover:text-white hover:bg-[#1e1b2f] transition-colors"
            >
              <SkipForward className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-1.5 font-mono tabular-nums text-[12px]">
            <span className="text-[#f3f1fc] font-medium">{formatTimecode(currentTime)}</span>
            <span className="text-[#4a4469]">/</span>
            <span className="text-[#8e87b0]">{formatTimecode(totalDuration)}</span>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={project.settings.previewResolution}
              onChange={(e) => onChangePreviewRes(Number(e.target.value) as PreviewResolution)}
              aria-label="Preview quality"
              className="bg-[#1a1829] border border-[#2d2945] rounded px-2 py-1 text-[11px] font-mono text-[#e4e0f5] outline-none cursor-pointer"
            >
              <option value={144}>144p</option>
              <option value={240}>240p</option>
              <option value={360}>360p</option>
              <option value={480}>480p</option>
              <option value={720}>720p</option>
            </select>
            <button
              onClick={handleFullscreen}
              title="Fullscreen preview"
              aria-label="Fullscreen preview"
              className="p-1.5 rounded text-[#cfc9e8] hover:text-white hover:bg-[#1e1b2f] transition-colors"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      ) : (
        <div className="h-[46px] shrink-0 bg-[#11101b] border-t border-[#221f34] px-3 flex items-center justify-between gap-2 select-none">
          {/* Left: Playback Controls */}
          <div className="flex items-center gap-1">
            <button
              onClick={() => onSeek(0)}
              title="Go to start (Home)"
              aria-label="Go to start"
              className="p-1.5 rounded text-[#9e96c2] hover:text-white hover:bg-[#1e1b2f] transition-colors"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => onStepFrame(-1)}
              title="Previous frame (Left Arrow)"
              aria-label="Previous frame"
              className="p-1.5 rounded text-[#9e96c2] hover:text-white hover:bg-[#1e1b2f] transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              onClick={onTogglePlay}
              title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="w-8 h-8 rounded-full bg-[#7c3aed] hover:bg-[#8b5cf6] text-white flex items-center justify-center transition-colors mx-0.5 shadow"
            >
              {isPlaying ? (
                <Pause className="w-3.5 h-3.5 fill-current" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
              )}
            </button>
            <button
              onClick={() => onStepFrame(1)}
              title="Next frame (Right Arrow)"
              aria-label="Next frame"
              className="p-1.5 rounded text-[#9e96c2] hover:text-white hover:bg-[#1e1b2f] transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              onClick={() => onSeek(totalDuration)}
              title="Go to end (End)"
              aria-label="Go to end"
              className="p-1.5 rounded text-[#9e96c2] hover:text-white hover:bg-[#1e1b2f] transition-colors"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Center: Timecode */}
          <div className="flex items-center gap-1.5 font-mono tabular-nums text-[12px]">
            <span className="text-[#f3f1fc] font-medium">{formatTimecode(currentTime)}</span>
            <span className="text-[#4a4469]">/</span>
            <span className="text-[#827aa3]">{formatTimecode(totalDuration)}</span>
          </div>

          {/* Right: Crop, Quality, Aspect, Volume, Fullscreen */}
          <div className="flex items-center gap-1.5">
            <button
              onClick={onToggleCropMode}
              disabled={!canCropSelected}
              title="Crop selected clip live in preview (C)"
              aria-label="Crop clip"
              className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap disabled:opacity-35 disabled:pointer-events-none ${
                cropMode
                  ? 'bg-[#7c3aed]/25 border-[#8b5cf6] text-[#ddd6fe]'
                  : 'bg-[#1a1829] border-[#2d2945] text-[#cfc9e8] hover:text-white hover:border-[#8b5cf6]/60'
              }`}
            >
              <Crop className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Crop</span>
            </button>

            {onOpenFrameExtractor && (
              <button
                onClick={onOpenFrameExtractor}
                title="Extract frame at current playhead"
                aria-label="Extract frame"
                className="flex items-center gap-1 px-1.5 py-1 rounded text-[11px] font-medium border bg-[#1a1829] border-[#2d2945] text-[#cfc9e8] hover:text-[#ddd6fe] hover:border-[#8b5cf6]/60 transition-colors"
              >
                <Camera className="w-3.5 h-3.5" />
              </button>
            )}

            {onUpdateGuides && (
              <div className="relative">
                <button
                  onClick={() => setGuidesMenuOpen((v) => !v)}
                  title="Typography & safe-area guides"
                  aria-label="Guides"
                  className={`flex items-center gap-1 px-1.5 py-1 rounded text-[11px] font-medium border transition-colors ${
                    anyGuideActive || guidesMenuOpen
                      ? 'bg-[#7c3aed]/25 border-[#8b5cf6] text-[#ddd6fe]'
                      : 'bg-[#1a1829] border-[#2d2945] text-[#cfc9e8] hover:text-white'
                  }`}
                >
                  <Grid3X3 className="w-3.5 h-3.5" />
                </button>
                {guidesMenuOpen && (
                  <div className="absolute right-0 bottom-full mb-2 w-48 rounded-lg bg-[#181626] border border-[#343050] shadow-2xl p-2 space-y-1.5 z-40 text-[11px]">
                    <div className="flex items-center justify-between px-1 pb-1 border-b border-[#292540]">
                      <span className="font-semibold text-[#f3f1fc]">Preview Guides</span>
                      <button
                        onClick={() => setGuidesMenuOpen(false)}
                        className="text-[#8e87b0] hover:text-white"
                      >
                        ×
                      </button>
                    </div>
                    {(
                      [
                        { key: 'showSafeArea', label: 'Safe Area (90/80%)' },
                        { key: 'showCenterGuides', label: 'Center Crosshair' },
                        { key: 'showGrid', label: 'Grid & Thirds' },
                        { key: 'snapToCenter', label: 'Snap to Center' },
                        { key: 'snapToGuides', label: 'Snap to Guides' },
                      ] as const
                    ).map((item) => (
                      <label
                        key={item.key}
                        className="flex items-center justify-between px-1 py-0.5 rounded hover:bg-[#232037] text-[#d4cff0] cursor-pointer"
                      >
                        <span>{item.label}</span>
                        <input
                          type="checkbox"
                          checked={guides[item.key]}
                          onChange={(e) => onUpdateGuides({ [item.key]: e.target.checked })}
                          className="accent-[#7c3aed]"
                        />
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}

            <select
              value={project.settings.previewResolution}
              onChange={(e) => onChangePreviewRes(Number(e.target.value) as PreviewResolution)}
              title="Preview quality (independent of export resolution)"
              aria-label="Preview quality"
              className="bg-[#1a1829] border border-[#2d2945] rounded px-1.5 py-1 text-[11px] font-mono text-[#cfc9e8] outline-none cursor-pointer"
            >
              <option value={144}>144p</option>
              <option value={240}>240p</option>
              <option value={360}>360p</option>
              <option value={480}>480p</option>
              <option value={720}>720p</option>
            </select>

            <select
              value={project.settings.aspectRatio}
              onChange={(e) => onChangeAspectRatio(e.target.value as AspectRatio)}
              title="Canvas aspect ratio"
              aria-label="Aspect ratio"
              className="bg-[#1a1829] border border-[#2d2945] rounded px-1.5 py-1 text-[11px] font-mono text-[#cfc9e8] outline-none cursor-pointer"
            >
              <option value="16:9">16:9</option>
              <option value="9:16">9:16</option>
              <option value="1:1">1:1</option>
              <option value="4:3">4:3</option>
            </select>

            <div className="hidden sm:flex items-center gap-1">
              <button
                onClick={onToggleMasterMute}
                title={masterMuted ? 'Unmute preview' : 'Mute preview'}
                aria-label={masterMuted ? 'Unmute' : 'Mute'}
                className="p-1 text-[#9e96c2] hover:text-white transition-colors"
              >
                {masterMuted || masterVolume === 0 ? (
                  <VolumeX className="w-3.5 h-3.5 text-[#f43f5e]" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={masterMuted ? 0 : masterVolume}
                onChange={(e) => onChangeMasterVolume(parseFloat(e.target.value))}
                aria-label="Preview volume"
                className="w-14 studio-slider"
              />
            </div>

            <button
              onClick={() => setDiagOpen((v) => !v)}
              title="Toggle live playback performance diagnostics"
              aria-label="Toggle performance diagnostics"
              className={`p-1.5 rounded border transition-colors ${
                diagOpen
                  ? 'bg-[#7c3aed]/25 border-[#8b5cf6] text-[#ddd6fe]'
                  : 'border-transparent text-[#9e96c2] hover:text-white hover:bg-[#1e1b2f]'
              }`}
            >
              <Activity className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={handleFullscreen}
              title="Fullscreen preview"
              aria-label="Fullscreen preview"
              className="p-1.5 rounded text-[#9e96c2] hover:text-white hover:bg-[#1e1b2f] transition-colors"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </section>
  );
};

export const PreviewPanel = React.memo(PreviewPanelInner);
