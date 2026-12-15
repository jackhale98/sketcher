/**
 * The range dial (owner feedback, G3): a joint's range set by dragging two handles on a large
 * abstract joint, instead of typing numbers. DOM-free maths for it: where the moving part's arm
 * points, which coordinate a dial angle means, and where to drag the part to preview a coordinate.
 */
import type { ProjectDocument } from '@mechsketch/schema';
import { bodyById, partBox } from './bodies.ts';
import { bodyPointToWorld, type Point } from './coords.ts';
import { jointCoordinate, refPoint } from './mechanism.ts';

export interface RangeDial {
  jointId: string;
  /** angle: a pin (revolute); line: a slider or pin in a straight slot. */
  kind: 'angle' | 'line';
  /** The part that moves when the joint's coordinate changes (bodyB). */
  bodyId: string;
  /** The joint's coordinate now (rad or m). */
  current: number;
  /** World angle of the part's arm (angle) or of the slide axis (line), at `current`. */
  ref: number;
  /** World point of the joint now: the pin centre, or the sliding pin. */
  centre: Point;
  /** A world point fixed to the moving part, dragged to preview a coordinate. */
  grab: Point;
}

/** The dial for a joint, or why it has none. */
export function rangeDialFor(doc: ProjectDocument, jointId: string): RangeDial | string {
  const j = doc.model.joints.find((x) => x.id === jointId);
  if (!j) return 'That joint no longer exists.';
  const a = bodyById(doc, j.bodyA);
  const b = bodyById(doc, j.bodyB);
  const current = jointCoordinate(doc, j);
  if (!a || !b || current === null) return 'This joint’s points are missing.';
  if (j.kind === 'revolute') {
    const pb = refPoint(b, j.pointB);
    if (!pb) return 'This joint’s points are missing.';
    const centre = bodyPointToWorld(b.pose, pb[0], pb[1]);
    // The arm: towards the far side of the part; a part centred on its pin (a wheel, a gear)
    // uses its own x axis.
    const box = partBox(doc, b.id);
    const corners = [
      { x: box.minX, y: box.minY },
      { x: box.maxX, y: box.minY },
      { x: box.minX, y: box.maxY },
      { x: box.maxX, y: box.maxY },
    ];
    const reach = Math.max(...corners.map((c) => Math.hypot(c.x - centre.x, c.y - centre.y)), 1e-3);
    const mid = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
    const off = Math.hypot(mid.x - centre.x, mid.y - centre.y);
    const ref = off > reach * 0.15 ? Math.atan2(mid.y - centre.y, mid.x - centre.x) : b.pose.theta;
    const grab = { x: centre.x + reach * Math.cos(ref), y: centre.y + reach * Math.sin(ref) };
    return { jointId, kind: 'angle', bodyId: b.id, current, ref, centre, grab };
  }
  if (j.kind === 'prismatic' || j.kind === 'pinInSlot') {
    const pa = refPoint(a, j.kind === 'prismatic' ? j.pointA : j.slotStart);
    const pb = refPoint(b, j.kind === 'prismatic' ? j.pointB : j.pin);
    if (!pa || !pb) return 'This joint’s points are missing.';
    let dir: number;
    if (j.kind === 'prismatic') dir = j.axisAngle;
    else {
      const s1 = refPoint(a, j.slotEnd);
      if (!s1) return 'This joint’s points are missing.';
      dir = Math.atan2(s1[1] - pa[1], s1[0] - pa[0]);
    }
    const centre = bodyPointToWorld(b.pose, pb[0], pb[1]);
    return { jointId, kind: 'line', bodyId: b.id, current, ref: a.pose.theta + dir, centre, grab: centre };
  }
  return 'Set this joint’s range with the numbers.';
}

/** Where the dial draws a coordinate: a world angle (angle dials). */
export function dialAngle(d: RangeDial, c: number): number {
  return d.ref + (c - d.current);
}

/**
 * The coordinate a dial angle means, taken as the turn nearest `prev` (so a handle dragged past
 * a full turn keeps counting), rounded to `step` (rad; 0 for none).
 */
export function coordinateAtDialAngle(d: RangeDial, angle: number, prev: number, step = 0): number {
  let c = d.current + (angle - d.ref);
  c += 2 * Math.PI * Math.round((prev - c) / (2 * Math.PI));
  return step > 0 ? Math.round(c / step) * step : c;
}

/** Where the part's grab point goes for coordinate `c` (world), to preview the mechanism there. */
export function dialTarget(d: RangeDial, c: number): Point {
  const t = c - d.current;
  if (d.kind === 'line') return { x: d.grab.x + t * Math.cos(d.ref), y: d.grab.y + t * Math.sin(d.ref) };
  const dx = d.grab.x - d.centre.x;
  const dy = d.grab.y - d.centre.y;
  const cs = Math.cos(t);
  const sn = Math.sin(t);
  return { x: d.centre.x + cs * dx - sn * dy, y: d.centre.y + sn * dx + cs * dy };
}

/**
 * The span a line dial's track shows (m): the current position and both ends with room to drag
 * beyond them, at least ±`minHalf` around the current position.
 */
export function lineTrack(d: RangeDial, ends: readonly number[], minHalf = 0.05): { lo: number; hi: number } {
  const xs = [d.current, ...ends.filter(Number.isFinite)];
  const lo = Math.min(...xs);
  const hi = Math.max(...xs);
  const half = Math.max(minHalf, ((hi - lo) / 2) * 1.4);
  const mid = (lo + hi) / 2;
  return { lo: mid - half, hi: mid + half };
}
