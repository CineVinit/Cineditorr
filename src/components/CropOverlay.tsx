import React, { useRef } from 'react';
import { CropAspectPreset } from '../types/editor';
import { NormalizedRect } from '../engine/renderer';
import { clamp } from '../utils/format';

export interface CropRect {
  x: number; // 0..95 (%)
  y: number; // 0..95 (%)
  width: number; // 5..100 (%)
  height: number; // 5..100 (%)
}

type HandleDir = 'nw' | 'n' | 'ne' | 'w' | 'e' | 'sw' | 's' | 'se' | 'move';

interface CropOverlayProps {
  /** Exact fitted media box inside the preview monitor (0..100 % of canvas) */
  mediaBox: NormalizedRect;
  /** Natural media pixel dimensions used for aspect ratio locking & pixel readout */
  naturalWidth: number;
  naturalHeight: number;
  /** Current crop rect relative to the media (0..100 %) */
  crop: CropRect;
  aspectPreset: CropAspectPreset;
  onChangeCrop: (next: CropRect) => void;
  onDragStart?: () => void;
}

const MIN_SIZE = 5;

export function getPresetTargetRatio(
  preset: CropAspectPreset,
  naturalWidth: number,
  naturalHeight: number
): number | null {
  const natRatio = Math.max(0.05, naturalWidth / Math.max(1, naturalHeight));
  switch (preset) {
    case 'original':
      return natRatio;
    case '16:9':
      return 16 / 9;
    case '9:16':
      return 9 / 16;
    case '1:1':
      return 1;
    case '4:3':
      return 4 / 3;
    case '3:4':
      return 3 / 4;
    case 'free':
    default:
      return null;
  }
}

export function fitCropRectToAspect(
  crop: CropRect,
  preset: CropAspectPreset,
  naturalWidth: number,
  naturalHeight: number
): CropRect {
  const targetRatio = getPresetTargetRatio(preset, naturalWidth, naturalHeight);
  if (!targetRatio) return crop;

  const natRatio = Math.max(0.05, naturalWidth / Math.max(1, naturalHeight));
  const pctRatio = targetRatio / natRatio;
  const cx = crop.x + crop.width / 2;
  const cy = crop.y + crop.height / 2;

  let w = crop.width;
  let h = w / pctRatio;
  if (h > 100) {
    h = 100;
    w = h * pctRatio;
  }
  if (w > 100) {
    w = 100;
    h = w / pctRatio;
  }
  w = clamp(w, MIN_SIZE, 100);
  h = clamp(h, MIN_SIZE, 100);
  const x = clamp(cx - w / 2, 0, 100 - w);
  const y = clamp(cy - h / 2, 0, 100 - h);

  return {
    x: Number(x.toFixed(2)),
    y: Number(y.toFixed(2)),
    width: Number(w.toFixed(2)),
    height: Number(h.toFixed(2)),
  };
}

export const CropOverlay: React.FC<CropOverlayProps> = ({
  mediaBox,
  naturalWidth,
  naturalHeight,
  crop,
  aspectPreset,
  onChangeCrop,
  onDragStart,
}) => {
  const boxRef = useRef<HTMLDivElement>(null);

  const startDrag = (e: React.PointerEvent, dir: HandleDir) => {
    e.preventDefault();
    e.stopPropagation();
    const container = boxRef.current;
    if (!container) return;

    onDragStart?.();
    const rect = container.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const init = { ...crop };
    const natRatio = Math.max(0.05, naturalWidth / Math.max(1, naturalHeight));
    const targetRatio = getPresetTargetRatio(aspectPreset, naturalWidth, naturalHeight);
    const pctRatio = targetRatio ? targetRatio / natRatio : null;

    const handleMove = (ev: PointerEvent) => {
      const dxPct = ((ev.clientX - startX) / Math.max(1, rect.width)) * 100;
      const dyPct = ((ev.clientY - startY) / Math.max(1, rect.height)) * 100;

      if (dir === 'move') {
        onChangeCrop({
          x: Number(clamp(init.x + dxPct, 0, 100 - init.width).toFixed(2)),
          y: Number(clamp(init.y + dyPct, 0, 100 - init.height).toFixed(2)),
          width: init.width,
          height: init.height,
        });
        return;
      }

      let left = init.x;
      let top = init.y;
      let right = init.x + init.width;
      let bottom = init.y + init.height;

      if (dir.includes('w')) left = clamp(init.x + dxPct, 0, right - MIN_SIZE);
      if (dir.includes('e')) right = clamp(init.x + init.width + dxPct, left + MIN_SIZE, 100);
      if (dir.includes('n')) top = clamp(init.y + dyPct, 0, bottom - MIN_SIZE);
      if (dir.includes('s')) bottom = clamp(init.y + init.height + dyPct, top + MIN_SIZE, 100);

      if (pctRatio) {
        let w = right - left;
        let h = bottom - top;

        if (dir === 'n' || dir === 's') {
          const cx = (left + right) / 2;
          w = clamp(h * pctRatio, MIN_SIZE, 100);
          h = w / pctRatio;
          left = clamp(cx - w / 2, 0, 100 - w);
          right = left + w;
          if (dir === 'n') top = clamp(bottom - h, 0, bottom - MIN_SIZE);
          else bottom = clamp(top + h, top + MIN_SIZE, 100);
        } else if (dir === 'w' || dir === 'e') {
          const cy = (top + bottom) / 2;
          h = clamp(w / pctRatio, MIN_SIZE, 100);
          w = h * pctRatio;
          top = clamp(cy - h / 2, 0, 100 - h);
          bottom = top + h;
          if (dir === 'w') left = clamp(right - w, 0, right - MIN_SIZE);
          else right = clamp(left + w, left + MIN_SIZE, 100);
        } else {
          const maxH = dir.includes('n') ? bottom : 100 - top;
          const maxW = dir.includes('w') ? right : 100 - left;
          h = w / pctRatio;
          if (h > maxH) {
            h = maxH;
            w = h * pctRatio;
          }
          if (w > maxW) {
            w = maxW;
            h = w / pctRatio;
          }
          w = Math.max(MIN_SIZE, w);
          h = Math.max(MIN_SIZE, h);
          if (dir.includes('w')) left = right - w;
          else right = left + w;
          if (dir.includes('n')) top = bottom - h;
          else bottom = top + h;
        }
      }

      const finalX = clamp(left, 0, 100 - MIN_SIZE);
      const finalY = clamp(top, 0, 100 - MIN_SIZE);
      const finalW = clamp(right - finalX, MIN_SIZE, 100 - finalX);
      const finalH = clamp(bottom - finalY, MIN_SIZE, 100 - finalY);

      onChangeCrop({
        x: Number(finalX.toFixed(2)),
        y: Number(finalY.toFixed(2)),
        width: Number(finalW.toFixed(2)),
        height: Number(finalH.toFixed(2)),
      });
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  const pxW = Math.max(1, Math.round((crop.width / 100) * naturalWidth));
  const pxH = Math.max(1, Math.round((crop.height / 100) * naturalHeight));

  const handles: { dir: HandleDir; style: React.CSSProperties; cursor: string; shape: 'corner' | 'h' | 'v' }[] = [
    { dir: 'nw', style: { left: 0, top: 0 }, cursor: 'nwse-resize', shape: 'corner' },
    { dir: 'n', style: { left: '50%', top: 0 }, cursor: 'ns-resize', shape: 'h' },
    { dir: 'ne', style: { left: '100%', top: 0 }, cursor: 'nesw-resize', shape: 'corner' },
    { dir: 'w', style: { left: 0, top: '50%' }, cursor: 'ew-resize', shape: 'v' },
    { dir: 'e', style: { left: '100%', top: '50%' }, cursor: 'ew-resize', shape: 'v' },
    { dir: 'sw', style: { left: 0, top: '100%' }, cursor: 'nesw-resize', shape: 'corner' },
    { dir: 's', style: { left: '50%', top: '100%' }, cursor: 'ns-resize', shape: 'h' },
    { dir: 'se', style: { left: '100%', top: '100%' }, cursor: 'nwse-resize', shape: 'corner' },
  ];

  return (
    <div
      ref={boxRef}
      style={{
        left: `${mediaBox.x}%`,
        top: `${mediaBox.y}%`,
        width: `${mediaBox.width}%`,
        height: `${mediaBox.height}%`,
      }}
      className="absolute select-none touch-none z-20"
    >
      {/* Darkened outside scrim with crisp SVG cutout */}
      <svg
        className="absolute inset-0 w-full h-full pointer-events-none"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path
          fill="rgba(7,6,14,0.68)"
          fillRule="evenodd"
          d={`M0,0 H100 V100 H0 Z M${crop.x},${crop.y} H${crop.x + crop.width} V${crop.y + crop.height} H${crop.x} Z`}
        />
      </svg>

      {/* Active Crop Rectangle — crisp white border matching Movavi-style showcase */}
      <div
        onPointerDown={(e) => startDrag(e, 'move')}
        style={{
          left: `${crop.x}%`,
          top: `${crop.y}%`,
          width: `${crop.width}%`,
          height: `${crop.height}%`,
        }}
        className="absolute border-2 border-white cursor-move shadow-[0_0_0_1px_rgba(0,0,0,0.5)]"
      >
        {/* Subtle rule of thirds grid */}
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/25" />
          <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/25" />
          <div className="absolute top-1/3 left-0 right-0 h-px bg-white/25" />
          <div className="absolute top-2/3 left-0 right-0 h-px bg-white/25" />
        </div>

        {/* Live pixel dimensions readout */}
        <div className="absolute left-2 bottom-2 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono tabular-nums text-white pointer-events-none whitespace-nowrap">
          {pxW} × {pxH}
        </div>

        {/* 8 Chunky Crisp White Handles */}
        {handles.map(({ dir, style, cursor, shape }) => (
          <div
            key={dir}
            onPointerDown={(e) => startDrag(e, dir)}
            style={{ ...style, cursor }}
            title={`Drag to resize crop (${dir.toUpperCase()})`}
            className="absolute -translate-x-1/2 -translate-y-1/2 flex items-center justify-center w-7 h-7 z-30"
          >
            {shape === 'corner' ? (
              <div className="w-3.5 h-3.5 bg-white border border-black/40 rounded-[2px] shadow-md" />
            ) : shape === 'h' ? (
              <div className="w-6 h-2 bg-white border border-black/40 rounded-full shadow-md" />
            ) : (
              <div className="w-2 h-6 bg-white border border-black/40 rounded-full shadow-md" />
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
