import { EasingType } from '../types/editor';

/**
 * Solves cubic-bezier(x1, y1, x2, y2) for a given progress t in [0, 1]
 * using a fast 6-iteration Newton-Raphson + bisection fallback.
 */
export function solveCubicBezier(
  t: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const xTarget = Math.max(0, Math.min(1, t));
  if (xTarget <= 0) return 0;
  if (xTarget >= 1) return 1;

  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;

  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;

  const sampleX = (u: number) => ((ax * u + bx) * u + cx) * u;
  const sampleY = (u: number) => ((ay * u + by) * u + cy) * u;
  const sampleDX = (u: number) => (3 * ax * u + 2 * bx) * u + cx;

  let u = xTarget;
  for (let i = 0; i < 6; i++) {
    const dx = sampleDX(u);
    if (Math.abs(dx) < 1e-5) break;
    const err = sampleX(u) - xTarget;
    if (Math.abs(err) < 1e-5) break;
    u = Math.max(0, Math.min(1, u - err / dx));
  }

  // Bisection fallback for extreme slopes
  let lo = 0;
  let hi = 1;
  if (Math.abs(sampleX(u) - xTarget) > 0.002) {
    u = xTarget;
    for (let i = 0; i < 12; i++) {
      const x = sampleX(u);
      if (Math.abs(x - xTarget) < 1e-5) break;
      if (x < xTarget) lo = u;
      else hi = u;
      u = (lo + hi) * 0.5;
    }
  }

  return sampleY(u);
}

export function applyEasing(
  t: number,
  easing: EasingType,
  bezier?: [number, number, number, number]
): number {
  const x = Math.max(0, Math.min(1, t));
  switch (easing) {
    case 'hold':
      return x >= 1 ? 1 : 0;
    case 'easeIn':
      return x * x * x;
    case 'easeOut':
      return 1 - Math.pow(1 - x, 3);
    case 'easeInOut':
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    case 'smooth':
      // Quintic smootherstep for ultra-soft cinematic acceleration
      return x * x * x * (x * (x * 6 - 15) + 10);
    case 'bezier': {
      const [x1, y1, x2, y2] = bezier || [0.42, 0, 0.58, 1];
      return solveCubicBezier(
        x,
        Math.max(0, Math.min(1, x1)),
        Math.max(-0.5, Math.min(1.5, y1)),
        Math.max(0, Math.min(1, x2)),
        Math.max(-0.5, Math.min(1.5, y2))
      );
    }
    case 'linear':
    default:
      return x;
  }
}

export const EASING_LABELS: Record<EasingType, string> = {
  hold: 'Hold (Step)',
  linear: 'Linear',
  easeIn: 'Ease In',
  easeOut: 'Ease Out',
  easeInOut: 'Ease In-Out',
  smooth: 'Smooth',
  bezier: 'Cubic Bézier',
};

export function defaultBezierFor(easing: EasingType): [number, number, number, number] {
  switch (easing) {
    case 'easeIn':
      return [0.42, 0, 1, 1];
    case 'easeOut':
      return [0, 0, 0.58, 1];
    case 'easeInOut':
      return [0.42, 0, 0.58, 1];
    case 'smooth':
      return [0.32, 0, 0.22, 1];
    case 'bezier':
      return [0.25, 0.1, 0.25, 1];
    case 'hold':
    case 'linear':
    default:
      return [0, 0, 1, 1];
  }
}
