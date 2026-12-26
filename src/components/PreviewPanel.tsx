import React, { useEffect, useMemo, useRef } from 'react';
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
} from 'lucide-react';
import {
  AspectRatio,
  CropAspectPreset,
  GuideSettings,
  PreviewResolution,
  ProjectData,
  TimelineClip,
  defaultGuides,
} from '../types/editor';
import { formatTimecode, getDimensionsForAspect } from '../utils/format';
import {
  computeFittedMediaBox,
  MediaElementCache,
  renderFrame,
} from '../engine/renderer';
import { performanceManager } from '../engine/performanceManager';
import { CropOverlay, CropRect } from './CropOverlay';
import { TextGuidesOverlay } from './TextGuidesOverlay';

interface PreviewPanelProps {
  project: ProjectData;
  currentTime: number;
  playTimeRef: React.MutableRefObject<number>;
  effectivePreviewRes: PreviewResolution;
  chromaMaxDim: number;
  totalDuration: number;
  isPlaying: boolean;
  masterVolume: number;
  masterMuted: boolean;
  selectedClip: TimelineClip | null;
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
  onMoveTextPosition?: (clipId: string, posX: number, posY: number) => void;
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
  chromaMaxDim,
  totalDuration,
  isPlaying,
  masterVolume,
  masterMuted,
  selectedClip,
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
  onMoveTextPosition,
  mediaCache,
}) => {
  const [guidesMenuOpen, setGuidesMenuOpen] = React.useState(false);
  const guides = useMemo<GuideSettings>(
    () => ({ ...defaultGuides(), ...(project.settings.guides || {}) }),
    [project.settings.guides]
  );
  const anyGuideActive = guides.showSafeArea || guides.showCenterGuides || guides.showGrid;
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dims = getDimensionsForAspect(
    project.settings.aspectRatio,
    effectivePreviewRes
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

  const drawFrameAt = (time: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return 0;
    const d = dimsRef.current;
    if (canvas.width !== d.width || canvas.height !== d.height) {
      canvas.width = d.width;
      canvas.height = d.height;
    }
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return 0;
    const t0 = performance.now();
    const budget = performanceManager.getBudget();
    const lowPerfPlayback =
      isPlayingRef.current && (budget.tier === 'ultra_low' || budget.tier === 'low');
    renderFrame(ctx, projectRef.current, time, d.width, d.height, mediaCache, {
      cropModeClipId: cropIdRef.current,
      chromaMaxDim: chromaMaxDimRef.current,
      lowPerfPlayback,
      mediaMap: mediaMapRef.current,
      renderTracks: renderTracksRef.current,
    });
    return performance.now() - t0;
  };

  // Immediate render when paused, scrubbing, or editing properties
  useEffect(() => {
    if (isPlaying) return;
    drawFrameAt(currentTime);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, currentTime, dims.width, dims.height, mediaCache, cropMode, selectedClip, chromaMaxDim, isPlaying]);

  // Direct rAF canvas loop during playback — decoupled from React re-renders with dropped-frame protection
  useEffect(() => {
    if (!isPlaying) return;
    performanceManager.resetPlaybackStats();
    let rafId = 0;
    let lastDrawTs = 0;
    const targetFps = Math.max(15, projectRef.current.settings.fps || 30);
    const minIntervalMs = 1000 / targetFps;

    const tick = (now: number) => {
      if (now - lastDrawTs >= minIntervalMs - 2) {
        const renderMs = drawFrameAt(playTimeRef.current);
        performanceManager.recordFrameRender(renderMs, false, targetFps);
        lastDrawTs = now;
      } else if (now - lastDrawTs > minIntervalMs * 2) {
        performanceManager.recordFrameRender(0, true, targetFps);
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, mediaCache, playTimeRef]);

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
    const target = canvasRef.current || containerRef.current;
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

  return (
    <section
      ref={containerRef}
      className="flex-1 min-w-0 min-h-0 bg-[#0b0a12] flex flex-col justify-between"
    >
      {/* Monitor Canvas Viewport */}
      <div className="flex-1 min-h-0 p-4 flex items-center justify-center relative overflow-hidden">
        <div
          className="relative max-w-full max-h-full flex items-center justify-center rounded-md overflow-hidden ring-1 ring-[#2a2640] bg-black shadow-2xl"
          style={{
            aspectRatio: `${dims.width} / ${dims.height}`,
            height: project.settings.aspectRatio === '9:16' ? '100%' : undefined,
            width: project.settings.aspectRatio !== '9:16' ? '100%' : undefined,
            maxWidth: '100%',
            maxHeight: '100%',
          }}
        >
          <canvas
            ref={canvasRef}
            width={dims.width}
            height={dims.height}
            onClick={hasClips && !cropMode ? onTogglePlay : undefined}
            className={`w-full h-full object-contain block ${hasClips && !cropMode ? 'cursor-pointer' : ''}`}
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

          {/* Safe Area / Center / Grid Guides & Interactive Text Drag Handle */}
          {!cropMode && (anyGuideActive || selectedClip?.kind === 'text') && onMoveTextPosition && (
            <TextGuidesOverlay
              guides={guides}
              selectedTextClip={selectedClip?.kind === 'text' ? selectedClip : null}
              currentTime={currentTime}
              onMoveTextPosition={onMoveTextPosition}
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
