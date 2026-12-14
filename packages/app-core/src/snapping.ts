/**
 * Snapping (plan §6.3): endpoint/midpoint/centre snap, then angle and length increments for the
 * free end of a line. All toggleable; the snapped result says what it snapped to so the UI can
 * draw an indicator.
 */

import type { Point } from './coords.ts';
import { dist } from './geometry.ts';
import { snapTargets, type SceneIndex, type SnapTarget } from './spatial.ts';

export interface SnapSettings {
  enabled: boolean;
  /** Point snap to endpoints and centres. */
  endpoints: boolean;
  midpoints: boolean;
  /** Length increment in metres (0 = off). */
  lengthStep: number;
  /** Angle increment in radians (0 = off). */
  angleStep: number;
  /** Point-snap radius in CSS pixels. */
  radiusPx: number;
}

export const DEFAULT_SNAP: SnapSettings = {
  enabled: true,
  endpoints: true,
  midpoints: true,
  lengthStep: 0.001,
  angleStep: (15 * Math.PI) / 180,
  radiusPx: 12,
};

export interface Snapped {
  point: Point;
  target?: SnapTarget;
  /** Which increments were applied to a line end. */
  angleSnapped?: boolean;
  lengthSnapped?: boolean;
}

/** Snap a free point to the nearest key point within the snap radius. */
export function snapPoint(
  p: Point,
  index: SceneIndex,
  s: SnapSettings,
  metresPerPx: number,
  exclude?: ReadonlySet<string>,
): Snapped {
  if (!s.enabled || (!s.endpoints && !s.midpoints)) return { point: p };
  const tol = s.radiusPx * metresPerPx;
  let best: SnapTarget | undefined;
  for (const t of snapTargets(index, p, tol, s)) {
    if (exclude?.has(t.entityId)) continue;
    // Prefer endpoints over midpoints and centres at similar distance.
    const d = dist(t.point, p) * (t.kind === 'endpoint' ? 0.8 : 1);
    if (!best || d < dist(best.point, p) * (best.kind === 'endpoint' ? 0.8 : 1)) best = t;
  }
  return best ? { point: best.point, target: best } : { point: p };
}

/**
 * Snap the free end of a line starting at `start`: key points first; otherwise round the angle to
 * the angle step and the length to the length step.
 */
export function snapLineEnd(
  start: Point,
  raw: Point,
  index: SceneIndex,
  s: SnapSettings,
  metresPerPx: number,
  exclude?: ReadonlySet<string>,
): Snapped {
  const pt = snapPoint(raw, index, s, metresPerPx, exclude);
  if (pt.target || !s.enabled) return pt;
  let angle = Math.atan2(raw.y - start.y, raw.x - start.x);
  let length = dist(start, raw);
  const out: Snapped = { point: raw };
  if (s.angleStep > 0) {
    angle = Math.round(angle / s.angleStep) * s.angleStep;
    out.angleSnapped = true;
  }
  if (s.lengthStep > 0 && length > 0) {
    length = Math.max(s.lengthStep, Math.round(length / s.lengthStep) * s.lengthStep);
    out.lengthSnapped = true;
  }
  out.point = { x: start.x + length * Math.cos(angle), y: start.y + length * Math.sin(angle) };
  return out;
}

/** Snap a radius to the length step. */
export function snapRadius(r: number, s: SnapSettings): number {
  if (!s.enabled || s.lengthStep <= 0 || r <= 0) return r;
  return Math.max(s.lengthStep, Math.round(r / s.lengthStep) * s.lengthStep);
}

/** Snap an angle to the angle step. */
export function snapAngle(t: number, s: SnapSettings): number {
  if (!s.enabled || s.angleStep <= 0) return t;
  return Math.round(t / s.angleStep) * s.angleStep;
}
