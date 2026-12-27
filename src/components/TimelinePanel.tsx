import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Scissors,
  Trash2,
  Copy,
  Snowflake,
  Plus,
  Magnet,
  ZoomIn,
  ZoomOut,
  Eye,
  EyeOff,
  Lock,
  Unlock,
  Volume2,
  VolumeX,
  Flag,
  Film,
  Layers,
  Type,
  Music,
  X,
  Crop,
  Diamond,
  Camera,
} from 'lucide-react';
import {
  MediaAsset,
  ProjectData,
  TimelineClip,
  TimelineTrack,
  TrackKind,
} from '../types/editor';
import { clamp, formatRulerTime } from '../utils/format';
import { evaluateProperty, getAllKeyframeTimes } from '../engine/keyframes';
import { performanceManager } from '../engine/performanceManager';

interface TimelinePanelProps {
  project: ProjectData;
  currentTime: number;
  totalDuration: number;
  selectedClipId: string | null;
  selectedClipIds?: string[];
  selectionSource?: 'preview' | 'timeline' | null;
  selectionRevision?: number;
  cropMode: boolean;
  keyframeDrawerOpen: boolean;
  zoomPxPerSec: number;
  height: number;
  onSelectClip: (clipId: string | null) => void;
  onSelectClips?: (clipIds: string[], primaryClipId?: string | null) => void;
  onSeek: (time: number) => void;
  onZoomChange: (px: number) => void;
  onSplitAtPlayhead: () => void;
  onDeleteSelected: () => void;
  onDuplicateSelected: () => void;
  onFreezeSelected: () => void;
  onToggleCropMode: () => void;
  onToggleKeyframeDrawer: () => void;
  onExtractSelectedFrame?: () => void;
  onAddMarker: () => void;
  onDeleteMarker: (id: string) => void;
  onToggleSnap: () => void;
  onAddTrack: (kind: TrackKind) => void;
  onRemoveTrack: (trackId: string) => void;
  onToggleTrackFlag: (trackId: string, flag: 'visible' | 'locked' | 'muted' | 'solo') => void;
  onDropMediaOnTrack: (mediaId: string, trackId: string, time: number) => void;
  onMoveClip: (clipId: string, newTrackId: string, newStartTime: number) => void;
  onTrimClip: (clipId: string, edge: 'left' | 'right', deltaSeconds: number) => void;
  onBeginHistoryBatch: () => void;
}

const TRACK_HEADER_WIDTH = 112;

function getClipColors(kind: TimelineClip['kind']): { bg: string; border: string; accent: string } {
  switch (kind) {
    case 'video':
      return { bg: '#21183d', border: '#a855f7', accent: '#c4b5fd' };
    case 'image':
      return { bg: '#22214b', border: '#818cf8', accent: '#a5b4fc' };
    case 'color':
      return { bg: '#2b2242', border: '#a78bfa', accent: '#ddd6fe' };
    case 'text':
      return { bg: '#5b56d6', border: '#818cf8', accent: '#e0e7ff' };
    case 'audio':
      return { bg: '#0a5e52', border: '#10b981', accent: '#34d399' };
  }
}

function getTrackIcon(kind: TrackKind) {
  switch (kind) {
    case 'video':
      return Film;
    case 'overlay':
      return Layers;
    case 'text':
      return Type;
    case 'audio':
      return Music;
  }
}

const WaveformBars: React.FC<{ samples: number[]; color: string; maxBars: number }> = React.memo(
  ({ samples, color, maxBars }) => {
    const bars = useMemo(() => {
      if (!samples || samples.length === 0) return null;
      const cap = Math.min(samples.length, Math.max(16, maxBars));
      const step = samples.length / cap;
      const out: number[] = [];
      for (let i = 0; i < cap; i++) {
        out.push(samples[Math.floor(i * step)] || 0);
      }
      return out;
    }, [samples, maxBars]);

    const pathD = useMemo(() => {
      if (!bars) return '';
      let d = '';
      for (let i = 0; i < bars.length; i++) {
        const h = Math.max(4, bars[i] * 82);
        const y = (100 - h) / 2;
        d += `M${(i + 0.15).toFixed(2)},${y.toFixed(1)}h0.65v${h.toFixed(1)}h-0.65z`;
      }
      return d;
    }, [bars]);

    if (!bars || !pathD) return null;
    return (
      <svg
        className="absolute inset-0 w-full h-full pointer-events-none opacity-80"
        preserveAspectRatio="none"
        viewBox={`0 0 ${bars.length} 100`}
        aria-hidden="true"
      >
        <path d={pathD} fill={color} />
      </svg>
    );
  }
);
WaveformBars.displayName = 'WaveformBars';

const VolumeCurveSvg: React.FC<{ clip: TimelineClip }> = React.memo(({ clip }) => {
  const points = useMemo(() => {
    const pts: string[] = [];
    for (let idx = 0; idx < 24; idx++) {
      const frac = idx / 23;
      const v = evaluateProperty(clip, 'volume', frac * clip.duration);
      const y = 92 - Math.min(1, Math.max(0, v / 2)) * 84;
      pts.push(`${(frac * 100).toFixed(1)},${y.toFixed(1)}`);
    }
    return pts.join(' ');
  }, [clip]);

  return (
    <svg
      className="absolute inset-0 w-full h-full pointer-events-none z-10"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <polyline
        fill="none"
        stroke="#fde047"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
        points={points}
      />
    </svg>
  );
});
VolumeCurveSvg.displayName = 'VolumeCurveSvg';

interface TimelineClipCardProps {
  clip: TimelineClip;
  asset: MediaAsset | undefined;
  zoomPxPerSec: number;
  selected: boolean;
  isPrimarySelected?: boolean;
  waveformBars: number;
  lowEffects: boolean;
  onSelectClip: (clipId: string, multiToggle?: boolean) => void;
  onStartDrag: (e: React.MouseEvent, clip: TimelineClip) => void;
  onStartTrim: (e: React.MouseEvent, clip: TimelineClip, edge: 'left' | 'right') => void;
}

const TimelineClipCard: React.FC<TimelineClipCardProps> = React.memo(
  ({
    clip,
    asset,
    zoomPxPerSec,
    selected,
    isPrimarySelected,
    waveformBars,
    lowEffects,
    onSelectClip,
    onStartDrag,
    onStartTrim,
  }) => {
    const colors = getClipColors(clip.kind);
    const left = clip.startTime * zoomPxPerSec;
    const widthPx = Math.max(14, clip.duration * zoomPxPerSec);
    const kfTimes = useMemo(() => getAllKeyframeTimes(clip), [clip]);
    const hasVolumeCurve =
      (clip.kind === 'audio' || clip.kind === 'video') &&
      (clip.keyframes.volume?.length || 0) >= 2;

    return (
      <div
        data-clip-id={clip.id}
        style={{
          transform: `translateX(${left}px)`,
          width: widthPx,
          backgroundColor: colors.bg,
          borderColor: selected ? (isPrimarySelected ? '#e9d5ff' : '#c4b5fd') : colors.border,
        }}
        onMouseDown={(e) => onStartDrag(e, clip)}
        onClick={(e) => {
          e.stopPropagation();
          onSelectClip(clip.id, e.ctrlKey || e.metaKey || e.shiftKey);
        }}
        className={`group absolute left-0 top-1 bottom-1 rounded-[6px] border overflow-hidden cursor-grab active:cursor-grabbing ${
          selected
            ? isPrimarySelected
              ? lowEffects
                ? 'ring-2 ring-[#a855f7] z-10'
                : 'ring-2 ring-[#a855f7] shadow-[0_0_12px_rgba(168,85,247,0.4)] z-10'
              : 'ring-1 ring-[#a78bfa] z-10'
            : 'z-0'
        }`}
      >
        {/* Crisp filmstrip thumbnail repeat for video/image */}
        {asset?.thumbnailUrl && (clip.kind === 'video' || clip.kind === 'image') && (
          <div
            className="absolute inset-0 opacity-65 pointer-events-none bg-repeat-x bg-left"
            style={{
              backgroundImage: `url(${asset.thumbnailUrl})`,
              backgroundSize: 'auto 100%',
            }}
          />
        )}

        {/* Color matte swatch */}
        {clip.kind === 'color' && (
          <div
            className="absolute inset-0 opacity-50 pointer-events-none"
            style={{ backgroundColor: clip.color }}
          />
        )}

        {/* Single-path audio waveform (adaptive detail by performance tier) */}
        {asset?.waveform && asset.waveform.length > 0 && (
          <WaveformBars samples={asset.waveform} color={colors.accent} maxBars={waveformBars} />
        )}

        {/* Memoized volume automation curve */}
        {hasVolumeCurve && <VolumeCurveSvg clip={clip} />}

        {/* Transition indicator corners */}
        {clip.transitionIn.type !== 'none' && (
          <div
            title={`In: ${clip.transitionIn.type}`}
            className="absolute left-0 top-0 bottom-0 w-3 bg-gradient-to-r from-white/35 to-transparent pointer-events-none"
          />
        )}
        {clip.transitionOut.type !== 'none' && (
          <div
            title={`Out: ${clip.transitionOut.type}`}
            className="absolute right-0 top-0 bottom-0 w-3 bg-gradient-to-l from-white/35 to-transparent pointer-events-none"
          />
        )}

        {/* Clip label */}
        <div className="relative z-10 px-2 pt-1 flex items-center justify-between gap-1 pointer-events-none">
          <span className="text-[10px] font-medium text-[#f1f5f9] truncate drop-shadow">
            {clip.name}
          </span>
          {clip.speed !== 1 && (
            <span className="text-[9px] font-mono text-[#e2e8f0]/80 shrink-0">
              {clip.speed.toFixed(1)}×
            </span>
          )}
        </div>

        {/* Keyframe diamond markers */}
        {kfTimes.length > 0 && (
          <div className="absolute bottom-1 inset-x-0 h-2 pointer-events-none">
            {kfTimes.map((t, i) => (
              <div
                key={i}
                style={{ left: `${(t / Math.max(0.01, clip.duration)) * 100}%` }}
                className="absolute bottom-0 -translate-x-1/2 w-1.5 h-1.5 bg-[#e9ddff] ring-1 ring-[#7c3aed] rotate-45 shadow"
              />
            ))}
          </div>
        )}

        {/* Left & Right trim handles */}
        <div
          onMouseDown={(e) => onStartTrim(e, clip, 'left')}
          title="Drag to trim start"
          className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-[#a78bfa]/70 z-20"
        />
        <div
          onMouseDown={(e) => onStartTrim(e, clip, 'right')}
          title="Drag to trim end"
          className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-[#a78bfa]/70 z-20"
        />
      </div>
    );
  }
);
TimelineClipCard.displayName = 'TimelineClipCard';

const TimelinePanelInner: React.FC<TimelinePanelProps> = ({
  project,
  currentTime,
  totalDuration,
  selectedClipId,
  selectedClipIds,
  selectionSource,
  selectionRevision,
  cropMode,
  keyframeDrawerOpen,
  zoomPxPerSec,
  height,
  onSelectClip,
  onSelectClips,
  onSeek,
  onZoomChange,
  onSplitAtPlayhead,
  onDeleteSelected,
  onDuplicateSelected,
  onFreezeSelected,
  onToggleCropMode,
  onToggleKeyframeDrawer,
  onExtractSelectedFrame,
  onAddMarker,
  onDeleteMarker,
  onToggleSnap,
  onAddTrack,
  onRemoveTrack,
  onToggleTrackFlag,
  onDropMediaOnTrack,
  onMoveClip,
  onTrimClip,
  onBeginHistoryBatch,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const headerScrollRef = useRef<HTMLDivElement>(null);
  const [addTrackOpen, setAddTrackOpen] = useState(false);
  const [dragHoverTrack, setDragHoverTrack] = useState<string | null>(null);

  const scrollRafRef = useRef<number | null>(null);
  const [viewport, setViewport] = useState({ left: 0, width: 1200 });

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const sync = () => {
      setViewport({ left: el.scrollLeft, width: el.clientWidth || 1200 });
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
    };
  }, []);

  const effectiveSelectedIds = useMemo(
    () =>
      selectedClipIds && selectedClipIds.length > 0
        ? selectedClipIds
        : selectedClipId
        ? [selectedClipId]
        : [],
    [selectedClipId, selectedClipIds]
  );

  const selectedIdSet = useMemo(() => new Set(effectiveSelectedIds), [effectiveSelectedIds]);

  const selectedTrackIdSet = useMemo(() => {
    const set = new Set<string>();
    for (let i = 0; i < project.clips.length; i++) {
      const c = project.clips[i];
      if (selectedIdSet.has(c.id)) set.add(c.trackId);
    }
    return set;
  }, [project.clips, selectedIdSet]);

  const handleSelectTimelineClip = useCallback(
    (clipId: string, multiToggle = false) => {
      if (multiToggle && onSelectClips) {
        if (selectedIdSet.has(clipId)) {
          const next = effectiveSelectedIds.filter((id) => id !== clipId);
          onSelectClips(next, next[next.length - 1] ?? null);
        } else {
          onSelectClips([...effectiveSelectedIds, clipId], clipId);
        }
        return;
      }
      onSelectClip(clipId);
    },
    [effectiveSelectedIds, onSelectClip, onSelectClips, selectedIdSet]
  );

  // Auto-scroll timeline horizontally & vertically to reveal clips selected from Preview (preserving playhead!)
  useEffect(() => {
    if (selectionSource !== 'preview' || !selectedClipId) return;
    const el = scrollRef.current;
    if (!el) return;
    const clip = project.clips.find((c) => c.id === selectedClipId);
    if (!clip) return;

    const clipLeft = clip.startTime * zoomPxPerSec;
    const clipRight = clipLeft + Math.max(18, clip.duration * zoomPxPerSec);
    const viewLeft = el.scrollLeft;
    const viewRight = viewLeft + el.clientWidth;
    if (clipLeft < viewLeft + 24 || clipRight > viewRight - 24) {
      el.scrollTo({
        left: Math.max(0, clipLeft - el.clientWidth * 0.25),
        behavior: 'smooth',
      });
    }

    // Vertical track scroll (ruler is 28px tall)
    let topY = 0;
    let trackH = 46;
    let found = false;
    for (let i = 0; i < project.tracks.length; i++) {
      const t = project.tracks[i];
      const h = t.kind === 'video' ? 54 : t.kind === 'overlay' ? 46 : 42;
      if (t.id === clip.trackId) {
        trackH = h;
        found = true;
        break;
      }
      topY += h;
    }
    if (found) {
      const laneViewTop = el.scrollTop;
      const laneViewBottom = laneViewTop + Math.max(40, el.clientHeight - 28);
      if (topY < laneViewTop || topY + trackH > laneViewBottom) {
        const nextTop = Math.max(0, topY - (el.clientHeight - 28 - trackH) / 2);
        el.scrollTo({ top: nextTop, behavior: 'smooth' });
        if (headerScrollRef.current) headerScrollRef.current.scrollTop = nextTop;
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedClipId, selectionRevision, selectionSource]);

  const timelineSeconds = Math.max(30, Math.ceil((totalDuration + 15) / 10) * 10);
  const contentWidth = Math.ceil(timelineSeconds * zoomPxPerSec);

  const visibleStartPx = Math.max(0, viewport.left - 320);
  const visibleEndPx = viewport.left + viewport.width + 320;
  const visibleStartTime = visibleStartPx / Math.max(1, zoomPxPerSec);
  const visibleEndTime = visibleEndPx / Math.max(1, zoomPxPerSec);

  const mediaMap = useMemo(() => {
    const map = new Map<string, MediaAsset>();
    project.media.forEach((m) => map.set(m.id, m));
    return map;
  }, [project.media]);

  const clipsByTrack = useMemo(() => {
    const map = new Map<string, TimelineClip[]>();
    for (let i = 0; i < project.clips.length; i++) {
      const c = project.clips[i];
      let arr = map.get(c.trackId);
      if (!arr) {
        arr = [];
        map.set(c.trackId, arr);
      }
      arr.push(c);
    }
    // Sort each track's clips once so horizontal virtualization can break early during scroll
    map.forEach((arr) => {
      if (arr.length > 1) arr.sort((a, b) => a.startTime - b.startTime);
    });
    return map;
  }, [project.clips]);

  const trackKindCounts = useMemo(() => {
    const counts: Record<TrackKind, number> = { video: 0, overlay: 0, text: 0, audio: 0 };
    for (let i = 0; i < project.tracks.length; i++) {
      counts[project.tracks[i].kind] += 1;
    }
    return counts;
  }, [project.tracks]);

  const perfBudget = performanceManager.getBudget();
  const waveformBars = perfBudget.waveformBars;
  const lowEffects = perfBudget.lowEffects;

  const tickStep = useMemo(() => {
    if (zoomPxPerSec >= 120) return 1;
    if (zoomPxPerSec >= 60) return 2;
    if (zoomPxPerSec >= 30) return 5;
    if (zoomPxPerSec >= 14) return 10;
    return 15;
  }, [zoomPxPerSec]);

  const visibleTicks = useMemo(() => {
    const first = Math.max(0, Math.floor(visibleStartTime / tickStep) * tickStep);
    const last = Math.min(timelineSeconds, Math.ceil(visibleEndTime / tickStep) * tickStep);
    const arr: number[] = [];
    for (let t = first; t <= last; t += tickStep) arr.push(t);
    return arr;
  }, [visibleStartTime, visibleEndTime, timelineSeconds, tickStep]);

  const staticSnapPoints = useMemo(() => {
    const pts: number[] = [0];
    project.clips.forEach((c) => {
      pts.push(c.startTime, c.startTime + c.duration);
    });
    project.markers.forEach((m) => pts.push(m.time));
    return pts;
  }, [project.clips, project.markers]);

  const currentTimeRef = useRef(currentTime);
  currentTimeRef.current = currentTime;

  const applySnap = useCallback(
    (time: number, excludeClipId?: string): number => {
      if (!project.settings.snapEnabled) return Math.max(0, time);
      const threshold = 9 / zoomPxPerSec; // ~9px snap magnet
      let best = time;
      let bestDist = threshold;
      const playheadDist = Math.abs(time - currentTimeRef.current);
      if (playheadDist < bestDist) {
        bestDist = playheadDist;
        best = currentTimeRef.current;
      }
      const excluded = excludeClipId
        ? project.clips.find((c) => c.id === excludeClipId)
        : undefined;
      for (let i = 0; i < staticSnapPoints.length; i++) {
        const pt = staticSnapPoints[i];
        if (
          excluded &&
          (Math.abs(pt - excluded.startTime) < 0.001 ||
            Math.abs(pt - (excluded.startTime + excluded.duration)) < 0.001)
        ) {
          continue;
        }
        const d = Math.abs(time - pt);
        if (d < bestDist) {
          bestDist = d;
          best = pt;
        }
      }
      return Math.max(0, best);
    },
    [project.settings.snapEnabled, project.clips, staticSnapPoints, zoomPxPerSec]
  );

  const clientXToTime = (clientX: number): number => {
    const el = scrollRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left + el.scrollLeft;
    return clamp(x / zoomPxPerSec, 0, timelineSeconds);
  };

  const startScrub = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    onSeek(clientXToTime(e.clientX));
    const onMove = (ev: MouseEvent) => onSeek(clientXToTime(ev.clientX));
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const dragCtxRef = useRef({
    tracks: project.tracks,
    zoomPxPerSec,
    applySnap,
    onSelectClip,
    onBeginHistoryBatch,
    onMoveClip,
    onTrimClip,
  });
  dragCtxRef.current = {
    tracks: project.tracks,
    zoomPxPerSec,
    applySnap,
    onSelectClip,
    onBeginHistoryBatch,
    onMoveClip,
    onTrimClip,
  };

  const startClipDrag = useCallback((e: React.MouseEvent, clip: TimelineClip) => {
    if (e.button !== 0) return;
    const ctx = dragCtxRef.current;
    const track = ctx.tracks.find((t) => t.id === clip.trackId);
    if (track?.locked) return;
    e.stopPropagation();
    ctx.onSelectClip(clip.id);
    ctx.onBeginHistoryBatch();

    const startX = e.clientX;
    const origStart = clip.startTime;
    let moved = false;

    const onMove = (ev: MouseEvent) => {
      const c = dragCtxRef.current;
      const dx = ev.clientX - startX;
      if (Math.abs(dx) > 2) moved = true;
      if (!moved) return;
      const rawStart = Math.max(0, origStart + dx / c.zoomPxPerSec);
      const snappedStart = c.applySnap(rawStart, clip.id);

      // Detect hovered compatible track row
      let nextTrackId = clip.trackId;
      const hovered = document.elementsFromPoint(ev.clientX, ev.clientY);
      const laneEl = hovered.find((el) => (el as HTMLElement).dataset?.trackId) as HTMLElement | undefined;
      if (laneEl) {
        const targetTrack = c.tracks.find((t) => t.id === laneEl.dataset.trackId);
        if (targetTrack && !targetTrack.locked) {
          const compatible =
            (clip.kind === 'audio' && targetTrack.kind === 'audio') ||
            (clip.kind === 'text' && targetTrack.kind === 'text') ||
            ((clip.kind === 'video' || clip.kind === 'image' || clip.kind === 'color') &&
              (targetTrack.kind === 'video' || targetTrack.kind === 'overlay'));
          if (compatible) nextTrackId = targetTrack.id;
        }
      }

      c.onMoveClip(clip.id, nextTrackId, snappedStart);
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, []);

  const startClipTrim = useCallback(
    (e: React.MouseEvent, clip: TimelineClip, edge: 'left' | 'right') => {
      e.stopPropagation();
      const ctx = dragCtxRef.current;
      const track = ctx.tracks.find((t) => t.id === clip.trackId);
      if (track?.locked) return;
      ctx.onSelectClip(clip.id);
      ctx.onBeginHistoryBatch();

      let lastX = e.clientX;
      const onMove = (ev: MouseEvent) => {
        const c = dragCtxRef.current;
        const dx = ev.clientX - lastX;
        if (Math.abs(dx) < 1) return;
        lastX = ev.clientX;
        c.onTrimClip(clip.id, edge, dx / c.zoomPxPerSec);
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    []
  );

  const trackRowHeight = (track: TimelineTrack) =>
    track.kind === 'video' ? 54 : track.kind === 'overlay' ? 46 : 42;

  return (
    <section
      style={{ height }}
      className="shrink-0 bg-[#11101b] border-t border-[#252238] flex flex-col select-none min-h-0"
    >
      {/* Timeline Toolbar */}
      <div className="h-[38px] shrink-0 bg-[#151423] border-b border-[#242136] px-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          <button
            onClick={onSplitAtPlayhead}
            title="Split clip at playhead (S)"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-medium text-[#c8d0de] hover:text-white hover:bg-[#1e2430] transition-colors whitespace-nowrap"
          >
            <Scissors className="w-3.5 h-3.5" />
            <span>Split</span>
          </button>
          <button
            onClick={onDeleteSelected}
            disabled={!selectedClipId}
            title="Delete selected clip (Delete)"
            className="flex items-center gap-1.5 px-2 py-1 rounded text-[11px] font-medium text-[#c8d0de] hover:text-[#fca5a5] hover:bg-[#2c191c] disabled:opacity-35 disabled:pointer-events-none transition-colors whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Delete</span>
          </button>
          <button
            onClick={onDuplicateSelected}
            disabled={!selectedClipId}
            title="Duplicate selected clip (Ctrl+D)"
            className="p-1.5 rounded text-[#c8d0de] hover:text-white hover:bg-[#1e2430] disabled:opacity-35 disabled:pointer-events-none transition-colors"
            aria-label="Duplicate clip"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onFreezeSelected}
            disabled={!selectedClipId}
            title="Toggle freeze frame"
            className="p-1.5 rounded text-[#c8d0de] hover:text-white hover:bg-[#1e2430] disabled:opacity-35 disabled:pointer-events-none transition-colors"
            aria-label="Freeze frame"
          >
            <Snowflake className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onToggleCropMode}
            disabled={!selectedClipId}
            title="Live crop selected clip (C)"
            className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap disabled:opacity-35 disabled:pointer-events-none ${
              cropMode
                ? 'bg-[#7c3aed]/25 text-[#ddd6fe]'
                : 'text-[#c9c3e2] hover:text-white hover:bg-[#221f36]'
            }`}
          >
            <Crop className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Crop</span>
          </button>
          <button
            onClick={onToggleKeyframeDrawer}
            disabled={!selectedClipId}
            title="Open Keyframe Studio (K)"
            className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap disabled:opacity-35 disabled:pointer-events-none ${
              keyframeDrawerOpen
                ? 'bg-[#7c3aed]/25 text-[#ddd6fe]'
                : 'text-[#c9c3e2] hover:text-white hover:bg-[#221f36]'
            }`}
          >
            <Diamond className="w-3 h-3" />
            <span className="hidden sm:inline">Keyframes</span>
          </button>
          {onExtractSelectedFrame && (
            <button
              onClick={onExtractSelectedFrame}
              disabled={!selectedClipId}
              title="Extract frame from selected clip"
              aria-label="Extract frame from selected clip"
              className="p-1.5 rounded text-[#c9c3e2] hover:text-[#ddd6fe] hover:bg-[#221f36] disabled:opacity-35 disabled:pointer-events-none transition-colors"
            >
              <Camera className="w-3.5 h-3.5" />
            </button>
          )}

          <div className="w-px h-4 bg-[#2c2842] mx-1.5" />

          <button
            onClick={onAddMarker}
            title="Add timeline marker at playhead (M)"
            className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium text-[#b8c1d1] hover:text-white hover:bg-[#1e2430] transition-colors whitespace-nowrap"
          >
            <Flag className="w-3 h-3 text-[#f59e0b]" />
            <span className="hidden sm:inline">Marker</span>
          </button>

          <div className="relative">
            <button
              onClick={() => setAddTrackOpen((v) => !v)}
              className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium text-[#b8c1d1] hover:text-white hover:bg-[#1e2430] transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Track</span>
            </button>
            {addTrackOpen && (
              <div
                className="absolute bottom-full mb-1 left-0 w-36 bg-[#191d25] border border-[#2c3444] rounded-md shadow-xl py-1 z-40"
                onMouseLeave={() => setAddTrackOpen(false)}
              >
                {(['video', 'overlay', 'text', 'audio'] as TrackKind[]).map((kind) => (
                  <button
                    key={kind}
                    onClick={() => {
                      onAddTrack(kind);
                      setAddTrackOpen(false);
                    }}
                    className="w-full px-3 py-1.5 text-left text-[11px] text-[#dce2ec] hover:bg-[#242c3b] capitalize flex items-center gap-2"
                  >
                    <Plus className="w-3 h-3 text-[#0ea5e9]" />
                    {kind} track
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Snap & Zoom */}
        <div className="flex items-center gap-2.5">
          <button
            onClick={onToggleSnap}
            title="Toggle clip snapping"
            className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
              project.settings.snapEnabled
                ? 'bg-[#7c3aed]/25 text-[#ddd6fe]'
                : 'text-[#8e87b0] hover:text-white hover:bg-[#221f36]'
            }`}
          >
            <Magnet className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Snap</span>
          </button>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => onZoomChange(clamp(zoomPxPerSec - 15, 10, 220))}
              title="Zoom out timeline"
              aria-label="Zoom out"
              className="p-1 text-[#9aa4b5] hover:text-white"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <input
              type="range"
              min={10}
              max={220}
              value={zoomPxPerSec}
              onChange={(e) => onZoomChange(Number(e.target.value))}
              aria-label="Timeline zoom"
              className="w-24 studio-slider"
            />
            <button
              onClick={() => onZoomChange(clamp(zoomPxPerSec + 15, 10, 220))}
              title="Zoom in timeline"
              aria-label="Zoom in"
              className="p-1 text-[#9aa4b5] hover:text-white"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Tracks + Scrollable Timeline Area */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Track Headers Column */}
        <div
          style={{ width: TRACK_HEADER_WIDTH }}
          className="shrink-0 bg-[#141320] border-r border-[#252238] flex flex-col overflow-hidden"
        >
          {/* Spacer aligned with ruler */}
          <div className="h-[28px] shrink-0 border-b border-[#242136] px-3 flex items-center text-[10px] font-mono text-[#7c759e]">
            Tracks
          </div>

          <div
            ref={headerScrollRef}
            onWheel={(e) => {
              if (scrollRef.current) {
                scrollRef.current.scrollTop += e.deltaY;
              }
            }}
            className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden no-scrollbar"
          >
            {project.tracks.map((track) => {
              const Icon = getTrackIcon(track.kind);
              const sameKindCount = trackKindCounts[track.kind];
              const isTrackActive = selectedTrackIdSet.has(track.id);
              return (
                <div
                  key={track.id}
                  style={{ height: trackRowHeight(track) }}
                  className={`border-b border-[#1d222c] px-2.5 flex flex-col justify-center gap-1 group relative transition-colors ${
                    isTrackActive ? 'bg-[#7c3aed]/15' : ''
                  }`}
                >
                  {isTrackActive && (
                    <div className="absolute left-0 top-0 bottom-0 w-[2px] bg-[#a855f7]" />
                  )}
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Icon className={`w-3 h-3 shrink-0 ${isTrackActive ? 'text-[#c084fc]' : 'text-[#7e889b]'}`} />
                      <span className={`text-[11px] font-medium truncate ${isTrackActive ? 'text-white' : 'text-[#d4dae5]'}`}>
                        {track.name}
                      </span>
                    </div>
                    {sameKindCount > 1 && (
                      <button
                        onClick={() => onRemoveTrack(track.id)}
                        title="Remove track"
                        className="text-[#656f81] hover:text-[#ef4444] opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    {track.kind !== 'audio' && (
                      <button
                        onClick={() => onToggleTrackFlag(track.id, 'visible')}
                        title={track.visible ? 'Hide track' : 'Show track'}
                        className={`p-0.5 rounded transition-colors ${
                          track.visible ? 'text-[#8e98aa] hover:text-white' : 'text-[#ef4444]'
                        }`}
                      >
                        {track.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                      </button>
                    )}
                    <button
                      onClick={() => onToggleTrackFlag(track.id, 'locked')}
                      title={track.locked ? 'Unlock track' : 'Lock track'}
                      className={`p-0.5 rounded transition-colors ${
                        track.locked ? 'text-[#f59e0b]' : 'text-[#8e98aa] hover:text-white'
                      }`}
                    >
                      {track.locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                    </button>
                    {(track.kind === 'audio' || track.kind === 'video') && (
                      <>
                        <button
                          onClick={() => onToggleTrackFlag(track.id, 'muted')}
                          title={track.muted ? 'Unmute track' : 'Mute track'}
                          className={`p-0.5 rounded transition-colors ${
                            track.muted ? 'text-[#ef4444]' : 'text-[#8e98aa] hover:text-white'
                          }`}
                        >
                          {track.muted ? (
                            <VolumeX className="w-3 h-3" />
                          ) : (
                            <Volume2 className="w-3 h-3" />
                          )}
                        </button>
                        <button
                          onClick={() => onToggleTrackFlag(track.id, 'solo')}
                          title="Solo track"
                          className={`px-1 rounded text-[9px] font-bold transition-colors ${
                            track.solo
                              ? 'bg-[#f59e0b] text-[#0d0f13]'
                              : 'text-[#8e98aa] hover:text-white'
                          }`}
                        >
                          S
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Scrollable Ruler + Track Lanes */}
        <div
          ref={scrollRef}
          onScroll={(e) => {
            const target = e.currentTarget;
            if (headerScrollRef.current) {
              headerScrollRef.current.scrollTop = target.scrollTop;
            }
            if (scrollRafRef.current === null) {
              scrollRafRef.current = requestAnimationFrame(() => {
                scrollRafRef.current = null;
                setViewport({
                  left: target.scrollLeft,
                  width: target.clientWidth || 1200,
                });
              });
            }
          }}
          className="flex-1 overflow-auto overscroll-contain relative bg-[#0c0b14]"
          onClick={(e) => {
            if (e.target === e.currentTarget) onSelectClip(null);
          }}
        >
          <div style={{ width: contentWidth }} className="relative min-h-full">
            {/* Time Ruler (virtualized ticks & markers) */}
            <div
              onMouseDown={startScrub}
              className="h-[28px] sticky top-0 z-20 bg-[#151423] border-b border-[#26233a] cursor-ew-resize"
            >
              {visibleTicks.map((t) => (
                <div
                  key={t}
                  style={{ transform: `translateX(${t * zoomPxPerSec}px)` }}
                  className="absolute left-0 top-0 bottom-0 flex flex-col justify-between pointer-events-none"
                >
                  <span className="text-[10px] font-mono tabular-nums text-[#7c8596] pl-1 pt-0.5">
                    {formatRulerTime(t)}
                  </span>
                  <div className="w-px h-2 bg-[#323a4a]" />
                </div>
              ))}

              {/* Timeline Markers (virtualized) */}
              {project.markers.map((m) => {
                if (m.time < visibleStartTime || m.time > visibleEndTime) return null;
                return (
                  <button
                    key={m.id}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (e.shiftKey) onDeleteMarker(m.id);
                      else onSeek(m.time);
                    }}
                    title={`${m.label} (${formatRulerTime(m.time)}) — Shift+click to delete`}
                    style={{ left: m.time * zoomPxPerSec }}
                    className="absolute bottom-0 -translate-x-1/2 text-[#f59e0b] hover:scale-125 transition-transform"
                  >
                    <Flag className="w-3 h-3 fill-current" />
                  </button>
                );
              })}
            </div>

            {/* Lanes (horizontally virtualized clips) */}
            <div className="relative">
              {project.tracks.map((track) => {
                const trackClips = clipsByTrack.get(track.id) || [];
                const h = trackRowHeight(track);
                return (
                  <div
                    key={track.id}
                    data-track-id={track.id}
                    style={{ height: h }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragHoverTrack(track.id);
                    }}
                    onDragLeave={() => setDragHoverTrack((curr) => (curr === track.id ? null : curr))}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragHoverTrack(null);
                      const mediaId = e.dataTransfer.getData('application/cineeditor-media');
                      if (mediaId) {
                        onDropMediaOnTrack(mediaId, track.id, applySnap(clientXToTime(e.clientX)));
                      }
                    }}
                    onClick={() => onSelectClip(null)}
                    className={`relative border-b border-[#191d26] transition-colors ${
                      dragHoverTrack === track.id
                        ? 'bg-[#0ea5e9]/10'
                        : selectedTrackIdSet.has(track.id)
                        ? 'bg-[#7c3aed]/[0.06]'
                        : ''
                    } ${track.locked ? 'opacity-65' : ''}`}
                  >
                    {(() => {
                      const nodes: React.ReactNode[] = [];
                      for (let ci = 0; ci < trackClips.length; ci++) {
                        const clip = trackClips[ci];
                        const clipLeft = clip.startTime * zoomPxPerSec;
                        // Clips are sorted by startTime, so once past visibleEndPx we can stop scanning
                        if (clipLeft > visibleEndPx) break;
                        const clipRight = clipLeft + Math.max(14, clip.duration * zoomPxPerSec);
                        if (clipRight < visibleStartPx) continue;
                        nodes.push(
                          <TimelineClipCard
                            key={clip.id}
                            clip={clip}
                            asset={clip.mediaId ? mediaMap.get(clip.mediaId) : undefined}
                            zoomPxPerSec={zoomPxPerSec}
                            selected={selectedIdSet.has(clip.id)}
                            isPrimarySelected={clip.id === selectedClipId}
                            waveformBars={waveformBars}
                            lowEffects={lowEffects}
                            onSelectClip={handleSelectTimelineClip}
                            onStartDrag={startClipDrag}
                            onStartTrim={startClipTrim}
                          />
                        );
                      }
                      return nodes;
                    })()}
                  </div>
                );
              })}

              {/* Playhead vertical line (GPU-composited transform) */}
              <div
                style={{ transform: `translateX(${currentTime * zoomPxPerSec}px)` }}
                className={`absolute left-0 top-[-28px] bottom-0 w-[1.5px] bg-[#f5f3ff] pointer-events-none z-30 will-change-transform ${
                  lowEffects ? '' : 'shadow-[0_0_8px_rgba(139,92,246,0.65)]'
                }`}
              >
                <div className="w-2.5 h-3 -ml-[4px] bg-[#8b5cf6] border border-[#e9ddff] rounded-b-sm" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

export const TimelinePanel = React.memo(TimelinePanelInner);
