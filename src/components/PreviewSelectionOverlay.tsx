import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Film,
  Image as ImageIcon,
  Layers,
  Lock,
  Palette,
  Type,
} from 'lucide-react';
import {
  GuideSettings,
  MediaAsset,
  PreviewToolMode,
  ProjectData,
  TimelineClip,
} from '../types/editor';
import { clamp } from '../utils/format';
import {
  applyCanvasSnap,
  canvasPxToLocal,
  ClipVisualGeometry,
  computeRotationFromPointer,
  computeVisibleClipGeometries,
  hitTestPreviewPoint,
  localToCanvasPx,
  Point2D,
  RectPct,
  rectsIntersect,
} from '../engine/previewGeometry';
import { evaluateTransform } from '../engine/keyframes';
import { resolveCornerRadiiPct } from '../engine/cornerMask';

export interface DirectTransformUpdate {
  clipId: string;
  positionX?: number;
  positionY?: number;
  scaleX?: number;
  scaleY?: number;
  rotation?: number;
  cornerRadius?: number;
  cornerRadiusTL?: number;
  cornerRadiusTR?: number;
  cornerRadiusBR?: number;
  cornerRadiusBL?: number;
}

interface PreviewSelectionOverlayProps {
  project: ProjectData;
  currentTime: number;
  canvasW: number;
  canvasH: number;
  mediaMap: Map<string, MediaAsset>;
  guides: GuideSettings;
  previewTool: PreviewToolMode;
  selectedClipIds: string[];
  primarySelectedClipId: string | null;
  onSelectClips: (clipIds: string[], primaryClipId?: string | null) => void;
  onUpdateTransforms: (updates: DirectTransformUpdate[]) => void;
  onUpdateTextContent: (clipId: string, text: string) => void;
  onBeginHistoryBatch: () => void;
  onRequestTogglePlay?: () => void;
}

type HandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'rotate';
type CornerId = 'tl' | 'tr' | 'br' | 'bl';

type DragState =
  | {
      kind: 'move';
      pointerId: number;
      startPct: Point2D;
      origins: Array<{
        clipId: string;
        startPosX: number;
        startPosY: number;
      }>;
      primaryId: string;
      historyStarted: boolean;
      moved: boolean;
    }
  | {
      kind: 'resize';
      pointerId: number;
      handle: Exclude<HandleId, 'rotate'>;
      clipId: string;
      startPct: Point2D;
      startScaleX: number;
      startScaleY: number;
      startPosX: number;
      startPosY: number;
      geom: ClipVisualGeometry;
      lockUniform: boolean;
      historyStarted: boolean;
    }
  | {
      kind: 'rotate';
      pointerId: number;
      clipId: string;
      anchorPct: Point2D;
      startAngleDeg: number;
      startRotationDeg: number;
      historyStarted: boolean;
    }
  | {
      kind: 'corner';
      pointerId: number;
      corner: CornerId;
      clipId: string;
      geom: ClipVisualGeometry;
      linked: boolean;
      historyStarted: boolean;
    }
  | {
      kind: 'marquee';
      pointerId: number;
      startPct: Point2D;
      currentPct: Point2D;
      additive: boolean;
      baseSelectedIds: string[];
    };

function getKindIcon(kind: TimelineClip['kind']) {
  switch (kind) {
    case 'text':
      return Type;
    case 'image':
      return ImageIcon;
    case 'color':
      return Palette;
    case 'video':
    default:
      return Film;
  }
}

function getHandleCursor(handle: HandleId): string {
  switch (handle) {
    case 'nw':
    case 'se':
      return 'nwse-resize';
    case 'ne':
    case 'sw':
      return 'nesw-resize';
    case 'n':
    case 's':
      return 'ns-resize';
    case 'e':
    case 'w':
      return 'ew-resize';
    case 'rotate':
      return 'grab';
  }
}

export const PreviewSelectionOverlay: React.FC<PreviewSelectionOverlayProps> = ({
  project,
  currentTime,
  canvasW,
  canvasH,
  mediaMap,
  guides,
  previewTool,
  selectedClipIds,
  primarySelectedClipId,
  onSelectClips,
  onUpdateTransforms,
  onUpdateTextContent,
  onBeginHistoryBatch,
}) => {
  const overlayRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const [hoveredClipId, setHoveredClipId] = useState<string | null>(null);
  const [snapLineX, setSnapLineX] = useState<number | null>(null);
  const [snapLineY, setSnapLineY] = useState<number | null>(null);
  const [marqueeRect, setMarqueeRect] = useState<RectPct | null>(null);
  const [hud, setHud] = useState<{ x: number; y: number; text: string } | null>(null);
  const [layerPicker, setLayerPicker] = useState<{
    x: number;
    y: number;
    hits: ClipVisualGeometry[];
  } | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState('');
  const [activePointerHits, setActivePointerHits] = useState<ClipVisualGeometry[]>([]);

  const selectedSet = useMemo(() => new Set(selectedClipIds), [selectedClipIds]);

  const geometries = useMemo(
    () => computeVisibleClipGeometries(project, currentTime, canvasW, canvasH, mediaMap),
    [project, currentTime, canvasW, canvasH, mediaMap]
  );

  const selectedGeoms = useMemo(
    () => geometries.filter((g) => selectedSet.has(g.clipId)),
    [geometries, selectedSet]
  );

  const primaryGeom = useMemo(
    () =>
      (primarySelectedClipId && geometries.find((g) => g.clipId === primarySelectedClipId)) ||
      selectedGeoms[0] ||
      null,
    [geometries, primarySelectedClipId, selectedGeoms]
  );

  const hoveredGeom = useMemo(
    () =>
      hoveredClipId && !selectedSet.has(hoveredClipId)
        ? geometries.find((g) => g.clipId === hoveredClipId) || null
        : null,
    [geometries, hoveredClipId, selectedSet]
  );

  const editingGeom = useMemo(
    () => (editingTextId ? geometries.find((g) => g.clipId === editingTextId) || null : null),
    [editingTextId, geometries]
  );

  const clientToPct = useCallback((clientX: number, clientY: number): Point2D => {
    const el = overlayRef.current;
    if (!el) return { x: 50, y: 50 };
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { x: 50, y: 50 };
    return {
      x: ((clientX - rect.left) / rect.width) * 100,
      y: ((clientY - rect.top) / rect.height) * 100,
    };
  }, []);

  const commitTextEdit = useCallback(() => {
    if (!editingTextId) return;
    onBeginHistoryBatch();
    onUpdateTextContent(editingTextId, editingDraft);
    setEditingTextId(null);
  }, [editingDraft, editingTextId, onBeginHistoryBatch, onUpdateTextContent]);

  const openTextEditor = useCallback(
    (clipId: string) => {
      const clip = project.clips.find((c) => c.id === clipId);
      if (!clip || clip.kind !== 'text' || !clip.textStyle) return;
      const track = project.tracks.find((t) => t.id === clip.trackId);
      if (track?.locked) return;
      setLayerPicker(null);
      setEditingDraft(clip.textStyle.text);
      setEditingTextId(clipId);
    },
    [project.clips, project.tracks]
  );

  const startMoveDrag = useCallback(
    (e: React.PointerEvent, startPct: Point2D, targetIds: string[], primaryId: string) => {
      const origins: Array<{ clipId: string; startPosX: number; startPosY: number }> = [];
      for (const id of targetIds) {
        const g = geometries.find((item) => item.clipId === id);
        if (!g || g.locked) continue;
        origins.push({ clipId: id, startPosX: g.evalPosX, startPosY: g.evalPosY });
      }
      if (origins.length === 0) return;

      overlayRef.current?.setPointerCapture(e.pointerId);
      dragRef.current = {
        kind: 'move',
        pointerId: e.pointerId,
        startPct,
        origins,
        primaryId: origins.some((o) => o.clipId === primaryId) ? primaryId : origins[0].clipId,
        historyStarted: false,
        moved: false,
      };
    },
    [geometries]
  );

  const handleBackgroundPointerDown = (e: React.PointerEvent) => {
    if (previewTool === 'hand' || previewTool === 'crop') return;
    if (e.button === 2) return; // Handled by context menu
    if (editingTextId) {
      commitTextEdit();
    }
    setLayerPicker(null);

    const pct = clientToPct(e.clientX, e.clientY);
    const hits = hitTestPreviewPoint(pct.x, pct.y, geometries);
    setActivePointerHits(hits);

    if (hits.length === 0) {
      if (!e.ctrlKey && !e.metaKey && !e.shiftKey) {
        onSelectClips([], null);
      }
      overlayRef.current?.setPointerCapture(e.pointerId);
      dragRef.current = {
        kind: 'marquee',
        pointerId: e.pointerId,
        startPct: pct,
        currentPct: pct,
        additive: e.ctrlKey || e.metaKey || e.shiftKey,
        baseSelectedIds: selectedClipIds,
      };
      setMarqueeRect({ x: pct.x, y: pct.y, width: 0, height: 0 });
      return;
    }

    e.stopPropagation();

    // Alt+Click cycles through overlapping objects under pointer
    let picked = hits[0];
    if (e.altKey && hits.length > 1) {
      const idx = hits.findIndex((h) => h.clipId === primarySelectedClipId);
      picked = hits[(idx + 1) % hits.length];
    }

    // In Text tool mode, prefer text clips under the pointer
    if (previewTool === 'text') {
      const textHit = hits.find((h) => h.kind === 'text');
      if (textHit) picked = textHit;
    }

    let nextSelected: string[];
    let nextPrimary: string | null = picked.clipId;

    if (e.ctrlKey || e.metaKey) {
      if (selectedSet.has(picked.clipId)) {
        nextSelected = selectedClipIds.filter((id) => id !== picked.clipId);
        nextPrimary = nextSelected[nextSelected.length - 1] ?? null;
      } else {
        nextSelected = [...selectedClipIds, picked.clipId];
      }
      onSelectClips(nextSelected, nextPrimary);
      return;
    }

    if (e.shiftKey) {
      if (!selectedSet.has(picked.clipId)) {
        nextSelected = [...selectedClipIds, picked.clipId];
      } else {
        nextSelected = selectedClipIds;
      }
      onSelectClips(nextSelected, nextPrimary);
      if (!picked.locked && previewTool !== 'text') {
        startMoveDrag(e, pct, nextSelected, picked.clipId);
      }
      return;
    }

    // Single click: keep current group if clicking a member of an active multi-selection (for group drag)
    if (selectedSet.has(picked.clipId) && selectedClipIds.length > 1 && !e.altKey) {
      nextSelected = selectedClipIds;
    } else {
      nextSelected = [picked.clipId];
      onSelectClips(nextSelected, picked.clipId);
    }

    if (!picked.locked) {
      startMoveDrag(e, pct, nextSelected, picked.clipId);
    }
  };

  const handleHandlePointerDown = (
    e: React.PointerEvent,
    handle: HandleId,
    geom: ClipVisualGeometry
  ) => {
    if (geom.locked || previewTool === 'hand' || previewTool === 'crop') return;
    e.stopPropagation();
    e.preventDefault();
    setLayerPicker(null);
    const pct = clientToPct(e.clientX, e.clientY);
    overlayRef.current?.setPointerCapture(e.pointerId);

    if (handle === 'rotate') {
      const dx = ((pct.x - geom.anchorPct.x) / 100) * canvasW;
      const dy = ((pct.y - geom.anchorPct.y) / 100) * canvasH;
      dragRef.current = {
        kind: 'rotate',
        pointerId: e.pointerId,
        clipId: geom.clipId,
        anchorPct: geom.anchorPct,
        startAngleDeg: (Math.atan2(dy, dx) * 180) / Math.PI,
        startRotationDeg: geom.evalRotation,
        historyStarted: false,
      };
      return;
    }

    const clip = project.clips.find((c) => c.id === geom.clipId);
    dragRef.current = {
      kind: 'resize',
      pointerId: e.pointerId,
      handle,
      clipId: geom.clipId,
      startPct: pct,
      startScaleX: geom.evalScaleX,
      startScaleY: geom.evalScaleY,
      startPosX: geom.evalPosX,
      startPosY: geom.evalPosY,
      geom,
      lockUniform: Boolean(clip?.transform.lockScale ?? true),
      historyStarted: false,
    };
  };

  const handleCornerPointerDown = (
    e: React.PointerEvent,
    corner: CornerId,
    geom: ClipVisualGeometry
  ) => {
    if (geom.locked || previewTool === 'hand' || previewTool === 'crop') return;
    e.stopPropagation();
    e.preventDefault();
    setLayerPicker(null);
    const clip = project.clips.find((c) => c.id === geom.clipId);
    if (!clip) return;
    overlayRef.current?.setPointerCapture(e.pointerId);
    dragRef.current = {
      kind: 'corner',
      pointerId: e.pointerId,
      corner,
      clipId: geom.clipId,
      geom,
      linked: clip.transform.cornersLinked ?? true,
      historyStarted: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const pct = clientToPct(e.clientX, e.clientY);
    const drag = dragRef.current;

    if (!drag) {
      if (previewTool === 'hand' || previewTool === 'crop') {
        setHoveredClipId(null);
        return;
      }
      const hits = hitTestPreviewPoint(pct.x, pct.y, geometries);
      setHoveredClipId(hits[0]?.clipId ?? null);
      return;
    }

    if (drag.kind === 'marquee') {
      drag.currentPct = pct;
      const x = Math.min(drag.startPct.x, pct.x);
      const y = Math.min(drag.startPct.y, pct.y);
      const width = Math.abs(pct.x - drag.startPct.x);
      const height = Math.abs(pct.y - drag.startPct.y);
      setMarqueeRect({ x, y, width, height });
      return;
    }

    if (drag.kind === 'move') {
      let dxPct = pct.x - drag.startPct.x;
      let dyPct = pct.y - drag.startPct.y;

      if (!drag.moved && Math.hypot(dxPct, dyPct) < 0.35) return;
      if (!drag.historyStarted) {
        onBeginHistoryBatch();
        drag.historyStarted = true;
      }
      drag.moved = true;

      // Shift constrains drag to dominant axis
      if (e.shiftKey) {
        if (Math.abs(dxPct) >= Math.abs(dyPct)) dyPct = 0;
        else dxPct = 0;
      }

      const primaryOrigin = drag.origins.find((o) => o.clipId === drag.primaryId) ?? drag.origins[0];
      const rawPrimaryX = primaryOrigin.startPosX + dxPct;
      const rawPrimaryY = primaryOrigin.startPosY + dyPct;

      const snap = e.ctrlKey || e.metaKey
        ? { posX: clamp(rawPrimaryX, -100, 100), posY: clamp(rawPrimaryY, -100, 100), guideX: null, guideY: null }
        : applyCanvasSnap(rawPrimaryX, rawPrimaryY, guides);

      const appliedDx = snap.posX - primaryOrigin.startPosX;
      const appliedDy = snap.posY - primaryOrigin.startPosY;

      setSnapLineX(snap.guideX);
      setSnapLineY(snap.guideY);

      const updates: DirectTransformUpdate[] = drag.origins.map((o) => ({
        clipId: o.clipId,
        positionX: Number(clamp(o.startPosX + appliedDx, -100, 100).toFixed(2)),
        positionY: Number(clamp(o.startPosY + appliedDy, -100, 100).toFixed(2)),
      }));
      onUpdateTransforms(updates);
      setHud({
        x: clamp(pct.x + 2, 4, 82),
        y: clamp(pct.y - 6, 4, 92),
        text: `X ${snap.posX.toFixed(1)}% · Y ${snap.posY.toFixed(1)}%`,
      });
      return;
    }

    if (drag.kind === 'rotate') {
      if (!drag.historyStarted) {
        onBeginHistoryBatch();
        drag.historyStarted = true;
      }
      const nextRot = computeRotationFromPointer(
        drag.anchorPct,
        pct,
        canvasW,
        canvasH,
        drag.startAngleDeg,
        drag.startRotationDeg,
        e.shiftKey
      );
      onUpdateTransforms([{ clipId: drag.clipId, rotation: nextRot }]);
      setHud({
        x: clamp(pct.x + 2, 4, 84),
        y: clamp(pct.y - 6, 4, 92),
        text: `${nextRot.toFixed(1)}°`,
      });
      return;
    }

    if (drag.kind === 'resize') {
      if (!drag.historyStarted) {
        onBeginHistoryBatch();
        drag.historyStarted = true;
      }
      // Project pointer delta onto clip's rotated local X/Y axes (in canvas px)
      const dxPx = ((pct.x - drag.startPct.x) / 100) * canvasW;
      const dyPx = ((pct.y - drag.startPct.y) / 100) * canvasH;
      const rad = (-drag.geom.rotationDeg * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const localDx = dxPx * cos - dyPx * sin;
      const localDy = dxPx * sin + dyPx * cos;

      const h = drag.handle;
      const isCorner = h === 'nw' || h === 'ne' || h === 'se' || h === 'sw';
      const signX = h.includes('e') ? 1 : h.includes('w') ? -1 : 0;
      const signY = h.includes('s') ? 1 : h.includes('n') ? -1 : 0;

      const baseW = Math.max(20, drag.geom.localWidth);
      const baseH = Math.max(20, drag.geom.localHeight);

      let nextSX = drag.startScaleX;
      let nextSY = drag.startScaleY;

      // Symmetrical centered resize keeps anchor visually steady
      if (signX !== 0) {
        nextSX = drag.startScaleX + (signX * localDx * 2) / baseW;
      }
      if (signY !== 0) {
        nextSY = drag.startScaleY + (signY * localDy * 2) / baseH;
      }

      if (isCorner && (e.shiftKey || drag.lockUniform)) {
        const rx = nextSX / Math.max(0.05, drag.startScaleX);
        const ry = nextSY / Math.max(0.05, drag.startScaleY);
        const uniformRatio = Math.abs(rx - 1) >= Math.abs(ry - 1) ? rx : ry;
        nextSX = drag.startScaleX * uniformRatio;
        nextSY = drag.startScaleY * uniformRatio;
      }

      nextSX = Number(clamp(nextSX, 0.1, 5).toFixed(3));
      nextSY = Number(clamp(nextSY, 0.1, 5).toFixed(3));

      onUpdateTransforms([
        {
          clipId: drag.clipId,
          scaleX: nextSX,
          scaleY: nextSY,
        },
      ]);
      setHud({
        x: clamp(pct.x + 2, 4, 80),
        y: clamp(pct.y - 6, 4, 92),
        text: `${Math.round(nextSX * 100)}% × ${Math.round(nextSY * 100)}%`,
      });
      return;
    }

    if (drag.kind === 'corner') {
      if (!drag.historyStarted) {
        onBeginHistoryBatch();
        drag.historyStarted = true;
      }
      const g = drag.geom;
      const px = (pct.x / 100) * canvasW;
      const py = (pct.y / 100) * canvasH;
      const local = canvasPxToLocal(px, py, g);
      const minSide = Math.max(10, Math.min(g.localWidth, g.localHeight));

      let dX = 0;
      let dY = 0;
      if (drag.corner === 'tl') {
        dX = local.x - g.localLeft;
        dY = local.y - g.localTop;
      } else if (drag.corner === 'tr') {
        dX = g.localLeft + g.localWidth - local.x;
        dY = local.y - g.localTop;
      } else if (drag.corner === 'br') {
        dX = g.localLeft + g.localWidth - local.x;
        dY = g.localTop + g.localHeight - local.y;
      } else {
        dX = local.x - g.localLeft;
        dY = g.localTop + g.localHeight - local.y;
      }

      const rawDist = Math.max(0, Math.min(dX, dY));
      const pctRadius = Number(clamp((rawDist / minSide) * 100, 0, 50).toFixed(1));

      if (drag.linked) {
        onUpdateTransforms([
          {
            clipId: drag.clipId,
            cornerRadius: pctRadius,
            cornerRadiusTL: pctRadius,
            cornerRadiusTR: pctRadius,
            cornerRadiusBR: pctRadius,
            cornerRadiusBL: pctRadius,
          },
        ]);
      } else {
        const keyMap: Record<CornerId, keyof DirectTransformUpdate> = {
          tl: 'cornerRadiusTL',
          tr: 'cornerRadiusTR',
          br: 'cornerRadiusBR',
          bl: 'cornerRadiusBL',
        };
        onUpdateTransforms([{ clipId: drag.clipId, [keyMap[drag.corner]]: pctRadius }]);
      }
      setHud({
        x: clamp(pct.x + 2, 4, 80),
        y: clamp(pct.y - 6, 4, 92),
        text: drag.linked ? `Radius ${pctRadius.toFixed(1)}%` : `${drag.corner.toUpperCase()} ${pctRadius.toFixed(1)}%`,
      });
    }
  };

  const handlePointerUp = () => {
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.kind === 'marquee' && marqueeRect) {
      if (marqueeRect.width > 1 || marqueeRect.height > 1) {
        const inside = geometries
          .filter((g) => !g.locked && rectsIntersect(marqueeRect, g))
          .map((g) => g.clipId);
        const merged = drag.additive
          ? Array.from(new Set([...drag.baseSelectedIds, ...inside]))
          : inside;
        onSelectClips(merged, merged[merged.length - 1] ?? null);
      }
      setMarqueeRect(null);
    }
    dragRef.current = null;
    setSnapLineX(null);
    setSnapLineY(null);
    setHud(null);
  };

  const handleDoubleClick = (e: React.MouseEvent) => {
    if (previewTool === 'hand' || previewTool === 'crop') return;
    const pct = clientToPct(e.clientX, e.clientY);
    const hits = hitTestPreviewPoint(pct.x, pct.y, geometries);
    const textHit = hits.find((h) => h.kind === 'text');
    if (textHit) {
      e.stopPropagation();
      onSelectClips([textHit.clipId], textHit.clipId);
      openTextEditor(textHit.clipId);
    }
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    if (previewTool === 'hand' || previewTool === 'crop') return;
    const pct = clientToPct(e.clientX, e.clientY);
    const hits = hitTestPreviewPoint(pct.x, pct.y, geometries);
    if (hits.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      setLayerPicker({
        x: clamp(pct.x, 4, 62),
        y: clamp(pct.y, 4, 68),
        hits,
      });
    }
  };

  // Compute rotation stem endpoint above top-center edge of primary selection
  const rotateStem = useMemo(() => {
    if (!primaryGeom) return null;
    const topMid = primaryGeom.edgesPct[0];
    const center = primaryGeom.boxCenterPct;
    const dx = topMid.x - center.x;
    const dy = topMid.y - center.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    return {
      x1: topMid.x,
      y1: topMid.y,
      x2: clamp(topMid.x + ux * 6.5, 3, 97),
      y2: clamp(topMid.y + uy * 6.5, 4, 96),
    };
  }, [primaryGeom]);

  const showHandles =
    primaryGeom &&
    !primaryGeom.locked &&
    (previewTool === 'select' || previewTool === 'transform' || previewTool === 'text');

  // Compute interactive inner corner-radius drag dots for the primary selected visual clip
  const cornerHandles = useMemo(() => {
    if (!primaryGeom || !showHandles) return [];
    const clip = project.clips.find((c) => c.id === primaryGeom.clipId);
    if (!clip || clip.kind === 'audio') return [];
    if (clip.kind === 'text' && !clip.textStyle?.backgroundEnabled) return [];
    if (clip.transform.cornerBypass) return [];

    const localTime = clamp(currentTime - clip.startTime, 0, clip.duration);
    const evalT = evaluateTransform(clip, localTime);
    const radiiPct = resolveCornerRadiiPct(clip, evalT);
    const minSide = Math.max(20, Math.min(primaryGeom.localWidth, primaryGeom.localHeight));
    const minVisualOffset = minSide * 0.085;

    const defs: Array<{ id: CornerId; lx: number; ly: number; sx: number; sy: number; r: number }> = [
      { id: 'tl', lx: primaryGeom.localLeft, ly: primaryGeom.localTop, sx: 1, sy: 1, r: radiiPct[0] },
      { id: 'tr', lx: primaryGeom.localLeft + primaryGeom.localWidth, ly: primaryGeom.localTop, sx: -1, sy: 1, r: radiiPct[1] },
      { id: 'br', lx: primaryGeom.localLeft + primaryGeom.localWidth, ly: primaryGeom.localTop + primaryGeom.localHeight, sx: -1, sy: -1, r: radiiPct[2] },
      { id: 'bl', lx: primaryGeom.localLeft, ly: primaryGeom.localTop + primaryGeom.localHeight, sx: 1, sy: -1, r: radiiPct[3] },
    ];

    return defs.map((d) => {
      const inset = Math.max(minVisualOffset, (d.r / 100) * minSide * 0.78);
      const px = localToCanvasPx(d.lx + d.sx * inset, d.ly + d.sy * inset, primaryGeom);
      return {
        id: d.id,
        pctX: (px.x / Math.max(1, canvasW)) * 100,
        pctY: (px.y / Math.max(1, canvasH)) * 100,
        radiusPct: d.r,
      };
    });
  }, [primaryGeom, showHandles, project.clips, currentTime, canvasW, canvasH]);

  return (
    <div
      ref={overlayRef}
      onPointerDown={handleBackgroundPointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onDoubleClick={handleDoubleClick}
      onContextMenu={handleContextMenu}
      className={`absolute inset-0 select-none overflow-hidden z-20 ${
        previewTool === 'hand'
          ? 'pointer-events-none'
          : previewTool === 'text'
          ? 'cursor-text'
          : 'cursor-default'
      }`}
    >
      {/* Dynamic Magnetic Snap Lines */}
      {snapLineX !== null && (
        <div
          className="absolute top-0 bottom-0 w-px bg-[#e879f9] shadow-[0_0_6px_rgba(232,121,249,0.95)] pointer-events-none"
          style={{ left: `${snapLineX}%` }}
        />
      )}
      {snapLineY !== null && (
        <div
          className="absolute left-0 right-0 h-px bg-[#e879f9] shadow-[0_0_6px_rgba(232,121,249,0.95)] pointer-events-none"
          style={{ top: `${snapLineY}%` }}
        />
      )}

      {/* SVG Layer: Hover outline, selection bounding polygons, rotation stem, anchor crosshair */}
      <svg
        className="absolute inset-0 w-full h-full pointer-events-none"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
      >
        {/* Subtle hover outline on unselected object */}
        {hoveredGeom && (
          <polygon
            points={hoveredGeom.cornersPct.map((c) => `${c.x},${c.y}`).join(' ')}
            fill="rgba(168,85,247,0.06)"
            stroke="rgba(192,132,252,0.55)"
            strokeWidth={1.2}
            strokeDasharray="3 2"
            vectorEffect="non-scaling-stroke"
          />
        )}

        {/* Secondary selected objects */}
        {selectedGeoms.map((g) => {
          if (primaryGeom && g.clipId === primaryGeom.clipId) return null;
          return (
            <polygon
              key={`sec-${g.clipId}`}
              points={g.cornersPct.map((c) => `${c.x},${c.y}`).join(' ')}
              fill="rgba(168,85,247,0.08)"
              stroke={g.locked ? '#f59e0b' : '#a78bfa'}
              strokeWidth={1.2}
              strokeDasharray="3 2"
              vectorEffect="non-scaling-stroke"
            />
          );
        })}

        {/* Primary selected object outline */}
        {primaryGeom && (
          <>
            <polygon
              points={primaryGeom.cornersPct.map((c) => `${c.x},${c.y}`).join(' ')}
              fill="none"
              stroke={primaryGeom.locked ? '#f59e0b' : '#a855f7'}
              strokeWidth={1.5}
              strokeDasharray={primaryGeom.locked ? '4 2' : undefined}
              vectorEffect="non-scaling-stroke"
            />
            {showHandles && rotateStem && (
              <line
                x1={rotateStem.x1}
                y1={rotateStem.y1}
                x2={rotateStem.x2}
                y2={rotateStem.y2}
                stroke="#c084fc"
                strokeWidth={1.2}
                vectorEffect="non-scaling-stroke"
              />
            )}
          </>
        )}
      </svg>

      {/* Primary Object Center / Anchor Indicator */}
      {primaryGeom && (
        <div
          style={{ left: `${primaryGeom.anchorPct.x}%`, top: `${primaryGeom.anchorPct.y}%` }}
          className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none"
        >
          <div className="w-3 h-3 rounded-full border border-[#e9d5ff] bg-[#141320]/60 flex items-center justify-center shadow">
            <div className="w-1 h-1 rounded-full bg-[#c084fc]" />
          </div>
        </div>
      )}

      {/* Primary Object Locked Badge */}
      {primaryGeom && primaryGeom.locked && (
        <div
          style={{
            left: `${clamp(primaryGeom.cornersPct[0].x + 2, 2, 85)}%`,
            top: `${clamp(primaryGeom.cornersPct[0].y + 2, 2, 90)}%`,
          }}
          className="absolute flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/90 text-[#0b0a12] text-[9px] font-semibold pointer-events-none shadow"
        >
          <Lock className="w-2.5 h-2.5" />
          Locked
        </div>
      )}

      {/* 8 Resize Handles + Rotation Handle for Primary Selected Object */}
      {showHandles && primaryGeom && (
        <>
          {(
            [
              { id: 'nw' as const, pt: primaryGeom.cornersPct[0], isEdge: false },
              { id: 'ne' as const, pt: primaryGeom.cornersPct[1], isEdge: false },
              { id: 'se' as const, pt: primaryGeom.cornersPct[2], isEdge: false },
              { id: 'sw' as const, pt: primaryGeom.cornersPct[3], isEdge: false },
              { id: 'n' as const, pt: primaryGeom.edgesPct[0], isEdge: true },
              { id: 'e' as const, pt: primaryGeom.edgesPct[1], isEdge: true },
              { id: 's' as const, pt: primaryGeom.edgesPct[2], isEdge: true },
              { id: 'w' as const, pt: primaryGeom.edgesPct[3], isEdge: true },
            ] as const
          ).map(({ id, pt, isEdge }) => (
            <div
              key={id}
              onPointerDown={(e) => handleHandlePointerDown(e, id, primaryGeom)}
              style={{
                left: `${pt.x}%`,
                top: `${pt.y}%`,
                cursor: getHandleCursor(id),
              }}
              title={isEdge ? 'Drag to scale axis' : 'Drag to resize (Shift for uniform)'}
              className={`absolute -translate-x-1/2 -translate-y-1/2 pointer-events-auto border border-[#7c3aed] bg-white shadow-sm hover:scale-125 transition-transform ${
                isEdge ? 'w-2 h-2 rounded-[2px]' : 'w-2.5 h-2.5 rounded-[2px]'
              }`}
            />
          ))}

          {rotateStem && (
            <div
              onPointerDown={(e) => handleHandlePointerDown(e, 'rotate', primaryGeom)}
              style={{
                left: `${rotateStem.x2}%`,
                top: `${rotateStem.y2}%`,
                cursor: getHandleCursor('rotate'),
              }}
              title="Drag to rotate (Shift snaps 15°)"
              className="absolute -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-[#7c3aed] border-[1.5px] border-white shadow hover:scale-125 transition-transform pointer-events-auto flex items-center justify-center"
            >
              <div className="w-1 h-1 rounded-full bg-white" />
            </div>
          )}

          {/* Figma-style inner corner radius drag dots */}
          {cornerHandles.map((ch) => (
            <div
              key={`cr-${ch.id}`}
              onPointerDown={(e) => handleCornerPointerDown(e, ch.id, primaryGeom)}
              style={{
                left: `${ch.pctX}%`,
                top: `${ch.pctY}%`,
              }}
              title={`Drag inward to round ${ch.id.toUpperCase()} corner (${ch.radiusPct.toFixed(0)}%)`}
              className="absolute -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-[#1a162b]/90 border-[1.5px] border-[#d8b4fe] shadow hover:scale-125 hover:bg-[#a855f7] cursor-pointer transition-transform pointer-events-auto"
            />
          ))}
        </>
      )}

      {/* Overlapping Layers Quick Button (for single-click access without right-clicking) */}
      {activePointerHits.length > 1 && primaryGeom && !layerPicker && (
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() =>
            setLayerPicker({
              x: clamp(primaryGeom.boxCenterPct.x, 4, 62),
              y: clamp(primaryGeom.boxCenterPct.y, 6, 68),
              hits: activePointerHits,
            })
          }
          title="Pick from overlapping layers at last click (or Alt+Click to cycle)"
          className="absolute top-2 right-2 flex items-center gap-1 px-2 py-1 rounded bg-[#181626]/90 border border-[#4f46e5]/60 text-[10px] font-medium text-[#e9d5ff] hover:bg-[#2a2542] shadow-lg pointer-events-auto"
        >
          <Layers className="w-3 h-3 text-[#c084fc]" />
          <span>{activePointerHits.length} layers</span>
        </button>
      )}

      {/* Multi-Select Count Badge */}
      {selectedGeoms.length > 1 && (
        <div className="absolute top-2 left-2 px-2 py-0.5 rounded bg-[#7c3aed]/90 text-white text-[10px] font-medium shadow pointer-events-none">
          {selectedGeoms.length} selected
        </div>
      )}

      {/* Marquee Drag-Selection Rectangle */}
      {marqueeRect && (marqueeRect.width > 0.2 || marqueeRect.height > 0.2) && (
        <div
          style={{
            left: `${marqueeRect.x}%`,
            top: `${marqueeRect.y}%`,
            width: `${marqueeRect.width}%`,
            height: `${marqueeRect.height}%`,
          }}
          className="absolute border border-[#a855f7] bg-[#7c3aed]/15 pointer-events-none"
        />
      )}

      {/* Live Position / Scale / Rotation HUD Badge */}
      {hud && (
        <div
          style={{ left: `${hud.x}%`, top: `${hud.y}%` }}
          className="absolute px-2 py-0.5 rounded bg-[#141320]/92 border border-[#a855f7]/70 text-[10px] font-mono tabular-nums text-[#f3e8ff] shadow-lg pointer-events-none whitespace-nowrap"
        >
          {hud.text}
        </div>
      )}

      {/* Right-click / Layer-button Overlapping Object Picker Popover */}
      {layerPicker && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          style={{ left: `${layerPicker.x}%`, top: `${layerPicker.y}%` }}
          className="absolute w-48 rounded-lg bg-[#161425]/95 border border-[#3a345c] shadow-2xl p-1.5 z-40 pointer-events-auto"
        >
          <div className="flex items-center justify-between px-1.5 pb-1 mb-1 border-b border-[#292540]">
            <span className="text-[10px] font-semibold text-[#ede9fe] flex items-center gap-1">
              <Layers className="w-3 h-3 text-[#c084fc]" />
              Select Layer
            </span>
            <button
              type="button"
              onClick={() => setLayerPicker(null)}
              className="text-[11px] text-[#8e87b0] hover:text-white leading-none"
            >
              ×
            </button>
          </div>
          <div className="max-h-40 overflow-y-auto space-y-0.5">
            {layerPicker.hits.map((hit, idx) => {
              const Icon = getKindIcon(hit.kind);
              const isSelected = selectedSet.has(hit.clipId);
              return (
                <button
                  key={hit.clipId}
                  type="button"
                  onClick={() => {
                    onSelectClips([hit.clipId], hit.clipId);
                    setLayerPicker(null);
                  }}
                  className={`w-full px-2 py-1 rounded flex items-center justify-between gap-2 text-left text-[11px] transition-colors ${
                    isSelected
                      ? 'bg-[#7c3aed]/35 text-white border border-[#a855f7]/60'
                      : 'text-[#d4cff0] hover:bg-[#25213d] border border-transparent'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Icon className="w-3 h-3 shrink-0 text-[#c084fc]" />
                    <span className="truncate">{hit.name}</span>
                  </div>
                  <span className="text-[9px] font-mono text-[#948bb8] shrink-0">
                    {idx === 0 ? 'Top' : hit.trackName}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Inline Quick Text Editor Overlay (double-click any text clip) */}
      {editingTextId && editingGeom && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          style={{
            left: `${clamp(editingGeom.boxCenterPct.x, 12, 88)}%`,
            top: `${clamp(editingGeom.boxCenterPct.y, 12, 88)}%`,
          }}
          className="absolute -translate-x-1/2 -translate-y-1/2 z-50 pointer-events-auto"
        >
          <textarea
            autoFocus
            rows={Math.min(5, Math.max(1, editingDraft.split('\n').length))}
            value={editingDraft}
            onChange={(e) => setEditingDraft(e.target.value)}
            onBlur={commitTextEdit}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') {
                setEditingTextId(null);
              } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                commitTextEdit();
              }
            }}
            className="min-w-[180px] max-w-[320px] px-2.5 py-1.5 rounded-md bg-[#11101d]/95 border border-[#a855f7] text-[#f8f7ff] text-[13px] outline-none shadow-2xl resize-none"
            placeholder="Enter text..."
          />
          <div className="mt-1 text-[9px] text-center font-mono text-[#c4b5fd] bg-[#11101d]/85 rounded px-1.5 py-0.5">
            Ctrl+Enter to apply · Esc to cancel
          </div>
        </div>
      )}
    </div>
  );
};
