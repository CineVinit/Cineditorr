import React, { useRef, useState } from 'react';
import { GuideSettings, TimelineClip } from '../types/editor';
import { clamp } from '../utils/format';

interface TextGuidesOverlayProps {
  guides: GuideSettings;
  selectedTextClip: TimelineClip | null;
  currentTime: number;
  onMoveTextPosition: (clipId: string, posX: number, posY: number) => void;
}

const SNAP_THRESHOLD = 2.2; // percent of frame

export const TextGuidesOverlay: React.FC<TextGuidesOverlayProps> = ({
  guides,
  selectedTextClip,
  currentTime,
  onMoveTextPosition,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const [snapX, setSnapX] = useState<number | null>(null);
  const [snapY, setSnapY] = useState<number | null>(null);
  const dragOriginRef = useRef<{
    clientX: number;
    clientY: number;
    startPosX: number;
    startPosY: number;
    clipId: string;
  } | null>(null);

  const isTextVisibleNow = Boolean(
    selectedTextClip &&
      selectedTextClip.kind === 'text' &&
      currentTime >= selectedTextClip.startTime &&
      currentTime <= selectedTextClip.startTime + selectedTextClip.duration
  );

  const marginX = clamp(selectedTextClip?.textStyle?.marginX ?? 5, 0, 25);
  const marginY = clamp(selectedTextClip?.textStyle?.marginY ?? 5, 0, 25);

  const snapTargetsX = [
    ...(guides.snapToCenter ? [0] : []),
    ...(guides.snapToGuides ? [-50 + marginX, 50 - marginX, -16.67, 16.67, -32, 32] : []),
  ];
  const snapTargetsY = [
    ...(guides.snapToCenter ? [0] : []),
    ...(guides.snapToGuides ? [-50 + marginY, 50 - marginY, -16.67, 16.67, -34, 34] : []),
  ];

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!selectedTextClip || !isTextVisibleNow) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragOriginRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      startPosX: selectedTextClip.transform.positionX,
      startPosY: selectedTextClip.transform.positionY,
      clipId: selectedTextClip.id,
    };
    setDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const origin = dragOriginRef.current;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!origin || !rect || rect.width <= 0 || rect.height <= 0) return;

    const dxPct = ((e.clientX - origin.clientX) / rect.width) * 100;
    const dyPct = ((e.clientY - origin.clientY) / rect.height) * 100;

    let nextX = clamp(origin.startPosX + dxPct, -95, 95);
    let nextY = clamp(origin.startPosY + dyPct, -95, 95);

    let hitX: number | null = null;
    for (const target of snapTargetsX) {
      if (Math.abs(nextX - target) <= SNAP_THRESHOLD) {
        nextX = target;
        hitX = target;
        break;
      }
    }
    let hitY: number | null = null;
    for (const target of snapTargetsY) {
      if (Math.abs(nextY - target) <= SNAP_THRESHOLD) {
        nextY = target;
        hitY = target;
        break;
      }
    }

    setSnapX(hitX);
    setSnapY(hitY);
    onMoveTextPosition(origin.clipId, Number(nextX.toFixed(1)), Number(nextY.toFixed(1)));
  };

  const handlePointerUp = () => {
    dragOriginRef.current = null;
    setDragging(false);
    setSnapX(null);
    setSnapY(null);
  };

  const handleLeftPct = selectedTextClip ? 50 + selectedTextClip.transform.positionX : 50;
  const handleTopPct = selectedTextClip ? 50 + selectedTextClip.transform.positionY : 50;

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 pointer-events-none select-none overflow-hidden"
    >
      {/* Grid overlay (rule of thirds + subtle 6-column grid) */}
      {guides.showGrid && (
        <svg className="absolute inset-0 w-full h-full" preserveAspectRatio="none">
          {[16.666, 33.333, 50, 66.666, 83.333].map((p) => (
            <line
              key={`gx-${p}`}
              x1={`${p}%`}
              y1="0%"
              x2={`${p}%`}
              y2="100%"
              stroke={Math.abs(p - 33.333) < 1 || Math.abs(p - 66.666) < 1 ? 'rgba(167,139,250,0.42)' : 'rgba(255,255,255,0.12)'}
              strokeWidth={1}
            />
          ))}
          {[16.666, 33.333, 50, 66.666, 83.333].map((p) => (
            <line
              key={`gy-${p}`}
              x1="0%"
              y1={`${p}%`}
              x2="100%"
              y2={`${p}%`}
              stroke={Math.abs(p - 33.333) < 1 || Math.abs(p - 66.666) < 1 ? 'rgba(167,139,250,0.42)' : 'rgba(255,255,255,0.12)'}
              strokeWidth={1}
            />
          ))}
        </svg>
      )}

      {/* Action & Title Safe Area guides */}
      {guides.showSafeArea && (
        <>
          <div
            className="absolute border border-dashed border-amber-300/45"
            style={{ inset: '5%' }}
          >
            <span className="absolute top-1 left-1.5 text-[9px] font-mono text-amber-200/70">
              Action Safe (90%)
            </span>
          </div>
          <div
            className="absolute border border-dashed border-sky-300/55"
            style={{ inset: '10%' }}
          >
            <span className="absolute top-1 left-1.5 text-[9px] font-mono text-sky-200/80">
              Title Safe (80%)
            </span>
          </div>
        </>
      )}

      {/* Static Center Guides */}
      {guides.showCenterGuides && (
        <>
          <div className="absolute top-0 bottom-0 left-1/2 -translate-x-px w-px bg-violet-400/50" />
          <div className="absolute left-0 right-0 top-1/2 -translate-y-px h-px bg-violet-400/50" />
        </>
      )}

      {/* Dynamic Magnetic Snap Lines while dragging */}
      {dragging && snapX !== null && (
        <div
          className="absolute top-0 bottom-0 w-px bg-[#e879f9] shadow-[0_0_6px_rgba(232,121,249,0.9)]"
          style={{ left: `${50 + snapX}%` }}
        />
      )}
      {dragging && snapY !== null && (
        <div
          className="absolute left-0 right-0 h-px bg-[#e879f9] shadow-[0_0_6px_rgba(232,121,249,0.9)]"
          style={{ top: `${50 + snapY}%` }}
        />
      )}

      {/* Direct Drag Anchor Handle for Selected Text Clip */}
      {isTextVisibleNow && selectedTextClip && (
        <div
          role="button"
          tabIndex={0}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          title="Drag to position text (snaps to center & guides)"
          style={{
            left: `${clamp(handleLeftPct, 4, 96)}%`,
            top: `${clamp(handleTopPct, 4, 96)}%`,
          }}
          className={`absolute -translate-x-1/2 -translate-y-1/2 pointer-events-auto cursor-move flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-[9px] font-mono transition-opacity ${
            dragging
              ? 'bg-[#7c3aed]/85 border-white text-white opacity-100 shadow-lg'
              : 'bg-[#141320]/70 border-[#a78bfa]/75 text-[#ede9fe] opacity-75 hover:opacity-100'
          }`}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-[#e879f9]" />
          {dragging
            ? `${selectedTextClip.transform.positionX.toFixed(0)}%, ${selectedTextClip.transform.positionY.toFixed(0)}%`
            : 'Move'}
        </div>
      )}
    </div>
  );
};
