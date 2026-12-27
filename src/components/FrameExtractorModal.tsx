import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Camera,
  ChevronLeft,
  ChevronRight,
  Play,
  Pause,
  Download,
  Copy,
  Layers,
  LayoutTemplate,
  RotateCcw,
  Upload,
  CheckCircle2,
  AlertCircle,
  Lock,
  Unlock,
  Plus,
} from 'lucide-react';
import { MediaAsset, ProjectData } from '../types/editor';
import {
  CapturedFrameItem,
  copyImageBlobToClipboard,
  extractCompositeProjectFrame,
  extractMultipleVideoFrames,
  extractOriginalVideoFrame,
  formatShortTimestamp,
  FrameImageFormat,
  parsePreciseTimestamp,
  saveBatchFramesOutput,
  saveSingleFrameOutput,
  supportsWebpEncode,
} from '../engine/frameExtractor';
import { formatFileSize, getDimensionsForAspect, uid } from '../utils/format';

interface FrameExtractorModalProps {
  project: ProjectData;
  initialPlayheadTime: number;
  initialMediaId?: string | null;
  capturedFrames: CapturedFrameItem[];
  onRecordCapturedFrame: (item: CapturedFrameItem) => void;
  onAddFrameToLibrary: (
    blob: Blob,
    name: string,
    width: number,
    height: number,
    previewUrl: string,
    meta: { mediaId?: string; mediaName: string; timestamp: number },
    alsoAddToTimeline: boolean
  ) => void;
  onOpenInThumbnailMaker: (frame: CapturedFrameItem) => void;
  onClose: () => void;
}

type SourceKind = 'video' | 'composite';

export const FrameExtractorModal: React.FC<FrameExtractorModalProps> = ({
  project,
  initialPlayheadTime,
  initialMediaId,
  capturedFrames,
  onRecordCapturedFrame,
  onAddFrameToLibrary,
  onOpenInThumbnailMaker,
  onClose,
}) => {
  const videoAssets = useMemo(
    () => project.media.filter((m) => m.kind === 'video' && !m.missing && (m.objectUrl || m.proxy?.objectUrl)),
    [project.media]
  );
  const webpOk = useMemo(() => supportsWebpEncode(), []);

  const [importedAsset, setImportedAsset] = useState<MediaAsset | null>(null);
  const allVideos = useMemo(
    () => (importedAsset ? [importedAsset, ...videoAssets] : videoAssets),
    [importedAsset, videoAssets]
  );

  const [sourceKind, setSourceKind] = useState<SourceKind>(() => {
    if (initialMediaId && videoAssets.some((v) => v.id === initialMediaId)) return 'video';
    if (videoAssets.length > 0) return 'video';
    return 'composite';
  });
  const [selectedVideoId, setSelectedVideoId] = useState<string>(
    () => (initialMediaId && videoAssets.some((v) => v.id === initialMediaId) ? initialMediaId : videoAssets[0]?.id || '')
  );

  const activeAsset = useMemo(
    () => allVideos.find((v) => v.id === selectedVideoId) || allVideos[0] || null,
    [allVideos, selectedVideoId]
  );

  const fps = Math.max(12, project.settings.fps || 30);
  const compositeDuration = useMemo(
    () => project.clips.reduce((m, c) => Math.max(m, c.startTime + c.duration), 0),
    [project.clips]
  );
  const maxDuration = sourceKind === 'video' ? activeAsset?.duration || 0 : compositeDuration;

  const [currentTime, setCurrentTime] = useState(() =>
    Math.max(0, Math.min(Math.max(0, maxDuration || initialPlayheadTime), initialPlayheadTime))
  );
  const [tsInput, setTsInput] = useState(() => formatShortTimestamp(initialPlayheadTime));
  const [isPlaying, setIsPlaying] = useState(false);

  // Format & quality settings
  const [format, setFormat] = useState<FrameImageFormat>('png');
  const [quality, setQuality] = useState(92);
  const [preserveOriginal, setPreserveOriginal] = useState(true);
  const [lockAspect, setLockAspect] = useState(true);
  const [customWidth, setCustomWidth] = useState('1280');
  const [customHeight, setCustomHeight] = useState('720');
  const [transparentBg, setTransparentBg] = useState(false);

  // Batch extraction settings
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchStart, setBatchStart] = useState('0');
  const [batchEnd, setBatchEnd] = useState(() => Math.min(10, maxDuration || 5).toFixed(2));
  const [batchMode, setBatchMode] = useState<'count' | 'interval'>('count');
  const [batchCount, setBatchCount] = useState(5);
  const [batchInterval, setBatchInterval] = useState(1);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const batchAbortRef = useRef<AbortController | null>(null);

  // Status & latest extracted frame
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [latestFrame, setLatestFrame] = useState<CapturedFrameItem | null>(null);

  const previewVideoRef = useRef<HTMLVideoElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const importedUrlRef = useRef<string | null>(null);

  const srcNaturalDims = useMemo(() => {
    if (sourceKind === 'video' && activeAsset) {
      return { width: activeAsset.width || 1280, height: activeAsset.height || 720 };
    }
    return getDimensionsForAspect(project.settings.aspectRatio, 720);
  }, [sourceKind, activeAsset, project.settings.aspectRatio]);

  useEffect(() => {
    if (preserveOriginal) {
      setCustomWidth(String(srcNaturalDims.width));
      setCustomHeight(String(srcNaturalDims.height));
    }
  }, [srcNaturalDims.width, srcNaturalDims.height, preserveOriginal]);

  useEffect(() => {
    setBatchEnd(Math.min(maxDuration || 5, Math.max(1, maxDuration || 5)).toFixed(2));
  }, [maxDuration]);

  useEffect(() => {
    return () => {
      batchAbortRef.current?.abort();
      if (importedUrlRef.current) URL.revokeObjectURL(importedUrlRef.current);
    };
  }, []);

  // Sync video preview element time when paused or scrubbed
  useEffect(() => {
    setTsInput(formatShortTimestamp(currentTime));
    if (sourceKind === 'video' && previewVideoRef.current && !isPlaying) {
      const v = previewVideoRef.current;
      if (Math.abs(v.currentTime - currentTime) > 0.008) {
        try {
          v.currentTime = Math.max(0, Math.min(Math.max(0, (v.duration || maxDuration) - 0.001), currentTime));
        } catch {
          // ignore before ready
        }
      }
    }
  }, [currentTime, sourceKind, isPlaying, maxDuration]);

  // Draw lightweight composite preview canvas when in composite mode
  useEffect(() => {
    if (sourceKind !== 'composite' || !previewCanvasRef.current) return;
    let cancelled = false;
    extractCompositeProjectFrame(
      project,
      currentTime,
      { format: 'jpeg', quality: 80, preserveOriginal: false, customWidth: 640, customHeight: Math.round((640 * srcNaturalDims.height) / Math.max(1, srcNaturalDims.width)) },
      360
    )
      .then((res) => {
        if (cancelled || !previewCanvasRef.current) return;
        const img = new Image();
        img.onload = () => {
          const c = previewCanvasRef.current;
          if (!c) return;
          c.width = img.naturalWidth;
          c.height = img.naturalHeight;
          const ctx = c.getContext('2d');
          ctx?.drawImage(img, 0, 0);
        };
        img.src = res.previewUrl;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [sourceKind, currentTime, project, srcNaturalDims.width, srcNaturalDims.height]);

  const stepFrame = useCallback(
    (deltaFrames: number) => {
      setIsPlaying(false);
      setCurrentTime((t) => {
        const next = t + deltaFrames / fps;
        return Math.max(0, Math.min(Math.max(0, maxDuration - 0.001), Number(next.toFixed(4))));
      });
    },
    [fps, maxDuration]
  );

  const togglePlay = useCallback(() => {
    if (sourceKind !== 'video' || !previewVideoRef.current) return;
    const v = previewVideoRef.current;
    if (v.paused) {
      v.play().then(() => setIsPlaying(true)).catch(() => undefined);
    } else {
      v.pause();
      setIsPlaying(false);
    }
  }, [sourceKind]);

  // Capture/extract helper returning full-res blob + metadata
  const performExtract = useCallback(async (overrideTime?: number): Promise<CapturedFrameItem | null> => {
    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    const ts = overrideTime ?? currentTime;
    const opts = {
      format,
      quality,
      preserveOriginal,
      customWidth: Number(customWidth) || srcNaturalDims.width,
      customHeight: Number(customHeight) || srcNaturalDims.height,
      transparentBg: sourceKind === 'composite' && transparentBg && (format === 'png' || format === 'webp'),
    };
    try {
      const res =
        sourceKind === 'video' && activeAsset
          ? await extractOriginalVideoFrame(activeAsset, ts, opts)
          : await extractCompositeProjectFrame(project, ts, opts, 720);

      const labelSource = sourceKind === 'video' && activeAsset ? activeAsset.name : project.name;
      const item: CapturedFrameItem = {
        id: uid('frm'),
        label: `${labelSource} @ ${formatShortTimestamp(res.actualTimestamp)}`,
        sourceName: labelSource,
        sourceMediaId: sourceKind === 'video' ? activeAsset?.id : undefined,
        timestamp: res.actualTimestamp,
        width: res.width,
        height: res.height,
        previewUrl: res.previewUrl,
        fullBlob: res.blob,
        fileSize: res.blob.size,
        capturedAt: new Date().toISOString(),
        sourceMode: sourceKind === 'video' ? 'original' : 'composite',
      };
      setLatestFrame(item);
      onRecordCapturedFrame(item);
      setStatusMsg(`Captured ${res.width} × ${res.height} ${res.ext.toUpperCase()} (${formatFileSize(res.blob.size)})`);
      return item;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Frame extraction failed.');
      return null;
    } finally {
      setBusy(false);
    }
  }, [activeAsset, currentTime, customHeight, customWidth, format, onRecordCapturedFrame, preserveOriginal, project, quality, sourceKind, srcNaturalDims.height, srcNaturalDims.width, transparentBg]);

  const handleSaveFrame = async () => {
    const item = (await performExtract()) || latestFrame;
    if (!item?.fullBlob) return;
    const ext = format === 'jpeg' ? 'jpg' : format;
    const slug = item.sourceName.replace(/\.[^.]+$/, '').replace(/[^a-z0-9-_]+/gi, '-').toLowerCase() || 'frame';
    const filename = `${slug}_${item.timestamp.toFixed(2).replace('.', 's')}.${ext}`;
    try {
      const saved = await saveSingleFrameOutput(
        item.fullBlob,
        filename,
        format,
        sourceKind === 'video' && activeAsset?.sourcePath
          ? {
              sourcePath: activeAsset.sourcePath,
              timestampSec: item.timestamp,
              quality,
              targetWidth: preserveOriginal ? undefined : item.width,
              targetHeight: preserveOriginal ? undefined : item.height,
            }
          : undefined
      );
      if (saved) {
        setStatusMsg(
          `Saved ${filename} (${item.width}×${item.height})${saved.viaFfmpeg ? ' via FFmpeg' : ''}`
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save frame.');
    }
  };

  const handleCopyFrame = async () => {
    const item = (await performExtract()) || latestFrame;
    if (!item?.fullBlob) return;
    try {
      await copyImageBlobToClipboard(item.fullBlob);
      setStatusMsg(`Copied ${item.width} × ${item.height} frame to clipboard.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not copy frame to clipboard.');
    }
  };

  const handleAddToLibrary = async (alsoTimeline: boolean) => {
    const item = (await performExtract()) || latestFrame;
    if (!item?.fullBlob) return;
    const ext = format === 'jpeg' ? 'jpg' : format;
    const slug = item.sourceName.replace(/\.[^.]+$/, '').replace(/[^a-z0-9-_]+/gi, '-').toLowerCase() || 'frame';
    const filename = `${slug}_${item.timestamp.toFixed(2).replace('.', 's')}.${ext}`;
    onAddFrameToLibrary(
      item.fullBlob,
      filename,
      item.width,
      item.height,
      item.previewUrl,
      { mediaId: item.sourceMediaId, mediaName: item.sourceName, timestamp: item.timestamp },
      alsoTimeline
    );
    setStatusMsg(alsoTimeline ? `Added "${filename}" to Media Library & Timeline.` : `Added "${filename}" to Media Library.`);
  };

  const handleBatchExtract = async () => {
    if (sourceKind !== 'video' || !activeAsset) {
      setErrorMsg('Select a video source to extract multiple frames.');
      return;
    }
    const start = Math.max(0, Number(batchStart) || 0);
    const end = Math.min(activeAsset.duration, Math.max(start + 0.05, Number(batchEnd) || activeAsset.duration));
    const timestamps: number[] = [];
    if (batchMode === 'count') {
      const count = Math.max(2, Math.min(60, Math.round(batchCount)));
      for (let i = 0; i < count; i++) {
        timestamps.push(start + ((end - start) * i) / Math.max(1, count - 1));
      }
    } else {
      const step = Math.max(0.2, Number(batchInterval) || 1);
      for (let t = start; t <= end + 0.001 && timestamps.length < 60; t += step) {
        timestamps.push(Math.min(end, t));
      }
    }

    const ctrl = new AbortController();
    batchAbortRef.current = ctrl;
    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    setBatchProgress({ done: 0, total: timestamps.length });

    try {
      const results = await extractMultipleVideoFrames(
        activeAsset,
        timestamps,
        {
          format,
          quality,
          preserveOriginal,
          customWidth: Number(customWidth) || srcNaturalDims.width,
          customHeight: Number(customHeight) || srcNaturalDims.height,
        },
        (done, total, item) => {
          setBatchProgress({ done, total });
          setLatestFrame(item);
          onRecordCapturedFrame(item);
        },
        ctrl.signal
      );
      if (results.length > 0 && !ctrl.signal.aborted) {
        const slug = activeAsset.name.replace(/\.[^.]+$/, '').replace(/[^a-z0-9-_]+/gi, '-').toLowerCase() || 'frames';
        const saved = await saveBatchFramesOutput(
          results.map((r) => ({ filename: r.filename, blob: r.blob })),
          `${slug}_frames`
        );
        if (saved) {
          setStatusMsg(
            saved.mode === 'folder'
              ? `Saved ${saved.count} frames to folder.`
              : `Downloaded ${saved.count} frames as ${saved.target}.`
          );
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Batch extraction failed.');
    } finally {
      setBusy(false);
      setBatchProgress(null);
      batchAbortRef.current = null;
    }
  };

  const handleImportLocalVideo = (file: File) => {
    if (importedUrlRef.current) URL.revokeObjectURL(importedUrlRef.current);
    const url = URL.createObjectURL(file);
    importedUrlRef.current = url;
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.src = url;
    v.onloadedmetadata = () => {
      const asset: MediaAsset = {
        id: uid('fev'),
        name: file.name,
        fileNameHint: file.name,
        kind: 'video',
        fileSize: file.size,
        mimeType: file.type || 'video/mp4',
        duration: Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 5,
        width: v.videoWidth || 1280,
        height: v.videoHeight || 720,
        hasAudio: true,
        folderId: null,
        objectUrl: url,
        missing: false,
      };
      setImportedAsset(asset);
      setSourceKind('video');
      setSelectedVideoId(asset.id);
      setCurrentTime(0);
    };
    v.onerror = () => setErrorMsg('Could not open this video file.');
  };

  const handleWidthInput = (val: string) => {
    setCustomWidth(val);
    const w = Number(val);
    if (lockAspect && Number.isFinite(w) && w > 0) {
      const ratio = srcNaturalDims.width / Math.max(1, srcNaturalDims.height);
      setCustomHeight(String(Math.max(2, Math.round(w / ratio))));
    }
  };

  const handleHeightInput = (val: string) => {
    setCustomHeight(val);
    const h = Number(val);
    if (lockAspect && Number.isFinite(h) && h > 0) {
      const ratio = srcNaturalDims.width / Math.max(1, srcNaturalDims.height);
      setCustomWidth(String(Math.max(2, Math.round(h * ratio))));
    }
  };

  // Keyboard navigation
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepFrame(e.shiftKey ? -10 : -1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepFrame(e.shiftKey ? 10 : 1);
      } else if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        void performExtract();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, performExtract, stepFrame, togglePlay]);

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-[3px] flex items-center justify-center p-3">
      <div className="w-full max-w-[1140px] h-[90vh] max-h-[820px] rounded-xl bg-[#12111d] border border-[#2b2742] shadow-2xl flex flex-col overflow-hidden">
        <input
          ref={fileInputRef}
          type="file"
          accept="video/*,.mp4,.webm,.mov,.mkv,.m4v"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleImportLocalVideo(f);
            e.target.value = '';
          }}
        />

        {/* Header */}
        <div className="h-12 shrink-0 px-4 bg-[#171528] border-b border-[#27233d] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Camera className="w-4 h-4 text-[#a78bfa]" />
            <h2 className="text-[14px] font-semibold text-white">Frame Extractor</h2>
            <span className="text-[11px] font-mono text-[#8e87b0]">
              {sourceKind === 'video' ? 'Original Video Source' : 'Timeline Preview Composite'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#232037] hover:bg-[#2e2a48] border border-[#353054] text-[11px] font-medium text-[#e4e0f5]"
            >
              <Upload className="w-3 h-3 text-[#a78bfa]" />
              <span>Open Video</span>
            </button>
            <button
              onClick={() => {
                batchAbortRef.current?.abort();
                onClose();
              }}
              aria-label="Close Frame Extractor"
              className="p-1.5 rounded text-[#8e87b0] hover:text-white hover:bg-[#232037]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 flex overflow-hidden flex-col lg:flex-row">
          {/* Main Preview Column */}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#0c0b14]">
            {/* Source Switcher */}
            <div className="px-4 py-2.5 bg-[#12111d] border-b border-[#221f34] flex items-center gap-2 flex-wrap">
              <div className="flex items-center bg-[#191728] border border-[#2b2742] rounded-md p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setSourceKind('video')}
                  className={`px-2.5 py-1 rounded font-medium ${sourceKind === 'video' ? 'bg-[#7c3aed] text-white' : 'text-[#9e96c2] hover:text-white'}`}
                >
                  Original Video
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setSourceKind('composite');
                    setCurrentTime(Math.min(compositeDuration || 0, initialPlayheadTime));
                  }}
                  className={`px-2.5 py-1 rounded font-medium ${sourceKind === 'composite' ? 'bg-[#7c3aed] text-white' : 'text-[#9e96c2] hover:text-white'}`}
                >
                  Exact Preview
                </button>
              </div>
              {sourceKind === 'video' && (
                <select
                  value={selectedVideoId}
                  onChange={(e) => {
                    setSelectedVideoId(e.target.value);
                    setCurrentTime(0);
                    setIsPlaying(false);
                  }}
                  className="bg-[#1a1829] border border-[#2d2945] rounded px-2.5 py-1 text-[11px] text-white outline-none max-w-[260px]"
                >
                  {allVideos.length === 0 && <option value="">No video imported</option>}
                  {allVideos.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} ({v.width}×{v.height})
                    </option>
                  ))}
                </select>
              )}
              <span className="ml-auto text-[10px] font-mono tabular-nums text-[#8d86b0]">
                Native: {srcNaturalDims.width} × {srcNaturalDims.height} · {fps} fps
              </span>
            </div>

            {/* Viewport */}
            <div className="flex-1 min-h-0 flex items-center justify-center p-4 overflow-hidden">
              {sourceKind === 'video' && activeAsset?.objectUrl ? (
                <video
                  ref={previewVideoRef}
                  src={activeAsset.objectUrl}
                  muted
                  playsInline
                  preload="auto"
                  onTimeUpdate={(e) => {
                    if (isPlaying) setCurrentTime((e.currentTarget as HTMLVideoElement).currentTime);
                  }}
                  onEnded={() => setIsPlaying(false)}
                  className="max-w-full max-h-full rounded-lg border border-[#26233a] bg-black object-contain shadow-xl"
                />
              ) : sourceKind === 'composite' && project.clips.length > 0 ? (
                <canvas
                  ref={previewCanvasRef}
                  className="max-w-full max-h-full rounded-lg border border-[#26233a] bg-black object-contain shadow-xl"
                />
              ) : (
                <div className="text-center space-y-2.5 p-6">
                  <Camera className="w-8 h-8 text-[#6b6391] mx-auto" />
                  <p className="text-[12px] text-[#9e96c2]">Import a video or add clips to your timeline to extract frames.</p>
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3.5 py-1.5 rounded-md bg-[#7c3aed] hover:bg-[#8b5cf6] text-[12px] font-semibold text-white"
                  >
                    Open Video File
                  </button>
                </div>
              )}
            </div>

            {/* Scrubber & Frame Navigation */}
            <div className="px-4 py-3 bg-[#12111d] border-t border-[#221f34] space-y-2.5">
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  min={0}
                  max={Math.max(0.05, maxDuration)}
                  step={1 / fps}
                  value={Math.min(currentTime, Math.max(0.05, maxDuration))}
                  onChange={(e) => {
                    setIsPlaying(false);
                    setCurrentTime(parseFloat(e.target.value));
                  }}
                  className="flex-1 studio-slider"
                />
                <span className="text-[11px] font-mono tabular-nums text-[#8e87b0] w-16 text-right">
                  {formatShortTimestamp(maxDuration)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => stepFrame(-1)}
                    title="Previous frame (Left Arrow)"
                    className="flex items-center gap-1 px-2 py-1 rounded bg-[#1b192b] hover:bg-[#28243d] border border-[#2d2945] text-[11px] text-[#ddd6fe]"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Prev</span>
                  </button>
                  <button
                    onClick={togglePlay}
                    disabled={sourceKind !== 'video' || !activeAsset}
                    className="w-8 h-8 rounded-full bg-[#7c3aed] hover:bg-[#8b5cf6] disabled:opacity-40 text-white flex items-center justify-center"
                    aria-label={isPlaying ? 'Pause' : 'Play'}
                  >
                    {isPlaying ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current ml-0.5" />}
                  </button>
                  <button
                    onClick={() => stepFrame(1)}
                    title="Next frame (Right Arrow)"
                    className="flex items-center gap-1 px-2 py-1 rounded bg-[#1b192b] hover:bg-[#28243d] border border-[#2d2945] text-[11px] text-[#ddd6fe]"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const parsed = parsePreciseTimestamp(tsInput);
                      if (parsed !== null) {
                        setIsPlaying(false);
                        setCurrentTime(Math.max(0, Math.min(maxDuration, parsed)));
                      }
                    }}
                    className="flex items-center gap-1 ml-2"
                  >
                    <input
                      value={tsInput}
                      onChange={(e) => setTsInput(e.target.value)}
                      onBlur={() => {
                        const parsed = parsePreciseTimestamp(tsInput);
                        if (parsed !== null) setCurrentTime(Math.max(0, Math.min(maxDuration, parsed)));
                        else setTsInput(formatShortTimestamp(currentTime));
                      }}
                      aria-label="Exact frame timestamp"
                      className="w-24 bg-[#1a1829] border border-[#2d2945] focus:border-[#8b5cf6] rounded px-2 py-1 font-mono tabular-nums text-[11px] text-white outline-none"
                    />
                    <span className="text-[10px] font-mono text-[#7c759e]">
                      F{Math.round(currentTime * fps)}
                    </span>
                  </form>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    disabled={busy || (sourceKind === 'video' && !activeAsset)}
                    onClick={() => void performExtract()}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#7c3aed] hover:bg-[#8b5cf6] disabled:opacity-40 text-[11px] font-semibold text-white"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>Capture Frame</span>
                  </button>
                  <button
                    disabled={busy || (sourceKind === 'video' && !activeAsset)}
                    onClick={() => void handleSaveFrame()}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#232037] hover:bg-[#2f2b49] border border-[#353054] disabled:opacity-40 text-[11px] font-medium text-white"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Save</span>
                  </button>
                  <button
                    disabled={busy || (sourceKind === 'video' && !activeAsset)}
                    onClick={() => void handleCopyFrame()}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#232037] hover:bg-[#2f2b49] border border-[#353054] disabled:opacity-40 text-[11px] font-medium text-[#e4e0f5]"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Recent Captured Frames Strip */}
            {capturedFrames.length > 0 && (
              <div className="px-4 py-2 bg-[#100f1a] border-t border-[#201d31] flex items-center gap-2 overflow-x-auto">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[#7e779e] shrink-0">
                  Recent ({capturedFrames.length})
                </span>
                {capturedFrames.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      setLatestFrame(f);
                      setCurrentTime(Math.min(maxDuration || f.timestamp, f.timestamp));
                    }}
                    title={`${f.label} (${f.width}×${f.height})`}
                    className={`relative shrink-0 w-20 h-11 rounded overflow-hidden border transition-colors ${
                      latestFrame?.id === f.id ? 'border-[#a855f7]' : 'border-[#2d2945] hover:border-[#6d28d9]'
                    }`}
                  >
                    <img src={f.previewUrl} alt={f.label} className="w-full h-full object-cover" />
                    <span className="absolute bottom-0 inset-x-0 bg-black/70 text-[9px] font-mono text-white text-center">
                      {formatShortTimestamp(f.timestamp)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Right Inspector */}
          <aside className="lg:w-[300px] shrink-0 bg-[#141320] border-t lg:border-t-0 lg:border-l border-[#252238] p-4 overflow-y-auto overscroll-contain space-y-4 text-[12px]">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9e96c2]">Output Format</span>
                <button
                  type="button"
                  onClick={() => {
                    setFormat('png');
                    setQuality(92);
                    setPreserveOriginal(true);
                    setTransparentBg(false);
                    setCurrentTime(Math.min(maxDuration || 0, initialPlayheadTime));
                  }}
                  title="Reset extraction options"
                  className="text-[10px] text-[#8e87b0] hover:text-white flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
              </div>
              <div className="grid grid-cols-4 gap-1">
                {(['png', 'jpeg', 'bmp', 'webp'] as FrameImageFormat[]).map((f) => {
                  const disabled = f === 'webp' && !webpOk;
                  return (
                    <button
                      key={f}
                      type="button"
                      disabled={disabled}
                      onClick={() => setFormat(f)}
                      title={disabled ? 'WebP encoding not supported by this browser' : f.toUpperCase()}
                      className={`py-1.5 rounded text-[11px] font-semibold uppercase border transition-colors disabled:opacity-30 ${
                        format === f
                          ? 'bg-[#7c3aed] border-[#9333ea] text-white'
                          : 'bg-[#1b192b] border-[#2d2945] text-[#cfc9e8] hover:text-white'
                      }`}
                    >
                      {f === 'jpeg' ? 'JPG' : f}
                    </button>
                  );
                })}
              </div>

              {(format === 'jpeg' || format === 'webp') && (
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-[#9e96c2]">Image Quality</span>
                    <span className="font-mono text-[#e4e0f5]">{quality}%</span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    value={quality}
                    onChange={(e) => setQuality(Number(e.target.value))}
                    className="w-full studio-slider"
                  />
                </div>
              )}

              {(format === 'png' || format === 'webp') && sourceKind === 'composite' && (
                <label className="flex items-center gap-2 text-[11px] text-[#cfc9e8] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={transparentBg}
                    onChange={(e) => setTransparentBg(e.target.checked)}
                    className="accent-[#7c3aed]"
                  />
                  <span>Transparent background (composite)</span>
                </label>
              )}
            </div>

            {/* Resolution */}
            <div className="space-y-2 pt-3 border-t border-[#252238]">
              <label className="flex items-center gap-2 text-[11px] text-[#e4e0f5] cursor-pointer">
                <input
                  type="checkbox"
                  checked={preserveOriginal}
                  onChange={(e) => setPreserveOriginal(e.target.checked)}
                  className="accent-[#7c3aed]"
                />
                <span>Preserve original frame dimensions</span>
              </label>
              {!preserveOriginal && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[10px] text-[#8d86b0]">Width (px)</span>
                      <input
                        type="number"
                        min={16}
                        max={7680}
                        value={customWidth}
                        onChange={(e) => handleWidthInput(e.target.value)}
                        className="w-full bg-[#1a1829] border border-[#2d2945] rounded px-2 py-1 font-mono text-[11px] text-white outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] text-[#8d86b0]">Height (px)</span>
                      <input
                        type="number"
                        min={16}
                        max={4320}
                        value={customHeight}
                        onChange={(e) => handleHeightInput(e.target.value)}
                        className="w-full bg-[#1a1829] border border-[#2d2945] rounded px-2 py-1 font-mono text-[11px] text-white outline-none"
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLockAspect((v) => !v)}
                    className="flex items-center gap-1 text-[10px] text-[#c4b5fd] hover:text-white"
                  >
                    {lockAspect ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                    <span>{lockAspect ? 'Aspect ratio locked' : 'Aspect ratio unlocked'}</span>
                  </button>
                </div>
              )}
            </div>

            {/* Workflow actions */}
            <div className="space-y-1.5 pt-3 border-t border-[#252238]">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9e96c2] block">
                Use Frame
              </span>
              <button
                disabled={busy || (sourceKind === 'video' && !activeAsset)}
                onClick={async () => {
                  const item = latestFrame || (await performExtract());
                  if (item) onOpenInThumbnailMaker(item);
                }}
                className="w-full flex items-center justify-center gap-1.5 py-2 rounded-md bg-gradient-to-r from-[#7c3aed] to-[#9333ea] hover:from-[#8b5cf6] hover:to-[#a855f7] disabled:opacity-40 text-[12px] font-semibold text-white"
              >
                <LayoutTemplate className="w-3.5 h-3.5" />
                <span>Open in Thumbnail Maker</span>
              </button>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  disabled={busy || (sourceKind === 'video' && !activeAsset)}
                  onClick={() => void handleAddToLibrary(false)}
                  className="flex items-center justify-center gap-1 py-1.5 rounded bg-[#1d1b2d] hover:bg-[#2a2640] border border-[#302c49] disabled:opacity-40 text-[11px] text-[#e4e0f5]"
                >
                  <Plus className="w-3 h-3" />
                  <span>Media Library</span>
                </button>
                <button
                  disabled={busy || (sourceKind === 'video' && !activeAsset)}
                  onClick={() => void handleAddToLibrary(true)}
                  className="flex items-center justify-center gap-1 py-1.5 rounded bg-[#1d1b2d] hover:bg-[#2a2640] border border-[#302c49] disabled:opacity-40 text-[11px] text-[#e4e0f5]"
                >
                  <Layers className="w-3 h-3" />
                  <span>Add to Timeline</span>
                </button>
              </div>
            </div>

            {/* Extract Multiple Frames */}
            <div className="pt-3 border-t border-[#252238] space-y-2">
              <button
                type="button"
                onClick={() => setBatchOpen((v) => !v)}
                className="w-full flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#9e96c2] hover:text-white"
              >
                <span>Extract Multiple Frames</span>
                <span>{batchOpen ? '−' : '+'}</span>
              </button>
              {batchOpen && (
                <div className="space-y-2 p-2.5 rounded-lg bg-[#100f1a] border border-[#252238]">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-[#8d86b0]">Start (s)</span>
                      <input
                        type="number"
                        step={0.1}
                        min={0}
                        value={batchStart}
                        onChange={(e) => setBatchStart(e.target.value)}
                        className="w-full bg-[#1a1829] border border-[#2d2945] rounded px-2 py-1 font-mono text-[11px] text-white"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-[#8d86b0]">End (s)</span>
                      <input
                        type="number"
                        step={0.1}
                        min={0.1}
                        value={batchEnd}
                        onChange={(e) => setBatchEnd(e.target.value)}
                        className="w-full bg-[#1a1829] border border-[#2d2945] rounded px-2 py-1 font-mono text-[11px] text-white"
                      />
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={() => setBatchMode('count')}
                      className={`py-1 rounded text-[10px] font-medium ${batchMode === 'count' ? 'bg-[#7c3aed] text-white' : 'bg-[#1b192b] text-[#9e96c2]'}`}
                    >
                      Frame Count
                    </button>
                    <button
                      type="button"
                      onClick={() => setBatchMode('interval')}
                      className={`py-1 rounded text-[10px] font-medium ${batchMode === 'interval' ? 'bg-[#7c3aed] text-white' : 'bg-[#1b192b] text-[#9e96c2]'}`}
                    >
                      Every N Sec
                    </button>
                  </div>
                  {batchMode === 'count' ? (
                    <label className="flex items-center justify-between text-[11px] text-[#cfc9e8]">
                      <span>Frames (max 60)</span>
                      <input
                        type="number"
                        min={2}
                        max={60}
                        value={batchCount}
                        onChange={(e) => setBatchCount(Number(e.target.value))}
                        className="w-16 bg-[#1a1829] border border-[#2d2945] rounded px-2 py-0.5 font-mono text-white text-right"
                      />
                    </label>
                  ) : (
                    <label className="flex items-center justify-between text-[11px] text-[#cfc9e8]">
                      <span>Interval (sec)</span>
                      <input
                        type="number"
                        step={0.5}
                        min={0.2}
                        value={batchInterval}
                        onChange={(e) => setBatchInterval(Number(e.target.value))}
                        className="w-16 bg-[#1a1829] border border-[#2d2945] rounded px-2 py-0.5 font-mono text-white text-right"
                      />
                    </label>
                  )}
                  {batchProgress && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-[10px] font-mono text-[#c4b5fd]">
                        <span>Extracting...</span>
                        <span>{batchProgress.done}/{batchProgress.total}</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-[#242038] overflow-hidden">
                        <div
                          className="h-full bg-[#8b5cf6] transition-all"
                          style={{ width: `${Math.round((batchProgress.done / Math.max(1, batchProgress.total)) * 100)}%` }}
                        />
                      </div>
                    </div>
                  )}
                  <div className="flex gap-1.5">
                    <button
                      disabled={busy || sourceKind !== 'video' || !activeAsset}
                      onClick={() => void handleBatchExtract()}
                      className="flex-1 py-1.5 rounded bg-[#2d254a] hover:bg-[#3e3168] disabled:opacity-40 text-[11px] font-semibold text-white"
                    >
                      Extract Batch
                    </button>
                    {batchProgress && (
                      <button
                        onClick={() => batchAbortRef.current?.abort()}
                        className="px-2.5 py-1.5 rounded bg-[#3b1c26] text-[11px] text-[#fda4af]"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {statusMsg && (
              <div className="p-2.5 rounded-lg bg-[#102924] border border-[#1d5e50] text-[#a7f3d0] text-[11px] flex items-start gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#34d399]" />
                <span>{statusMsg}</span>
              </div>
            )}
            {errorMsg && (
              <div className="p-2.5 rounded-lg bg-[#2e1620] border border-[#61273b] text-[#fecdd3] text-[11px] flex items-start gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#f43f5e]" />
                <span>{errorMsg}</span>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
};
