import React, { useRef } from 'react';
import { EasingType } from '../types/editor';
import { applyEasing, defaultBezierFor } from '../engine/interpolation';
import { clamp } from '../utils/format';

interface CurveEditorProps {
  easing: EasingType;
  bezier?: [number, number, number, number];
  onChangeBezier: (next: [number, number, number, number]) => void;
  size?: number;
}

export const CurveEditor: React.FC<CurveEditorProps> = ({
  easing,
  bezier,
  onChangeBezier,
  size = 136,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const pad = 16;
  const inner = size - pad * 2;
  const pts = bezier || defaultBezierFor(easing);
  const [x1, y1, x2, y2] = pts;

  const toX = (nx: number) => pad + nx * inner;
  const toY = (ny: number) => pad + (1 - ny) * inner;

  const startHandleDrag = (e: React.PointerEvent, which: 1 | 2) => {
    e.preventDefault();
    e.stopPropagation();
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();

    const onMove = (ev: PointerEvent) => {
      const nx = clamp((ev.clientX - rect.left - pad) / inner, 0, 1);
      const ny = clamp(1 - (ev.clientY - rect.top - pad) / inner, -0.35, 1.35);
      if (which === 1) {
        onChangeBezier([Number(nx.toFixed(2)), Number(ny.toFixed(2)), x2, y2]);
      } else {
        onChangeBezier([x1, y1, Number(nx.toFixed(2)), Number(ny.toFixed(2))]);
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const samples = 30;
  const pathPoints: string[] = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const y = applyEasing(t, easing, pts);
    pathPoints.push(`${i === 0 ? 'M' : 'L'}${toX(t).toFixed(1)},${toY(y).toFixed(1)}`);
  }

  return (
    <div className="inline-flex flex-col items-center gap-1 select-none">
      <svg
        ref={svgRef}
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="rounded-md bg-[#0f0e19] border border-[#2a2640] touch-none"
      >
        <defs>
          <filter id="ceCurveGlow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        {/* Grid */}
        <rect x={pad} y={pad} width={inner} height={inner} fill="none" stroke="#242038" />
        <line
          x1={pad}
          y1={toY(0.5)}
          x2={pad + inner}
          y2={toY(0.5)}
          stroke="#1f1b32"
          strokeDasharray="2 2"
        />
        <line
          x1={toX(0.5)}
          y1={pad}
          x2={toX(0.5)}
          y2={pad + inner}
          stroke="#1f1b32"
          strokeDasharray="2 2"
        />
        {/* Linear reference */}
        <line
          x1={toX(0)}
          y1={toY(0)}
          x2={toX(1)}
          y2={toY(1)}
          stroke="#312c4d"
          strokeDasharray="3 3"
        />

        {/* Handle tangent lines */}
        <line
          x1={toX(0)}
          y1={toY(0)}
          x2={toX(x1)}
          y2={toY(y1)}
          stroke="#a78bfa"
          strokeOpacity={0.6}
        />
        <line
          x1={toX(1)}
          y1={toY(1)}
          x2={toX(x2)}
          y2={toY(y2)}
          stroke="#f59e0b"
          strokeOpacity={0.55}
        />

        {/* Actual evaluated easing curve */}
        <path
          d={pathPoints.join(' ')}
          fill="none"
          stroke="#a855f7"
          strokeWidth="2.2"
          strokeLinecap="round"
          filter="url(#ceCurveGlow)"
        />

        {/* Endpoints */}
        <circle cx={toX(0)} cy={toY(0)} r={3} fill="#f5f3ff" />
        <circle cx={toX(1)} cy={toY(1)} r={3} fill="#f5f3ff" />

        {/* Draggable control handles */}
        <circle
          cx={toX(x1)}
          cy={toY(y1)}
          r={5.5}
          fill="#8b5cf6"
          stroke="#ffffff"
          strokeWidth="1.5"
          className="cursor-grab active:cursor-grabbing"
          onPointerDown={(e) => startHandleDrag(e, 1)}
        />
        <circle
          cx={toX(x2)}
          cy={toY(y2)}
          r={5.5}
          fill="#f59e0b"
          stroke="#ffffff"
          strokeWidth="1.5"
          className="cursor-grab active:cursor-grabbing"
          onPointerDown={(e) => startHandleDrag(e, 2)}
        />
      </svg>
      <div className="font-mono tabular-nums text-[9px] text-[#8d86b0]">
        ({x1.toFixed(2)}, {y1.toFixed(2)}) · ({x2.toFixed(2)}, {y2.toFixed(2)})
      </div>
    </div>
  );
};
