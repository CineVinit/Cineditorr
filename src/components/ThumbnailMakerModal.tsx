import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Undo2,
  Redo2,
  Save,
  FolderOpen,
  Download,
  Type,
  Image as ImageIcon,
  Shapes,
  Layers,
  LayoutTemplate,
  Film,
  Eye,
  EyeOff,
  Lock,
  Unlock,
  ArrowUp,
  ArrowDown,
  Copy,
  Trash2,
  Upload,
  ChevronLeft,
  ChevronRight,
  Camera,
  Grid3X3,
  FlipHorizontal,
  FlipVertical,
  RotateCcw,
  CheckCircle2,
  AlertCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { MediaAsset, ProjectData } from '../types/editor';
import {
  createDefaultThumbnailProject,
  defaultThumbnailAdjustments,
  defaultThumbnailBorder,
  defaultThumbnailCrop,
  defaultThumbnailShadow,
  matchThumbnailDimensionsToFrame,
  THUMBNAIL_PRESETS,
  ThumbnailExportFormat,
  ThumbnailFitMode,
  ThumbnailImageLayer,
  ThumbnailLayer,
  ThumbnailProject,
  ThumbnailResolutionPreset,
  ThumbnailShapeKind,
  ThumbnailShapeLayer,
  ThumbnailTextLayer,
} from '../types/thumbnail';
import { THUMBNAIL_TEMPLATES } from '../data/thumbnailTemplates';
import {
  exportThumbnailToBlob,
  hitTestThumbnailBounds,
  openThumbnailProjectFile,
  parseThumbnailProjectJson,
  renderThumbnailProject,
  saveThumbnailImageFile,
  saveThumbnailProjectFile,
  ThumbnailLayerBounds,
  validateThumbnailDims,
} from '../engine/thumbnailRenderer';
import {
  CapturedFrameItem,
  extractCompositeProjectFrame,
  extractOriginalVideoFrame,
  formatShortTimestamp,
  parsePreciseTimestamp,
  supportsWebpEncode,
} from '../engine/frameExtractor';
import { getAllFonts } from '../engine/fontManager';
import { isTauriDesktop } from '../desktop/tauriBridge';
import { formatFileSize, uid } from '../utils/format';

interface ThumbnailMakerModalProps {
  project: ProjectData;
  initialPlayheadTime: number;
  initialFrame?: CapturedFrameItem | null;
  capturedFrames: CapturedFrameItem[];
  onRecordCapturedFrame: (item: CapturedFrameItem) => void;
  onAddThumbnailToLibrary?: (blob: Blob, name: string, w: number, h: number) => void;
  onClose: () => void;
}

type LeftTab = 'source' | 'templates' | 'add' | 'layers';

const SHAPE_OPTIONS: Array<{ id: ThumbnailShapeKind; label: string }> = [
  { id: 'rect', label: 'Rectangle' },
  { id: 'rounded', label: 'Rounded Box' },
  { id: 'circle', label: 'Circle' },
  { id: 'badge', label: 'Pill Badge' },
  { id: 'arrow', label: 'Arrow' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'line', label: 'Line' },
];

function cloneThumb(p: ThumbnailProject): ThumbnailProject {
  return JSON.parse(JSON.stringify(p)) as ThumbnailProject;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read image data.'));
    reader.readAsDataURL(blob);
  });
}

export const ThumbnailMakerModal: React.FC<ThumbnailMakerModalProps> = ({
  project,
  initialPlayheadTime,
  initialFrame,
  capturedFrames,
  onRecordCapturedFrame,
  onAddThumbnailToLibrary,
  onClose,
}) => {
  const [thumb, setThumb] = useState<ThumbnailProject>(() => {
    const base = createDefaultThumbnailProject(`${project.name || 'Video'} Thumbnail`);
    if (initialFrame) {
      if (initialFrame.width > 0 && initialFrame.height > 0) {
        const matched = matchThumbnailDimensionsToFrame(initialFrame.width, initialFrame.height);
        base.preset = matched.preset;
        base.width = matched.width;
        base.height = matched.height;
      }
      if (initialFrame.previewUrl) {
        base.background.mode = 'image';
        base.background.imageSrc = initialFrame.previewUrl;
      }
    }
    return base;
  });
  const [matchFrameRatio, setMatchFrameRatio] = useState(true);
  const [past, setPast] = useState<ThumbnailProject[]>([]);
  const [future, setFuture] = useState<ThumbnailProject[]>([]);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [leftTab, setLeftTab] = useState<LeftTab>(initialFrame ? 'templates' : 'source');
  const [showGuides, setShowGuides] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [fontSearch, setFontSearch] = useState('');
  const [editingLayerNameId, setEditingLayerNameId] = useState<string | null>(null);
  const [renderTick, setRenderTick] = useState(0);

  // Resolution inputs
  const [customWInput, setCustomWInput] = useState(String(thumb.width));
  const [customHInput, setCustomHInput] = useState(String(thumb.height));
  const lockedRatioRef = useRef(thumb.width / Math.max(1, thumb.height));

  // Export panel
  const [exportOpen, setExportOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<ThumbnailExportFormat>('png');
  const [exportQuality, setExportQuality] = useState(92);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const webpOk = useMemo(() => supportsWebpEncode(), []);

  // Source video capture state
  const videoAssets = useMemo(
    () => project.media.filter((m) => m.kind === 'video' && !m.missing && (m.objectUrl || m.proxy?.objectUrl)),
    [project.media]
  );
  const [localVideo, setLocalVideo] = useState<MediaAsset | null>(null);
  const localVideoUrlRef = useRef<string | null>(null);
  const allVideos = useMemo(
    () => (localVideo ? [localVideo, ...videoAssets] : videoAssets),
    [localVideo, videoAssets]
  );
  const [sourceVideoId, setSourceVideoId] = useState<string>(videoAssets[0]?.id || '');
  const activeVideo = allVideos.find((v) => v.id === sourceVideoId) || allVideos[0] || null;
  const [captureTime, setCaptureTime] = useState(initialPlayheadTime);
  const [tsInput, setTsInput] = useState(formatShortTimestamp(initialPlayheadTime));
  const sourceVideoElRef = useRef<HTMLVideoElement>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boundsRef = useRef<ThumbnailLayerBounds[]>([]);
  const dragRef = useRef<{
    layerId: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const imgUploadRef = useRef<HTMLInputElement>(null);
  const bgUploadRef = useRef<HTMLInputElement>(null);
  const videoUploadRef = useRef<HTMLInputElement>(null);
  const openProjInputRef = useRef<HTMLInputElement>(null);

  // Upgrade initialFrame to full resolution data URL asynchronously so exports stay crisp
  useEffect(() => {
    if (!initialFrame?.fullBlob) return;
    let cancelled = false;
    blobToDataUrl(initialFrame.fullBlob)
      .then((dataUrl) => {
        if (cancelled) return;
        setThumb((prev) => ({
          ...prev,
          background: {
            ...prev.background,
            mode: 'image',
            imageSrc: dataUrl,
          },
        }));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [initialFrame]);

  useEffect(() => {
    return () => {
      if (localVideoUrlRef.current) URL.revokeObjectURL(localVideoUrlRef.current);
    };
  }, []);

  useEffect(() => {
    setCustomWInput(String(thumb.width));
    setCustomHInput(String(thumb.height));
  }, [thumb.width, thumb.height]);

  useEffect(() => {
    setTsInput(formatShortTimestamp(captureTime));
    if (sourceVideoElRef.current && Math.abs(sourceVideoElRef.current.currentTime - captureTime) > 0.02) {
      try {
        sourceVideoElRef.current.currentTime = Math.max(0, Math.min(sourceVideoElRef.current.duration || captureTime, captureTime));
      } catch {
        // ignore
      }
    }
  }, [captureTime]);

  const commit = useCallback((updater: (prev: ThumbnailProject) => ThumbnailProject, record = true) => {
    setThumb((prev) => {
      if (record) {
        setPast((p) => [...p.slice(-24), cloneThumb(prev)]);
        setFuture([]);
      }
      return updater(prev);
    });
  }, []);

  const handleUndo = useCallback(() => {
    setPast((p) => {
      if (p.length === 0) return p;
      const prevState = p[p.length - 1];
      setFuture((f) => [cloneThumb(thumb), ...f.slice(0, 24)]);
      setThumb(prevState);
      return p.slice(0, -1);
    });
  }, [thumb]);

  const handleRedo = useCallback(() => {
    setFuture((f) => {
      if (f.length === 0) return f;
      const next = f[0];
      setPast((p) => [...p.slice(-24), cloneThumb(thumb)]);
      setThumb(next);
      return f.slice(1);
    });
  }, [thumb]);

  // Keep preview canvas capped at <= 1280px wide for snappy editing on 4 GB DDR3 PCs
  const previewDims = useMemo(() => {
    const scale = Math.min(1, 1280 / Math.max(thumb.width, thumb.height));
    return {
      width: Math.max(64, Math.round(thumb.width * scale)),
      height: Math.max(64, Math.round(thumb.height * scale)),
    };
  }, [thumb.width, thumb.height]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (canvas.width !== previewDims.width || canvas.height !== previewDims.height) {
      canvas.width = previewDims.width;
      canvas.height = previewDims.height;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    boundsRef.current = renderThumbnailProject(ctx, thumb, previewDims.width, previewDims.height, {
      selectedLayerId,
      showGuides,
      onImageLoaded: () => setRenderTick((t) => t + 1),
    });
  }, [thumb, selectedLayerId, showGuides, previewDims.width, previewDims.height, renderTick]);

  const selectedLayer = useMemo(
    () => thumb.layers.find((l) => l.id === selectedLayerId) || null,
    [thumb.layers, selectedLayerId]
  );

  const dimValidation = useMemo(
    () => validateThumbnailDims(customWInput, customHInput),
    [customWInput, customHInput]
  );

  const fonts = useMemo(() => {
    const q = fontSearch.trim().toLowerCase();
    const list = getAllFonts();
    return q ? list.filter((f) => f.family.toLowerCase().includes(q)) : list;
  }, [fontSearch]);

  const updateLayer = useCallback(
    (layerId: string, updater: (l: ThumbnailLayer) => ThumbnailLayer, record = false) => {
      commit((prev) => ({
        ...prev,
        layers: prev.layers.map((l) => (l.id === layerId ? updater(l) : l)),
      }), record);
    },
    [commit]
  );

  const addTextLayer = (preset: 'plain' | 'poster' | 'subtitle' = 'plain') => {
    const isPoster = preset === 'poster';
    const isSub = preset === 'subtitle';
    const layer: ThumbnailTextLayer = {
      id: uid('tl'),
      name: isPoster
        ? `Poster ${thumb.layers.filter((l) => l.kind === 'text').length + 1}`
        : `Text ${thumb.layers.filter((l) => l.kind === 'text').length + 1}`,
      kind: 'text',
      visible: true,
      locked: false,
      opacity: 1,
      x: 0,
      y: isSub ? 32 : 0,
      scale: 1,
      rotation: 0,
      flipH: false,
      flipV: false,
      shadow: defaultThumbnailShadow(!isPoster),
      text: isPoster ? 'POSTER HEADLINE' : isSub ? 'Subtitle Line' : 'New Text',
      fontFamily: isPoster ? 'Bebas Neue' : 'Plus Jakarta Sans',
      fontSize: isPoster ? 92 : isSub ? 56 : 84,
      fontWeight: 700,
      fontStyle: 'normal',
      align: 'center',
      letterSpacing: isPoster ? 2 : 0,
      lineHeight: 1.06,
      textTransform: isPoster ? 'uppercase' : 'none',
      color: '#ffffff',
      fillMode: 'solid',
      gradientStart: '#ffffff',
      gradientEnd: '#a855f7',
      gradientAngle: 90,
      strokeEnabled: !isPoster,
      strokeColor: '#000000',
      strokeWidth: isSub ? 4 : 6,
      backgroundEnabled: isPoster,
      backgroundColor: '#1e1b4b',
      backgroundOpacity: 0.92,
      backgroundPaddingX: isPoster ? 0.65 : 0.4,
      backgroundPaddingY: isPoster ? 0.32 : 0.18,
      backgroundRadius: isPoster ? 18 : 10,
      backgroundMode: isPoster ? 'poster' : 'box',
      backgroundFillMode: isPoster ? 'gradient' : 'solid',
      backgroundGradientStart: '#1e1b4b',
      backgroundGradientEnd: '#7c3aed',
      backgroundGradientAngle: 135,
      backgroundAccentColor: '#ec4899',
      backgroundShadow: isPoster,
      backgroundBorderColor: '#a78bfa',
      backgroundBorderWidth: 0,
      backgroundMinWidthPct: isPoster ? 64 : 0,
      glowEnabled: false,
      glowColor: '#a855f7',
      glowBlur: 20,
    };
    commit((prev) => ({ ...prev, layers: [...prev.layers, layer] }));
    setSelectedLayerId(layer.id);
    setLeftTab('layers');
  };

  const addShapeLayer = (shape: ThumbnailShapeKind) => {
    const layer: ThumbnailShapeLayer = {
      id: uid('ts'),
      name: shape.charAt(0).toUpperCase() + shape.slice(1),
      kind: 'shape',
      visible: true,
      locked: false,
      opacity: 1,
      x: 0,
      y: 0,
      scale: 1,
      rotation: 0,
      flipH: false,
      flipV: false,
      shadow: defaultThumbnailShadow(true),
      shape,
      widthPct: shape === 'line' ? 35 : shape === 'circle' ? 20 : 28,
      heightPct: shape === 'line' ? 2 : shape === 'circle' ? 32 : shape === 'badge' ? 12 : 18,
      fillMode: 'solid',
      fillColor: '#7c3aed',
      gradientStart: '#7c3aed',
      gradientEnd: '#ec4899',
      gradientAngle: 135,
      strokeEnabled: shape === 'line',
      strokeColor: '#ffffff',
      strokeWidth: 6,
      cornerRadius: shape === 'rounded' ? 16 : 0,
    };
    commit((prev) => ({ ...prev, layers: [...prev.layers, layer] }));
    setSelectedLayerId(layer.id);
    setLeftTab('layers');
  };

  const addImageSrcLayer = (src: string, name: string, natW: number, natH: number, meta?: { timestamp?: number; mediaName?: string }) => {
    const layer: ThumbnailImageLayer = {
      id: uid('ti'),
      name,
      kind: 'image',
      visible: true,
      locked: false,
      opacity: 1,
      x: 0,
      y: 0,
      scale: 1,
      rotation: 0,
      flipH: false,
      flipV: false,
      shadow: defaultThumbnailShadow(false),
      src,
      naturalWidth: natW,
      naturalHeight: natH,
      fit: 'fit',
      crop: defaultThumbnailCrop(),
      border: defaultThumbnailBorder(),
      adjustments: defaultThumbnailAdjustments(),
      sourceTimestamp: meta?.timestamp,
      sourceMediaName: meta?.mediaName,
    };
    commit((prev) => ({ ...prev, layers: [...prev.layers, layer] }));
    setSelectedLayerId(layer.id);
  };

  const applyFrameToBackground = async (frame: CapturedFrameItem, asLayer = false) => {
    const dataUrl = frame.fullBlob ? await blobToDataUrl(frame.fullBlob).catch(() => frame.previewUrl) : frame.previewUrl;
    if (asLayer) {
      addImageSrcLayer(dataUrl, frame.label, frame.width, frame.height, {
        timestamp: frame.timestamp,
        mediaName: frame.sourceName,
      });
      setStatusMsg('Added captured frame as layer.');
    } else {
      let ratioMsg = '';
      commit((prev) => {
        if (matchFrameRatio && frame.width > 0 && frame.height > 0) {
          const matched = matchThumbnailDimensionsToFrame(frame.width, frame.height);
          lockedRatioRef.current = matched.width / Math.max(1, matched.height);
          ratioMsg = ` (${matched.width}×${matched.height})`;
          return {
            ...prev,
            preset: matched.preset,
            width: matched.width,
            height: matched.height,
            background: { ...prev.background, mode: 'image', imageSrc: dataUrl },
          };
        }
        return {
          ...prev,
          background: { ...prev.background, mode: 'image', imageSrc: dataUrl },
        };
      });
      setStatusMsg(`Applied frame as thumbnail background${ratioMsg}.`);
    }
  };

  const captureFromVideoSource = async (asLayer: boolean) => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = activeVideo
        ? await extractOriginalVideoFrame(activeVideo, captureTime, {
            format: 'png',
            quality: 95,
            preserveOriginal: true,
          })
        : await extractCompositeProjectFrame(project, captureTime, {
            format: 'png',
            quality: 95,
            preserveOriginal: true,
          }, 720);

      const item: CapturedFrameItem = {
        id: uid('frm'),
        label: `${activeVideo?.name || project.name} @ ${formatShortTimestamp(res.actualTimestamp)}`,
        sourceName: activeVideo?.name || project.name,
        sourceMediaId: activeVideo?.id,
        timestamp: res.actualTimestamp,
        width: res.width,
        height: res.height,
        previewUrl: res.previewUrl,
        fullBlob: res.blob,
        fileSize: res.blob.size,
        capturedAt: new Date().toISOString(),
        sourceMode: activeVideo ? 'original' : 'composite',
      };
      onRecordCapturedFrame(item);
      await applyFrameToBackground(item, asLayer);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Frame capture failed.');
    } finally {
      setBusy(false);
    }
  };

  const applyPreset = (preset: ThumbnailResolutionPreset) => {
    if (preset === 'custom') {
      commit((prev) => ({ ...prev, preset: 'custom' }));
      return;
    }
    const p = THUMBNAIL_PRESETS[preset];
    lockedRatioRef.current = p.width / p.height;
    commit((prev) => ({ ...prev, preset, width: p.width, height: p.height }));
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const py = ((e.clientY - rect.top) / rect.height) * canvas.height;
    const hit = hitTestThumbnailBounds(px, py, boundsRef.current);
    if (!hit) {
      setSelectedLayerId(null);
      return;
    }
    const layer = thumb.layers.find((l) => l.id === hit.layerId);
    setSelectedLayerId(hit.layerId);
    if (!layer || layer.locked) return;
    setPast((p) => [...p.slice(-24), cloneThumb(thumb)]);
    setFuture([]);
    dragRef.current = {
      layerId: layer.id,
      startX: e.clientX,
      startY: e.clientY,
      origX: layer.x,
      origY: layer.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    const canvas = canvasRef.current;
    if (!drag || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dxPct = ((e.clientX - drag.startX) / rect.width) * 100;
    const dyPct = ((e.clientY - drag.startY) / rect.height) * 100;
    setThumb((prev) => ({
      ...prev,
      layers: prev.layers.map((l) =>
        l.id === drag.layerId
          ? {
              ...l,
              x: Number((drag.origX + dxPct).toFixed(2)),
              y: Number((drag.origY + dyPct).toFixed(2)),
            }
          : l
      ),
    }));
  };

  const handleCanvasPointerUp = () => {
    dragRef.current = null;
  };

  const handleExportThumbnail = async () => {
    if (!dimValidation.valid) {
      setErrorMsg(dimValidation.error || 'Fix thumbnail dimensions first.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const result = await exportThumbnailToBlob(thumb, exportFormat, exportQuality);
      const slug =
        (thumb.name || 'thumbnail')
          .toLowerCase()
          .replace(/[^a-z0-9-_]+/g, '-')
          .replace(/^-+|-+$/g, '') || 'thumbnail';
      const filename = `${slug}_${result.width}x${result.height}.${result.ext}`;
      const saved = await saveThumbnailImageFile(result.blob, filename, exportFormat);
      if (saved) {
        setStatusMsg(`Exported ${result.width} × ${result.height} ${result.ext.toUpperCase()} (${formatFileSize(result.blob.size)})`);
        setExportOpen(false);
        onAddThumbnailToLibrary?.(result.blob, filename, result.width, result.height);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Thumbnail export failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProject = async () => {
    try {
      const saved = await saveThumbnailProjectFile(thumb);
      if (saved) setStatusMsg('Saved editable .cinethumb project.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save project.');
    }
  };

  const handleOpenProject = async () => {
    if (isTauriDesktop()) {
      try {
        const loaded = await openThumbnailProjectFile();
        if (loaded) {
          setThumb(loaded);
          setSelectedLayerId(null);
          setStatusMsg(`Opened "${loaded.name}"`);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Could not open project.');
      }
      return;
    }
    openProjInputRef.current?.click();
  };

  const reorderLayer = (id: string, dir: -1 | 1) => {
    commit((prev) => {
      const idx = prev.layers.findIndex((l) => l.id === id);
      const nextIdx = idx + dir;
      if (idx < 0 || nextIdx < 0 || nextIdx >= prev.layers.length) return prev;
      const arr = [...prev.layers];
      const [item] = arr.splice(idx, 1);
      arr.splice(nextIdx, 0, item);
      return { ...prev, layers: arr };
    });
  };

  const duplicateLayer = (id: string) => {
    commit((prev) => {
      const src = prev.layers.find((l) => l.id === id);
      if (!src) return prev;
      const copy: ThumbnailLayer = {
        ...(JSON.parse(JSON.stringify(src)) as ThumbnailLayer),
        id: uid(src.kind === 'text' ? 'tl' : src.kind === 'image' ? 'ti' : 'ts'),
        name: `${src.name} Copy`,
        x: src.x + 3,
        y: src.y + 3,
      };
      setSelectedLayerId(copy.id);
      return { ...prev, layers: [...prev.layers, copy] };
    });
  };

  const deleteLayer = (id: string) => {
    commit((prev) => ({ ...prev, layers: prev.layers.filter((l) => l.id !== id) }));
    if (selectedLayerId === id) setSelectedLayerId(null);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-2.5">
      <div className="w-full max-w-[1380px] h-[94vh] rounded-xl bg-[#12111d] border border-[#2b2742] shadow-2xl flex flex-col overflow-hidden">
        {/* Hidden file inputs */}
        <input
          ref={imgUploadRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            const url = await fileToDataUrl(f);
            const probe = new Image();
            probe.onload = () => addImageSrcLayer(url, f.name, probe.naturalWidth, probe.naturalHeight);
            probe.src = url;
          }}
        />
        <input
          ref={bgUploadRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            const url = await fileToDataUrl(f);
            commit((prev) => ({
              ...prev,
              background: { ...prev.background, mode: 'image', imageSrc: url },
            }));
          }}
        />
        <input
          ref={videoUploadRef}
          type="file"
          accept="video/*,.mp4,.webm,.mov,.mkv"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            if (localVideoUrlRef.current) URL.revokeObjectURL(localVideoUrlRef.current);
            const url = URL.createObjectURL(f);
            localVideoUrlRef.current = url;
            const v = document.createElement('video');
            v.preload = 'metadata';
            v.src = url;
            v.onloadedmetadata = () => {
              const asset: MediaAsset = {
                id: uid('thv'),
                name: f.name,
                kind: 'video',
                fileSize: f.size,
                mimeType: f.type || 'video/mp4',
                duration: Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 5,
                width: v.videoWidth || 1280,
                height: v.videoHeight || 720,
                hasAudio: true,
                folderId: null,
                objectUrl: url,
                missing: false,
              };
              setLocalVideo(asset);
              setSourceVideoId(asset.id);
              setCaptureTime(0);
            };
          }}
        />
        <input
          ref={openProjInputRef}
          type="file"
          accept=".cinethumb,.json,application/json"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            try {
              const parsed = parseThumbnailProjectJson(await f.text());
              setThumb(parsed);
              setSelectedLayerId(null);
              setStatusMsg(`Opened "${parsed.name}"`);
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : 'Invalid .cinethumb file.');
            }
          }}
        />

        {/* Top Studio Bar */}
        <header className="h-12 shrink-0 px-3 bg-[#171528] border-b border-[#27233d] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <LayoutTemplate className="w-4 h-4 text-[#a78bfa] shrink-0" />
            <input
              value={thumb.name}
              onChange={(e) => commit((prev) => ({ ...prev, name: e.target.value }), false)}
              aria-label="Thumbnail project name"
              className="bg-transparent hover:bg-[#221f36] focus:bg-[#1a1829] border border-transparent focus:border-[#8b5cf6] rounded px-1.5 py-0.5 text-[13px] font-semibold text-white outline-none w-44 truncate"
            />
            <select
              value={thumb.preset}
              onChange={(e) => applyPreset(e.target.value as ThumbnailResolutionPreset)}
              aria-label="Thumbnail resolution preset"
              className="bg-[#1d1b2d] border border-[#302c49] rounded px-2 py-1 text-[11px] text-white outline-none"
            >
              <option value="youtube">YouTube (1280×720)</option>
              <option value="fullhd">Full HD (1920×1080)</option>
              <option value="square">Square (1080×1080)</option>
              <option value="portrait45">Portrait 4:5 (1080×1350)</option>
              <option value="vertical">Vertical (1080×1920)</option>
              <option value="custom">Custom ({thumb.width}×{thumb.height})</option>
            </select>
            {thumb.preset === 'custom' && (
              <div className="flex items-center gap-1 text-[11px]">
                <input
                  type="number"
                  value={customWInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCustomWInput(val);
                    const w = Number(val);
                    if (Number.isInteger(w) && w >= 64 && w <= 7680) {
                      const nextH = thumb.lockAspect
                        ? Math.max(64, Math.min(4320, Math.round(w / lockedRatioRef.current)))
                        : thumb.height;
                      if (thumb.lockAspect) setCustomHInput(String(nextH));
                      commit((prev) => ({ ...prev, width: w, height: nextH }), false);
                    }
                  }}
                  className="w-16 bg-[#1a1829] border border-[#2d2945] rounded px-1.5 py-0.5 font-mono text-white"
                  aria-label="Custom width"
                />
                <span className="text-[#7c759e]">×</span>
                <input
                  type="number"
                  value={customHInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCustomHInput(val);
                    const h = Number(val);
                    if (Number.isInteger(h) && h >= 64 && h <= 4320) {
                      const nextW = thumb.lockAspect
                        ? Math.max(64, Math.min(7680, Math.round(h * lockedRatioRef.current)))
                        : thumb.width;
                      if (thumb.lockAspect) setCustomWInput(String(nextW));
                      commit((prev) => ({ ...prev, width: nextW, height: h }), false);
                    }
                  }}
                  className="w-16 bg-[#1a1829] border border-[#2d2945] rounded px-1.5 py-0.5 font-mono text-white"
                  aria-label="Custom height"
                />
                <button
                  onClick={() => {
                    if (thumb.width > 0 && thumb.height > 0) lockedRatioRef.current = thumb.width / thumb.height;
                    commit((prev) => ({ ...prev, lockAspect: !prev.lockAspect }), false);
                  }}
                  title={thumb.lockAspect ? 'Unlock aspect ratio' : 'Lock aspect ratio'}
                  className="p-1 rounded bg-[#1d1b2d] border border-[#302c49] text-[#c4b5fd]"
                >
                  {thumb.lockAspect ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 relative">
            <button onClick={handleUndo} disabled={past.length === 0} title="Undo" className="p-1.5 rounded text-[#cfc9e8] hover:text-white hover:bg-[#232037] disabled:opacity-30">
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button onClick={handleRedo} disabled={future.length === 0} title="Redo" className="p-1.5 rounded text-[#cfc9e8] hover:text-white hover:bg-[#232037] disabled:opacity-30">
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            <button onClick={() => void handleOpenProject()} title="Open .cinethumb project" className="flex items-center gap-1 px-2 py-1 rounded bg-[#1d1b2d] hover:bg-[#2a2640] border border-[#302c49] text-[11px] text-[#e4e0f5]">
              <FolderOpen className="w-3 h-3" />
              <span className="hidden md:inline">Open</span>
            </button>
            <button onClick={() => void handleSaveProject()} title="Save editable .cinethumb project" className="flex items-center gap-1 px-2 py-1 rounded bg-[#1d1b2d] hover:bg-[#2a2640] border border-[#302c49] text-[11px] text-[#e4e0f5]">
              <Save className="w-3 h-3" />
              <span className="hidden md:inline">Save Project</span>
            </button>
            <button
              onClick={() => setExportOpen((v) => !v)}
              className="flex items-center gap-1.5 px-3 py-1 rounded-md bg-gradient-to-r from-[#7c3aed] to-[#9333ea] hover:from-[#8b5cf6] hover:to-[#a855f7] text-[11px] font-semibold text-white"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export</span>
            </button>
            <button onClick={onClose} aria-label="Close Thumbnail Maker" className="p-1.5 rounded text-[#8e87b0] hover:text-white hover:bg-[#232037]">
              <X className="w-4 h-4" />
            </button>

            {exportOpen && (
              <div className="absolute right-0 top-full mt-2 w-64 rounded-lg bg-[#151324] border border-[#322d4f] shadow-2xl p-3 z-40 space-y-2.5 text-[11px]">
                <div className="font-semibold text-white">Export Thumbnail</div>
                <div className="grid grid-cols-4 gap-1">
                  {(['png', 'jpeg', 'webp', 'bmp'] as ThumbnailExportFormat[]).map((f) => (
                    <button
                      key={f}
                      disabled={f === 'webp' && !webpOk}
                      onClick={() => setExportFormat(f)}
                      className={`py-1 rounded font-semibold uppercase border disabled:opacity-30 ${
                        exportFormat === f
                          ? 'bg-[#7c3aed] border-[#9333ea] text-white'
                          : 'bg-[#1c1a2c] border-[#2d2945] text-[#cfc9e8]'
                      }`}
                    >
                      {f === 'jpeg' ? 'JPG' : f}
                    </button>
                  ))}
                </div>
                {(exportFormat === 'jpeg' || exportFormat === 'webp') && (
                  <label className="space-y-1 block">
                    <div className="flex justify-between text-[#9e96c2]">
                      <span>Quality</span>
                      <span className="font-mono text-white">{exportQuality}%</span>
                    </div>
                    <input type="range" min={10} max={100} value={exportQuality} onChange={(e) => setExportQuality(Number(e.target.value))} className="w-full studio-slider" />
                  </label>
                )}
                <div className="text-[10px] font-mono text-[#9e96c2]">
                  Output: {thumb.width} × {thumb.height} px
                </div>
                {!dimValidation.valid && (
                  <div className="text-[10px] text-[#fda4af]">{dimValidation.error}</div>
                )}
                <button
                  disabled={busy || !dimValidation.valid}
                  onClick={() => void handleExportThumbnail()}
                  className="w-full py-1.5 rounded bg-[#7c3aed] hover:bg-[#8b5cf6] disabled:opacity-40 font-semibold text-white"
                >
                  {busy ? 'Exporting...' : `Export ${exportFormat.toUpperCase()}`}
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Body */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left Panel */}
          <aside className="w-[260px] shrink-0 bg-[#141320] border-r border-[#252238] flex flex-col overflow-hidden">
            <div className="grid grid-cols-4 border-b border-[#252238] text-[10px] font-semibold">
              {([
                { id: 'source', label: 'Source', icon: Film },
                { id: 'templates', label: 'Templates', icon: LayoutTemplate },
                { id: 'add', label: 'Add', icon: Shapes },
                { id: 'layers', label: 'Layers', icon: Layers },
              ] as const).map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    onClick={() => setLeftTab(t.id)}
                    className={`py-2 flex flex-col items-center gap-0.5 transition-colors ${
                      leftTab === t.id ? 'bg-[#211d38] text-[#ddd6fe] border-b-2 border-[#8b5cf6]' : 'text-[#8e87b0] hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 space-y-3 text-[11px]">
              {leftTab === 'source' && (
                <>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button onClick={() => videoUploadRef.current?.click()} className="flex items-center justify-center gap-1 py-1.5 rounded bg-[#232037] hover:bg-[#2f2b49] border border-[#353054] text-white">
                      <Upload className="w-3 h-3 text-[#a78bfa]" />
                      <span>Video</span>
                    </button>
                    <button onClick={() => bgUploadRef.current?.click()} className="flex items-center justify-center gap-1 py-1.5 rounded bg-[#232037] hover:bg-[#2f2b49] border border-[#353054] text-white">
                      <ImageIcon className="w-3 h-3 text-[#a78bfa]" />
                      <span>Bg Image</span>
                    </button>
                  </div>

                  {allVideos.length > 0 && (
                    <div className="space-y-2 pt-2 border-t border-[#252238]">
                      <select
                        value={sourceVideoId}
                        onChange={(e) => {
                          setSourceVideoId(e.target.value);
                          setCaptureTime(0);
                        }}
                        className="w-full bg-[#1a1829] border border-[#2d2945] rounded px-2 py-1 text-white outline-none"
                      >
                        {allVideos.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                      </select>
                      {activeVideo?.objectUrl && (
                        <video
                          ref={sourceVideoElRef}
                          src={activeVideo.objectUrl}
                          muted
                          playsInline
                          preload="metadata"
                          className="w-full aspect-video bg-black rounded border border-[#2d2945] object-contain"
                        />
                      )}
                      <input
                        type="range"
                        min={0}
                        max={Math.max(0.1, activeVideo?.duration || 1)}
                        step={1 / (project.settings.fps || 30)}
                        value={Math.min(captureTime, activeVideo?.duration || 1)}
                        onChange={(e) => setCaptureTime(parseFloat(e.target.value))}
                        className="w-full studio-slider"
                      />
                      <div className="flex items-center gap-1">
                        <button onClick={() => setCaptureTime((t) => Math.max(0, t - 1 / 30))} className="p-1 rounded bg-[#1b192b] hover:bg-[#28243d] text-[#cfc9e8]">
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <input
                          value={tsInput}
                          onChange={(e) => setTsInput(e.target.value)}
                          onBlur={() => {
                            const p = parsePreciseTimestamp(tsInput);
                            if (p !== null) setCaptureTime(Math.min(activeVideo?.duration || p, p));
                          }}
                          className="flex-1 min-w-0 bg-[#1a1829] border border-[#2d2945] rounded px-1.5 py-0.5 font-mono text-center text-white"
                        />
                        <button onClick={() => setCaptureTime((t) => Math.min(activeVideo?.duration || 0, t + 1 / 30))} className="p-1 rounded bg-[#1b192b] hover:bg-[#28243d] text-[#cfc9e8]">
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label className="flex items-center justify-between text-[10px] text-[#b8b3d4] cursor-pointer px-0.5">
                      <span>Match Frame Aspect Ratio (9:16, 1:1...)</span>
                      <input
                        type="checkbox"
                        checked={matchFrameRatio}
                        onChange={(e) => setMatchFrameRatio(e.target.checked)}
                        className="accent-[#7c3aed]"
                      />
                    </label>
                    <button
                      disabled={busy || (allVideos.length === 0 && project.clips.length === 0)}
                      onClick={() => void captureFromVideoSource(false)}
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded bg-[#7c3aed] hover:bg-[#8b5cf6] disabled:opacity-40 font-semibold text-white"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>Capture Frame as Background</span>
                    </button>
                    <button
                      disabled={busy || (allVideos.length === 0 && project.clips.length === 0)}
                      onClick={() => void captureFromVideoSource(true)}
                      className="w-full py-1.5 rounded bg-[#232037] hover:bg-[#2f2b49] border border-[#353054] disabled:opacity-40 text-[#e4e0f5]"
                    >
                      Capture as Image Layer
                    </button>
                  </div>

                  {capturedFrames.length > 0 && (
                    <div className="pt-2 border-t border-[#252238] space-y-1.5">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-[#8e87b0]">
                        Recent Captured Frames
                      </span>
                      <div className="grid grid-cols-2 gap-1.5">
                        {capturedFrames.map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => void applyFrameToBackground(f, false)}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              void applyFrameToBackground(f, true);
                            }}
                            title="Click: set background · Right-click: add as layer"
                            className="relative aspect-video rounded overflow-hidden border border-[#2d2945] hover:border-[#a855f7] group"
                          >
                            <img src={f.previewUrl} alt={f.label} className="w-full h-full object-cover" />
                            <span className="absolute bottom-0 inset-x-0 bg-black/70 text-[9px] font-mono text-white text-center">
                              {formatShortTimestamp(f.timestamp)}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}

              {leftTab === 'templates' && (
                <div className="space-y-2">
                  <p className="text-[10px] text-[#8d86b0]">
                    Editable templates keep your captured frame and create real customizable layers.
                  </p>
                  <div className="grid grid-cols-1 gap-2">
                    {THUMBNAIL_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => {
                          commit((prev) => ({ ...prev, ...tpl.build(prev) }));
                          setSelectedLayerId(null);
                          setStatusMsg(`Applied "${tpl.name}" template.`);
                        }}
                        className="text-left rounded-lg overflow-hidden border border-[#2b2742] hover:border-[#8b5cf6] transition-colors"
                      >
                        <div
                          className="h-14 px-3 flex items-center justify-between"
                          style={{ background: tpl.previewBg }}
                        >
                          <span className="text-[12px] font-bold text-white drop-shadow">{tpl.name}</span>
                          <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-black/45 text-white/90">
                            {tpl.category}
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {leftTab === 'add' && (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[#8e87b0]">
                      Typography Studio
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        onClick={() => addTextLayer('plain')}
                        className="flex items-center justify-center gap-1.5 py-2 rounded-md bg-[#7c3aed] hover:bg-[#8b5cf6] text-[11px] font-semibold text-white"
                      >
                        <Type className="w-3.5 h-3.5" />
                        <span>+ New Text</span>
                      </button>
                      <button
                        onClick={() => addTextLayer('poster')}
                        className="flex items-center justify-center gap-1.5 py-2 rounded-md bg-[#231a3d] hover:bg-[#312456] border border-[#7c3aed]/60 text-[11px] font-semibold text-[#ede9fe]"
                      >
                        <Type className="w-3.5 h-3.5 text-[#f472b6]" />
                        <span>Poster Card</span>
                      </button>
                    </div>
                    <button
                      onClick={() => addTextLayer('subtitle')}
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-md bg-[#1b192b] hover:bg-[#28243d] border border-[#2d2945] text-[11px] text-[#e4e0f5]"
                    >
                      <Type className="w-3 h-3 text-[#a78bfa]" />
                      <span>Add Subtitle Line</span>
                    </button>
                  </div>
                  <button
                    onClick={() => imgUploadRef.current?.click()}
                    className="w-full flex items-center justify-center gap-2 py-2 rounded-md bg-[#232037] hover:bg-[#2f2b49] border border-[#353054] text-[12px] font-medium text-white"
                  >
                    <ImageIcon className="w-4 h-4 text-[#a78bfa]" />
                    <span>Add Image Layer</span>
                  </button>
                  <div className="pt-2 border-t border-[#252238] space-y-1.5">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[#8e87b0]">Shapes</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {SHAPE_OPTIONS.map((sh) => (
                        <button
                          key={sh.id}
                          onClick={() => addShapeLayer(sh.id)}
                          className="py-1.5 px-2 rounded bg-[#1b192b] hover:bg-[#28243d] border border-[#2d2945] text-[#e4e0f5]"
                        >
                          {sh.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {leftTab === 'layers' && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[#8e87b0]">
                      Layers ({thumb.layers.length})
                    </span>
                    <button onClick={() => setSelectedLayerId(null)} className="text-[10px] text-[#c4b5fd] hover:text-white">
                      Edit Background
                    </button>
                  </div>
                  {thumb.layers.length === 0 && (
                    <p className="text-[11px] text-[#7c759e] py-4 text-center">No layers yet. Add text, shapes, or pick a template.</p>
                  )}
                  {[...thumb.layers].reverse().map((layer, revIdx) => {
                    const realIdx = thumb.layers.length - 1 - revIdx;
                    const active = selectedLayerId === layer.id;
                    return (
                      <div
                        key={layer.id}
                        onClick={() => setSelectedLayerId(layer.id)}
                        className={`p-2 rounded-md border flex items-center gap-1.5 cursor-pointer ${
                          active ? 'bg-[#251f42] border-[#8b5cf6]' : 'bg-[#191728] border-[#26233a] hover:border-[#3c365c]'
                        }`}
                      >
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            updateLayer(layer.id, (l) => ({ ...l, visible: !l.visible }), true);
                          }}
                          title="Hide/Show"
                          className="text-[#9e96c2] hover:text-white"
                        >
                          {layer.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 opacity-50" />}
                        </button>
                        {editingLayerNameId === layer.id ? (
                          <input
                            autoFocus
                            defaultValue={layer.name}
                            onClick={(e) => e.stopPropagation()}
                            onBlur={(e) => {
                              updateLayer(layer.id, (l) => ({ ...l, name: e.target.value.trim() || l.name }), true);
                              setEditingLayerNameId(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                            }}
                            className="flex-1 min-w-0 bg-[#100f1a] border border-[#8b5cf6] rounded px-1 text-white outline-none"
                          />
                        ) : (
                          <span
                            onDoubleClick={() => setEditingLayerNameId(layer.id)}
                            className="flex-1 min-w-0 truncate text-[#f0eef9]"
                            title="Double-click to rename"
                          >
                            {layer.name}
                          </span>
                        )}
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            updateLayer(layer.id, (l) => ({ ...l, locked: !l.locked }), true);
                          }}
                          title="Lock/Unlock"
                          className="text-[#8e87b0] hover:text-white"
                        >
                          {layer.locked ? <Lock className="w-3 h-3 text-[#fbbf24]" /> : <Unlock className="w-3 h-3" />}
                        </button>
                        <button disabled={realIdx === thumb.layers.length - 1} onClick={(e) => { e.stopPropagation(); reorderLayer(layer.id, 1); }} className="text-[#8e87b0] hover:text-white disabled:opacity-25" title="Move up">
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button disabled={realIdx === 0} onClick={(e) => { e.stopPropagation(); reorderLayer(layer.id, -1); }} className="text-[#8e87b0] hover:text-white disabled:opacity-25" title="Move down">
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button onClick={(e) => { e.stopPropagation(); duplicateLayer(layer.id); }} className="text-[#8e87b0] hover:text-white" title="Duplicate">
                          <Copy className="w-3 h-3" />
                        </button>
                        <button onClick={(e) => { e.stopPropagation(); deleteLayer(layer.id); }} className="text-[#8e87b0] hover:text-[#f43f5e]" title="Delete">
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>

          {/* Center Interactive Canvas */}
          <main className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#0c0b14]">
            <div className="flex-1 min-h-0 overflow-auto flex items-center justify-center p-6">
              <div
                style={{
                  transform: `scale(${zoom})`,
                  transformOrigin: 'center center',
                  aspectRatio: `${thumb.width} / ${thumb.height}`,
                }}
                className="relative max-w-full max-h-full shadow-2xl border border-[#2d2945] rounded-sm overflow-hidden bg-black"
              >
                <canvas
                  ref={canvasRef}
                  onPointerDown={handleCanvasPointerDown}
                  onPointerMove={handleCanvasPointerMove}
                  onPointerUp={handleCanvasPointerUp}
                  className="block w-full h-full cursor-move"
                />
              </div>
            </div>

            <div className="h-9 shrink-0 px-4 bg-[#12111d] border-t border-[#221f34] flex items-center justify-between text-[11px] text-[#9e96c2]">
              <div className="flex items-center gap-3 font-mono tabular-nums">
                <span>{thumb.width} × {thumb.height} px</span>
                <button onClick={() => setShowGuides((v) => !v)} className={`flex items-center gap-1 px-1.5 py-0.5 rounded ${showGuides ? 'bg-[#2b224a] text-[#ddd6fe]' : 'hover:text-white'}`}>
                  <Grid3X3 className="w-3 h-3" />
                  <span>Guides</span>
                </button>
              </div>
              <div className="flex items-center gap-2">
                {statusMsg && (
                  <span className="text-[#6ee7b7] flex items-center gap-1 max-w-[260px] truncate">
                    <CheckCircle2 className="w-3 h-3 shrink-0" />
                    {statusMsg}
                  </span>
                )}
                {errorMsg && (
                  <span className="text-[#fda4af] flex items-center gap-1 max-w-[260px] truncate">
                    <AlertCircle className="w-3 h-3 shrink-0" />
                    {errorMsg}
                  </span>
                )}
                <button onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.15).toFixed(2))))} className="p-1 hover:text-white" aria-label="Zoom out"><ZoomOut className="w-3.5 h-3.5" /></button>
                <span className="font-mono w-10 text-center">{Math.round(zoom * 100)}%</span>
                <button onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.15).toFixed(2))))} className="p-1 hover:text-white" aria-label="Zoom in"><ZoomIn className="w-3.5 h-3.5" /></button>
                <button onClick={() => setZoom(1)} className="text-[10px] hover:text-white">Reset</button>
              </div>
            </div>
          </main>

          {/* Right Inspector */}
          <aside className="w-[290px] shrink-0 bg-[#141320] border-l border-[#252238] overflow-y-auto overscroll-contain p-3.5 space-y-3.5 text-[11px]">
            {!selectedLayer ? (
              <div className="space-y-3">
                <div className="font-semibold text-white text-[12px]">Canvas & Background</div>
                <div className="grid grid-cols-3 gap-1">
                  {(['solid', 'gradient', 'image'] as const).map((m) => (
                    <button
                      key={m}
                      onClick={() => commit((prev) => ({ ...prev, background: { ...prev.background, mode: m } }))}
                      className={`py-1 rounded capitalize border ${
                        thumb.background.mode === m ? 'bg-[#7c3aed] border-[#9333ea] text-white' : 'bg-[#1b192b] border-[#2d2945] text-[#cfc9e8]'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
                {thumb.background.mode === 'solid' && (
                  <label className="flex items-center justify-between">
                    <span className="text-[#9e96c2]">Color</span>
                    <input type="color" value={thumb.background.color} onChange={(e) => commit((p) => ({ ...p, background: { ...p.background, color: e.target.value } }), false)} />
                  </label>
                )}
                {thumb.background.mode === 'gradient' && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[#9e96c2]">Start / End</span>
                      <div className="flex gap-1.5">
                        <input type="color" value={thumb.background.gradientStart} onChange={(e) => commit((p) => ({ ...p, background: { ...p.background, gradientStart: e.target.value } }), false)} />
                        <input type="color" value={thumb.background.gradientEnd} onChange={(e) => commit((p) => ({ ...p, background: { ...p.background, gradientEnd: e.target.value } }), false)} />
                      </div>
                    </div>
                    <SliderRow label="Angle" value={thumb.background.gradientAngle} min={0} max={360} unit="°" onChange={(v) => commit((p) => ({ ...p, background: { ...p.background, gradientAngle: v } }), false)} />
                  </div>
                )}
                {thumb.background.mode === 'image' && (
                  <div className="space-y-2">
                    <button onClick={() => bgUploadRef.current?.click()} className="w-full py-1.5 rounded bg-[#232037] hover:bg-[#2f2b49] border border-[#353054] text-white">
                      {thumb.background.imageSrc ? 'Replace Background Image' : 'Choose Background Image'}
                    </button>
                    <div className="grid grid-cols-3 gap-1">
                      {(['fit', 'fill', 'stretch'] as ThumbnailFitMode[]).map((fit) => (
                        <button
                          key={fit}
                          onClick={() => commit((p) => ({ ...p, background: { ...p.background, imageFit: fit } }))}
                          className={`py-1 rounded capitalize border ${thumb.background.imageFit === fit ? 'bg-[#7c3aed] border-[#9333ea] text-white' : 'bg-[#1b192b] border-[#2d2945] text-[#cfc9e8]'}`}
                        >
                          {fit}
                        </button>
                      ))}
                    </div>
                    <SliderRow label="Dim Overlay" value={Math.round(thumb.background.imageDim * 100)} min={0} max={90} unit="%" onChange={(v) => commit((p) => ({ ...p, background: { ...p.background, imageDim: v / 100 } }), false)} />
                    <SliderRow label="BG Blur" value={thumb.background.imageBlur} min={0} max={20} unit="px" onChange={(v) => commit((p) => ({ ...p, background: { ...p.background, imageBlur: v } }), false)} />
                  </div>
                )}
                <AdjustmentsSection
                  value={thumb.background.adjustments}
                  onChange={(next) => commit((p) => ({ ...p, background: { ...p.background, adjustments: next } }), false)}
                />
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white text-[12px] truncate">{selectedLayer.name}</span>
                  <div className="flex gap-1">
                    <button onClick={() => duplicateLayer(selectedLayer.id)} className="p-1 rounded bg-[#1b192b] hover:bg-[#28243d]" title="Duplicate layer"><Copy className="w-3 h-3" /></button>
                    <button onClick={() => updateLayer(selectedLayer.id, (l) => ({ ...l, flipH: !l.flipH }), true)} className="p-1 rounded bg-[#1b192b] hover:bg-[#28243d]" title="Flip Horizontal"><FlipHorizontal className="w-3 h-3" /></button>
                    <button onClick={() => updateLayer(selectedLayer.id, (l) => ({ ...l, flipV: !l.flipV }), true)} className="p-1 rounded bg-[#1b192b] hover:bg-[#28243d]" title="Flip Vertical"><FlipVertical className="w-3 h-3" /></button>
                    <button onClick={() => deleteLayer(selectedLayer.id)} className="p-1 rounded bg-[#2d1822] text-[#fda4af]" title="Delete layer"><Trash2 className="w-3 h-3" /></button>
                  </div>
                </div>

                {/* Common Transform */}
                <div className="space-y-2 pb-3 border-b border-[#252238]">
                  <SliderRow label="Opacity" value={Math.round(selectedLayer.opacity * 100)} min={0} max={100} unit="%" onChange={(v) => updateLayer(selectedLayer.id, (l) => ({ ...l, opacity: v / 100 }))} />
                  <SliderRow label="Scale" value={Math.round(selectedLayer.scale * 100)} min={10} max={400} unit="%" onChange={(v) => updateLayer(selectedLayer.id, (l) => ({ ...l, scale: v / 100 }))} />
                  <SliderRow label="Rotation" value={Math.round(selectedLayer.rotation)} min={-180} max={180} unit="°" onChange={(v) => updateLayer(selectedLayer.id, (l) => ({ ...l, rotation: v }))} />
                  <div className="grid grid-cols-2 gap-2">
                    <SliderRow label="X %" value={Math.round(selectedLayer.x)} min={-60} max={60} onChange={(v) => updateLayer(selectedLayer.id, (l) => ({ ...l, x: v }))} />
                    <SliderRow label="Y %" value={Math.round(selectedLayer.y)} min={-60} max={60} onChange={(v) => updateLayer(selectedLayer.id, (l) => ({ ...l, y: v }))} />
                  </div>
                </div>

                {/* Text Typography Studio controls */}
                {selectedLayer.kind === 'text' && (() => {
                  const tl = selectedLayer as ThumbnailTextLayer;
                  return (
                    <div className="space-y-2.5">
                      <textarea
                        rows={2}
                        value={tl.text}
                        onChange={(e) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), text: e.target.value }))}
                        className="w-full bg-[#1a1829] border border-[#2d2945] focus:border-[#8b5cf6] rounded px-2 py-1.5 text-white outline-none resize-none"
                      />
                      <input
                        value={fontSearch}
                        onChange={(e) => setFontSearch(e.target.value)}
                        placeholder="Search fonts..."
                        className="w-full bg-[#1a1829] border border-[#2d2945] rounded px-2 py-1 text-white placeholder-[#6f6891] outline-none"
                      />
                      <select
                        value={tl.fontFamily}
                        onChange={(e) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), fontFamily: e.target.value }), true)}
                        className="w-full bg-[#1a1829] border border-[#2d2945] rounded px-2 py-1 text-white outline-none"
                      >
                        {fonts.map((f) => (
                          <option key={f.family} value={f.family}>
                            {f.family}
                          </option>
                        ))}
                      </select>
                      <div className="grid grid-cols-2 gap-1.5">
                        <select
                          value={tl.fontWeight}
                          onChange={(e) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), fontWeight: Number(e.target.value) as 400 | 500 | 600 | 700 }), true)}
                          className="bg-[#1a1829] border border-[#2d2945] rounded px-2 py-1 text-white"
                        >
                          <option value={400}>Regular</option>
                          <option value={500}>Medium</option>
                          <option value={600}>Semibold</option>
                          <option value={700}>Bold</option>
                        </select>
                        <div className="grid grid-cols-3 gap-0.5 bg-[#1a1829] border border-[#2d2945] rounded p-0.5">
                          {(['left', 'center', 'right'] as const).map((a) => (
                            <button
                              key={a}
                              onClick={() => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), align: a }), true)}
                              className={`rounded capitalize ${tl.align === a ? 'bg-[#7c3aed] text-white' : 'text-[#9e96c2]'}`}
                            >
                              {a[0].toUpperCase()}
                            </button>
                          ))}
                        </div>
                      </div>
                      <SliderRow label="Font Size" value={Math.round(tl.fontSize)} min={16} max={240} unit="px" onChange={(v) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), fontSize: v }))} />
                      <SliderRow label="Letter Spacing" value={tl.letterSpacing} min={-4} max={24} unit="px" onChange={(v) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), letterSpacing: v }))} />
                      <SliderRow label="Line Height" value={Number((tl.lineHeight || 1.06).toFixed(2))} min={0.8} max={2.2} onChange={(v) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), lineHeight: v }))} />
                      <SliderRow label="Text Curve" value={Math.round(tl.curve ?? 0)} min={-100} max={100} unit="%" onChange={(v) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), curve: v }))} />

                      {/* Quick 9-Point Placement */}
                      <div className="pt-1.5 border-t border-[#252238] space-y-1">
                        <span className="text-[10px] text-[#9e96c2] block">9-Point Placement</span>
                        <div className="grid grid-cols-3 gap-1">
                          {[
                            { label: 'TL', x: -30, y: -34, align: 'left' as const },
                            { label: 'T', x: 0, y: -34, align: 'center' as const },
                            { label: 'TR', x: 30, y: -34, align: 'right' as const },
                            { label: 'L', x: -30, y: 0, align: 'left' as const },
                            { label: 'C', x: 0, y: 0, align: 'center' as const },
                            { label: 'R', x: 30, y: 0, align: 'right' as const },
                            { label: 'BL', x: -30, y: 34, align: 'left' as const },
                            { label: 'B', x: 0, y: 34, align: 'center' as const },
                            { label: 'BR', x: 30, y: 34, align: 'right' as const },
                          ].map((pt) => (
                            <button
                              key={pt.label}
                              type="button"
                              onClick={() =>
                                updateLayer(
                                  tl.id,
                                  (l) => ({
                                    ...(l as ThumbnailTextLayer),
                                    x: pt.x,
                                    y: pt.y,
                                    align: pt.align,
                                  }),
                                  true
                                )
                              }
                              className="py-1 rounded bg-[#1b192b] hover:bg-[#2a2544] border border-[#2d2945] text-[10px] text-[#d4cff0]"
                            >
                              {pt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-1.5 border-t border-[#252238]">
                        <span className="text-[#9e96c2]">Fill Mode</span>
                        <div className="flex gap-1">
                          {(['solid', 'gradient'] as const).map((fm) => (
                            <button key={fm} onClick={() => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), fillMode: fm }), true)} className={`px-2 py-0.5 rounded capitalize border ${tl.fillMode === fm ? 'bg-[#7c3aed] border-[#9333ea] text-white' : 'bg-[#1b192b] border-[#2d2945]'}`}>{fm}</button>
                          ))}
                        </div>
                      </div>
                      {tl.fillMode === 'solid' ? (
                        <label className="flex items-center justify-between">
                          <span className="text-[#9e96c2]">Text Color</span>
                          <input type="color" value={tl.color} onChange={(e) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), color: e.target.value }))} />
                        </label>
                      ) : (
                        <div className="flex items-center justify-between">
                          <span className="text-[#9e96c2]">Gradient Colors</span>
                          <div className="flex gap-1">
                            <input type="color" value={tl.gradientStart} onChange={(e) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), gradientStart: e.target.value }))} />
                            <input type="color" value={tl.gradientEnd} onChange={(e) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), gradientEnd: e.target.value }))} />
                          </div>
                        </div>
                      )}
                      <label className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5"><input type="checkbox" checked={tl.strokeEnabled} onChange={(e) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), strokeEnabled: e.target.checked }), true)} className="accent-[#7c3aed]" /> Outline</span>
                        <input type="color" value={tl.strokeColor} onChange={(e) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), strokeColor: e.target.value }))} />
                      </label>
                      {tl.strokeEnabled && (
                        <SliderRow label="Outline Width" value={tl.strokeWidth} min={1} max={32} unit="px" onChange={(v) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), strokeWidth: v }))} />
                      )}

                      {/* Poster Background / Card Controls */}
                      <div className="pt-2 border-t border-[#252238] space-y-2">
                        <label className="flex items-center justify-between cursor-pointer">
                          <span className="flex items-center gap-1.5 font-medium text-[#e4e0f5]">
                            <input
                              type="checkbox"
                              checked={tl.backgroundEnabled}
                              onChange={(e) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), backgroundEnabled: e.target.checked }), true)}
                              className="accent-[#7c3aed]"
                            />
                            Poster Background
                          </span>
                          {tl.backgroundEnabled && (tl.backgroundFillMode || 'solid') === 'solid' && (
                            <input type="color" value={tl.backgroundColor} onChange={(e) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), backgroundColor: e.target.value }))} />
                          )}
                        </label>
                        {tl.backgroundEnabled && (
                          <div className="space-y-2">
                            <div className="grid grid-cols-4 gap-0.5 bg-[#1a1829] border border-[#2d2945] rounded p-0.5 text-[10px]">
                              {(['box', 'banner', 'pill', 'poster'] as const).map((bm) => (
                                <button
                                  key={bm}
                                  type="button"
                                  onClick={() => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), backgroundMode: bm }), true)}
                                  className={`py-0.5 rounded capitalize ${(tl.backgroundMode || 'box') === bm ? 'bg-[#7c3aed] text-white' : 'text-[#9e96c2]'}`}
                                >
                                  {bm}
                                </button>
                              ))}
                            </div>
                            <div className="flex items-center justify-between">
                              <span className="text-[#9e96c2]">BG Fill</span>
                              <div className="flex gap-1">
                                {(['solid', 'gradient'] as const).map((bfm) => (
                                  <button
                                    key={bfm}
                                    type="button"
                                    onClick={() => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), backgroundFillMode: bfm }), true)}
                                    className={`px-2 py-0.5 rounded capitalize border text-[10px] ${(tl.backgroundFillMode || 'solid') === bfm ? 'bg-[#7c3aed] border-[#9333ea] text-white' : 'bg-[#1b192b] border-[#2d2945] text-[#cfc9e8]'}`}
                                  >
                                    {bfm}
                                  </button>
                                ))}
                              </div>
                            </div>
                            {(tl.backgroundFillMode || 'solid') === 'gradient' && (
                              <>
                                <div className="flex items-center justify-between">
                                  <span className="text-[#9e96c2]">BG Gradient</span>
                                  <div className="flex gap-1">
                                    <input type="color" value={tl.backgroundGradientStart || '#1e1b4b'} onChange={(e) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), backgroundGradientStart: e.target.value }))} />
                                    <input type="color" value={tl.backgroundGradientEnd || '#7c3aed'} onChange={(e) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), backgroundGradientEnd: e.target.value }))} />
                                  </div>
                                </div>
                                <SliderRow label="BG Angle" value={tl.backgroundGradientAngle ?? 135} min={0} max={360} unit="°" onChange={(v) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), backgroundGradientAngle: v }))} />
                              </>
                            )}
                            {(tl.backgroundMode || 'box') === 'poster' && (
                              <>
                                <label className="flex items-center justify-between">
                                  <span className="text-[#9e96c2]">Accent Bar</span>
                                  <input type="color" value={tl.backgroundAccentColor || '#ec4899'} onChange={(e) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), backgroundAccentColor: e.target.value }))} />
                                </label>
                                <SliderRow label="Min Width" value={tl.backgroundMinWidthPct ?? 60} min={10} max={100} unit="%" onChange={(v) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), backgroundMinWidthPct: v }))} />
                              </>
                            )}
                            <label className="flex items-center justify-between cursor-pointer text-[#b8b3d4]">
                              <span>Card Shadow</span>
                              <input type="checkbox" checked={Boolean(tl.backgroundShadow)} onChange={(e) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), backgroundShadow: e.target.checked }), true)} className="accent-[#7c3aed]" />
                            </label>
                            <div className="flex items-center justify-between">
                              <span className="text-[#9e96c2]">Card Border</span>
                              <div className="flex items-center gap-1.5">
                                <input type="color" value={tl.backgroundBorderColor || '#a78bfa'} onChange={(e) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), backgroundBorderColor: e.target.value }))} />
                                <input
                                  type="number"
                                  min={0}
                                  max={24}
                                  value={tl.backgroundBorderWidth ?? 0}
                                  onChange={(e) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), backgroundBorderWidth: Math.max(0, Math.min(24, Number(e.target.value) || 0)) }))}
                                  className="w-12 bg-[#1a1829] border border-[#2d2945] rounded px-1 py-0.5 text-[10px] font-mono text-white text-right"
                                />
                              </div>
                            </div>
                            <SliderRow label="BG Opacity" value={Math.round(tl.backgroundOpacity * 100)} min={0} max={100} unit="%" onChange={(v) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), backgroundOpacity: v / 100 }))} />
                            <SliderRow label="Corner Radius" value={Math.round(tl.backgroundRadius)} min={0} max={48} unit="px" onChange={(v) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), backgroundRadius: v }))} />
                            <SliderRow label="Padding X" value={Math.round(tl.backgroundPaddingX * 100)} min={0} max={150} unit="%" onChange={(v) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), backgroundPaddingX: v / 100 }))} />
                            <SliderRow label="Padding Y" value={Math.round(tl.backgroundPaddingY * 100)} min={0} max={100} unit="%" onChange={(v) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), backgroundPaddingY: v / 100 }))} />
                          </div>
                        )}
                      </div>

                      <label className="flex items-center justify-between pt-1.5 border-t border-[#252238]">
                        <span className="flex items-center gap-1.5"><input type="checkbox" checked={tl.glowEnabled} onChange={(e) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), glowEnabled: e.target.checked }), true)} className="accent-[#7c3aed]" /> Glow</span>
                        <input type="color" value={tl.glowColor} onChange={(e) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), glowColor: e.target.value }))} />
                      </label>
                      {tl.glowEnabled && (
                        <SliderRow label="Glow Blur" value={Math.round(tl.glowBlur)} min={2} max={60} unit="px" onChange={(v) => updateLayer(tl.id, (l) => ({ ...(l as ThumbnailTextLayer), glowBlur: v }))} />
                      )}
                    </div>
                  );
                })()}

                {/* Shape controls */}
                {selectedLayer.kind === 'shape' && (() => {
                  const sh = selectedLayer as ThumbnailShapeLayer;
                  return (
                    <div className="space-y-2.5">
                      <SliderRow label="Width" value={sh.widthPct} min={1} max={120} unit="%" onChange={(v) => updateLayer(sh.id, (l) => ({ ...(l as ThumbnailShapeLayer), widthPct: v }))} />
                      <SliderRow label="Height" value={sh.heightPct} min={1} max={120} unit="%" onChange={(v) => updateLayer(sh.id, (l) => ({ ...(l as ThumbnailShapeLayer), heightPct: v }))} />
                      <label className="flex items-center justify-between">
                        <span className="text-[#9e96c2]">Fill Color</span>
                        <input type="color" value={sh.fillColor.startsWith('#') ? sh.fillColor : '#7c3aed'} onChange={(e) => updateLayer(sh.id, (l) => ({ ...(l as ThumbnailShapeLayer), fillMode: 'solid', fillColor: e.target.value }))} />
                      </label>
                      <label className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5"><input type="checkbox" checked={sh.strokeEnabled} onChange={(e) => updateLayer(sh.id, (l) => ({ ...(l as ThumbnailShapeLayer), strokeEnabled: e.target.checked }), true)} className="accent-[#7c3aed]" /> Border</span>
                        <input type="color" value={sh.strokeColor} onChange={(e) => updateLayer(sh.id, (l) => ({ ...(l as ThumbnailShapeLayer), strokeColor: e.target.value }))} />
                      </label>
                      {sh.strokeEnabled && (
                        <SliderRow label="Border Width" value={sh.strokeWidth} min={1} max={24} unit="px" onChange={(v) => updateLayer(sh.id, (l) => ({ ...(l as ThumbnailShapeLayer), strokeWidth: v }))} />
                      )}
                      {sh.shape === 'rounded' && (
                        <SliderRow label="Corner Radius" value={sh.cornerRadius} min={0} max={50} unit="%" onChange={(v) => updateLayer(sh.id, (l) => ({ ...(l as ThumbnailShapeLayer), cornerRadius: v }))} />
                      )}
                    </div>
                  );
                })()}

                {/* Image layer controls */}
                {selectedLayer.kind === 'image' && (() => {
                  const im = selectedLayer as ThumbnailImageLayer;
                  return (
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-3 gap-1">
                        {(['fit', 'fill', 'stretch'] as ThumbnailFitMode[]).map((fit) => (
                          <button
                            key={fit}
                            onClick={() => updateLayer(im.id, (l) => ({ ...(l as ThumbnailImageLayer), fit }), true)}
                            className={`py-1 rounded capitalize border ${im.fit === fit ? 'bg-[#7c3aed] border-[#9333ea] text-white' : 'bg-[#1b192b] border-[#2d2945]'}`}
                          >
                            {fit}
                          </button>
                        ))}
                      </div>
                      <label className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5"><input type="checkbox" checked={im.border.enabled} onChange={(e) => updateLayer(im.id, (l) => ({ ...(l as ThumbnailImageLayer), border: { ...(l as ThumbnailImageLayer).border, enabled: e.target.checked } }), true)} className="accent-[#7c3aed]" /> Border</span>
                        <input type="color" value={im.border.color} onChange={(e) => updateLayer(im.id, (l) => ({ ...(l as ThumbnailImageLayer), border: { ...(l as ThumbnailImageLayer).border, color: e.target.value } }))} />
                      </label>
                      <SliderRow label="Corner Radius" value={im.border.radius} min={0} max={50} unit="%" onChange={(v) => updateLayer(im.id, (l) => ({ ...(l as ThumbnailImageLayer), border: { ...(l as ThumbnailImageLayer).border, radius: v } }))} />
                      <AdjustmentsSection
                        value={im.adjustments}
                        onChange={(next) => updateLayer(im.id, (l) => ({ ...(l as ThumbnailImageLayer), adjustments: next }))}
                      />
                    </div>
                  );
                })()}

                {/* Drop Shadow */}
                <div className="pt-2 border-t border-[#252238] space-y-1.5">
                  <label className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 font-medium text-[#e4e0f5]">
                      <input type="checkbox" checked={selectedLayer.shadow.enabled} onChange={(e) => updateLayer(selectedLayer.id, (l) => ({ ...l, shadow: { ...l.shadow, enabled: e.target.checked } }), true)} className="accent-[#7c3aed]" />
                      Drop Shadow
                    </span>
                    <input type="color" value={selectedLayer.shadow.color} onChange={(e) => updateLayer(selectedLayer.id, (l) => ({ ...l, shadow: { ...l.shadow, color: e.target.value } }))} />
                  </label>
                  {selectedLayer.shadow.enabled && (
                    <SliderRow label="Shadow Blur" value={selectedLayer.shadow.blur} min={0} max={60} unit="px" onChange={(v) => updateLayer(selectedLayer.id, (l) => ({ ...l, shadow: { ...l.shadow, blur: v } }))} />
                  )}
                </div>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
};

const SliderRow: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  unit?: string;
  onChange: (val: number) => void;
}> = ({ label, value, min, max, unit = '', onChange }) => (
  <div className="space-y-0.5">
    <div className="flex justify-between text-[10px]">
      <span className="text-[#9e96c2]">{label}</span>
      <span className="font-mono tabular-nums text-[#e4e0f5]">{value}{unit}</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full studio-slider"
    />
  </div>
);

const AdjustmentsSection: React.FC<{
  value: ThumbnailImageLayer['adjustments'];
  onChange: (next: ThumbnailImageLayer['adjustments']) => void;
}> = ({ value, onChange }) => (
  <div className="pt-2 border-t border-[#252238] space-y-1.5">
    <div className="flex items-center justify-between">
      <span className="text-[10px] font-semibold uppercase tracking-wider text-[#9e96c2]">
        Visual Enhancements
      </span>
      <button onClick={() => onChange(defaultThumbnailAdjustments())} className="text-[10px] text-[#c4b5fd] hover:text-white flex items-center gap-0.5">
        <RotateCcw className="w-2.5 h-2.5" /> Reset
      </button>
    </div>
    <SliderRow label="Brightness" value={value.brightness} min={0} max={200} unit="%" onChange={(v) => onChange({ ...value, brightness: v })} />
    <SliderRow label="Contrast" value={value.contrast} min={0} max={200} unit="%" onChange={(v) => onChange({ ...value, contrast: v })} />
    <SliderRow label="Saturation" value={value.saturation} min={0} max={200} unit="%" onChange={(v) => onChange({ ...value, saturation: v })} />
    <SliderRow label="Exposure" value={value.exposure} min={-100} max={100} onChange={(v) => onChange({ ...value, exposure: v })} />
    <SliderRow label="Temperature" value={value.temperature} min={-100} max={100} onChange={(v) => onChange({ ...value, temperature: v })} />
    <SliderRow label="Tint" value={value.tint} min={-100} max={100} onChange={(v) => onChange({ ...value, tint: v })} />
    <SliderRow label="Sharpen" value={value.sharpen} min={0} max={100} unit="%" onChange={(v) => onChange({ ...value, sharpen: v })} />
    <SliderRow label="Blur" value={value.blur} min={0} max={20} unit="px" onChange={(v) => onChange({ ...value, blur: v })} />
    <SliderRow label="Vignette" value={value.vignette} min={0} max={100} unit="%" onChange={(v) => onChange({ ...value, vignette: v })} />
  </div>
);
