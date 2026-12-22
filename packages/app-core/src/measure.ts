/**
 * Pinned measurements (plan §6.4): resolution of stable references to world points, evaluation,
 * broken-reference detection and target checks. References to part geometry follow the part.
 */

import type { LineRef, Measurement, PointRef, ProjectDocument } from '@mechsketch/schema';
import { bodyById, worldEntity } from './bodies.ts';
import { clearance, type ClearanceResult } from './clearance.ts';
import { samePlane } from './layers.ts';
import { bodyPointToWorld, type Point } from './coords.ts';
import { primitiveKeyPoints } from './document.ts';
import { freeName } from './names.ts';

/** Default simplification tolerance for freehand strokes in clearance (m). */
export const DEFAULT_STROKE_TOLERANCE = 1e-4;

export function resolvePoint(doc: ProjectDocument, r: PointRef): Point | null {
  switch (r.kind) {
    case 'world':
      return { x: r.x, y: r.y };
    case 'bodyPoint': {
      const b = bodyById(doc, r.bodyId);
      const p = b?.referencePoints.find((q) => q.id === r.pointId);
      return b && p ? bodyPointToWorld(b.pose, p.x, p.y) : null;
    }
    case 'primitivePoint': {
      const p0 = doc.sketch.primitives.find((q) => q.id === r.primitiveId);
      if (!p0) return null;
      const p = worldEntity(doc, { kind: 'primitive', value: p0 }).value as typeof p0;
      const kp = primitiveKeyPoints(p).find((k) => k.role === r.role);
      return kp?.point ?? null;
    }
  }
}

export function resolveLine(doc: ProjectDocument, r: LineRef): { a: Point; b: Point } | null {
  const p0 = doc.sketch.primitives.find((q) => q.id === r.primitiveId);
  if (p0?.kind !== 'segment') return null;
  const p = worldEntity(doc, { kind: 'primitive', value: p0 }).value as typeof p0;
  return { a: p.start, b: p.end };
}

export type MeasureValue =
  | { kind: 'distance'; value: number; from: Point; to: Point; toLine?: { a: Point; b: Point } }
  | { kind: 'delta'; dx: number; dy: number; from: Point; to: Point }
  | {
      kind: 'angle';
      value: number;
      vertex: Point;
      rayA: Point;
      rayB: Point;
      /** For an angle between two lines: the lines themselves (to draw extensions to the vertex). */
      lines?: [{ a: Point; b: Point }, { a: Point; b: Point }];
    }
  | { kind: 'position'; x: number; y: number }
  | { kind: 'clearance'; value: number; result: ClearanceResult };

export interface Evaluated {
  id: string;
  broken: boolean;
  /** Why the measurement is broken or has no value. */
  reason?: string;
  value?: MeasureValue;
  /** The single number a target applies to (distance, angle, clearance). */
  scalar: number | null;
  status: 'pass' | 'fail' | null;
}

function footOnLine(p: Point, a: Point, b: Point): Point {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2;
  return { x: a.x + t * dx, y: a.y + t * dy };
}

function lineIntersection(a1: Point, a2: Point, b1: Point, b2: Point): Point | null {
  const rx = a2.x - a1.x,
    ry = a2.y - a1.y,
    sx = b2.x - b1.x,
    sy = b2.y - b1.y;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-18) return null;
  const t = ((b1.x - a1.x) * sy - (b1.y - a1.y) * sx) / den;
  return { x: a1.x + t * rx, y: a1.y + t * ry };
}

function compute(doc: ProjectDocument, m: Measurement): MeasureValue | string {
  switch (m.kind) {
    case 'distance': {
      const from = resolvePoint(doc, m.from);
      if (!from) return 'its first point was deleted';
      if (m.to.kind === 'segment') {
        const line = resolveLine(doc, m.to);
        if (!line) return 'its line was deleted';
        const foot = footOnLine(from, line.a, line.b);
        return {
          kind: 'distance',
          value: Math.hypot(foot.x - from.x, foot.y - from.y),
          from,
          to: foot,
          toLine: line,
        };
      }
      const to = resolvePoint(doc, m.to);
      if (!to) return 'its second point was deleted';
      return { kind: 'distance', value: Math.hypot(to.x - from.x, to.y - from.y), from, to };
    }
    case 'delta': {
      const from = resolvePoint(doc, m.from);
      const to = resolvePoint(doc, m.to);
      if (!from || !to) return 'a point it measures was deleted';
      return { kind: 'delta', dx: to.x - from.x, dy: to.y - from.y, from, to };
    }
    case 'position': {
      const p = resolvePoint(doc, m.point);
      if (!p) return 'its point was deleted';
      return { kind: 'position', x: p.x, y: p.y };
    }
    case 'angle': {
      if (m.between.kind === 'points') {
        const v = resolvePoint(doc, m.between.vertex);
        const a = resolvePoint(doc, m.between.armA);
        const b = resolvePoint(doc, m.between.armB);
        if (!v || !a || !b) return 'a point it measures was deleted';
        const ax = a.x - v.x,
          ay = a.y - v.y,
          bx = b.x - v.x,
          by = b.y - v.y;
        return {
          kind: 'angle',
          value: Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by)),
          vertex: v,
          rayA: a,
          rayB: b,
        };
      }
      const A = resolveLine(doc, m.between.lineA);
      const B = resolveLine(doc, m.between.lineB);
      if (!A || !B) return 'a line it measures was deleted';
      const ux = A.b.x - A.a.x,
        uy = A.b.y - A.a.y,
        vx = B.b.x - B.a.x,
        vy = B.b.y - B.a.y;
      const t = Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)); // [0, π]
      const acute = Math.min(t, Math.PI - t); // lines are undirected
      const vertex = lineIntersection(A.a, A.b, B.a, B.b) ?? {
        x: (A.a.x + A.b.x + B.a.x + B.b.x) / 4,
        y: (A.a.y + A.b.y + B.a.y + B.b.y) / 4,
      };
      const far = (l: { a: Point; b: Point }) =>
        Math.hypot(l.a.x - vertex.x, l.a.y - vertex.y) > Math.hypot(l.b.x - vertex.x, l.b.y - vertex.y)
          ? l.a
          : l.b;
      const rayA = far(A);
      let rayB = far(B);
      // Draw the acute angle: mirror B's ray through the vertex if the rays make the obtuse one.
      const ra = Math.atan2(rayA.y - vertex.y, rayA.x - vertex.x);
      const rb = Math.atan2(rayB.y - vertex.y, rayB.x - vertex.x);
      if (Math.abs(Math.atan2(Math.sin(rb - ra), Math.cos(rb - ra))) > Math.PI / 2 + 1e-12) {
        rayB = { x: 2 * vertex.x - rayB.x, y: 2 * vertex.y - rayB.y };
      }
      return { kind: 'angle', value: acute, vertex, rayA, rayB, lines: [A, B] };
    }
    case 'clearance': {
      if (m.bodyA === m.bodyB) return 'both sides are the same part';
      if (!bodyById(doc, m.bodyA) || !bodyById(doc, m.bodyB)) return 'a part it measures was deleted';
      // Parts on planes that don't overlap in depth pass over each other: no clearance to keep.
      if (!samePlane(doc, m.bodyA, m.bodyB)) return 'on different planes: they pass over each other';
      const r = clearance(doc, m.bodyA, m.bodyB, m.strokeTolerance);
      if (!r) return 'a part it measures has no geometry';
      return { kind: 'clearance', value: r.distance, result: r };
    }
  }
}

export function scalarOf(v: MeasureValue | undefined): number | null {
  if (!v) return null;
  return v.kind === 'distance' || v.kind === 'angle' || v.kind === 'clearance' ? v.value : null;
}

/** Pass/fail against a target; null when there is no target or no scalar value. */
export function targetStatus(m: Measurement, scalar: number | null): 'pass' | 'fail' | null {
  if (!m.target || scalar === null) return null;
  const tol = m.target.tolerance ?? 0;
  const eps = 1e-12 * Math.max(1, Math.abs(m.target.value));
  switch (m.target.op) {
    case '>=':
      return scalar >= m.target.value - tol - eps ? 'pass' : 'fail';
    case '<=':
      return scalar <= m.target.value + tol + eps ? 'pass' : 'fail';
    case '==':
      return Math.abs(scalar - m.target.value) <= tol + eps ? 'pass' : 'fail';
  }
}

export function evaluateMeasurement(doc: ProjectDocument, m: Measurement): Evaluated {
  const v = compute(doc, m);
  if (typeof v === 'string') {
    const broken = !v.startsWith('both') && !v.includes('no geometry') && !v.includes('different planes');
    return { id: m.id, broken, reason: v, scalar: null, status: null };
  }
  const scalar = scalarOf(v);
  return { id: m.id, broken: false, value: v, scalar, status: targetStatus(m, scalar) };
}

export function evaluateAll(doc: ProjectDocument): Map<string, Evaluated> {
  return new Map(doc.measurements.map((m) => [m.id, evaluateMeasurement(doc, m)]));
}

/** A readable default name for a new measurement, e.g. "Distance 3". */
export function defaultMeasurementName(doc: ProjectDocument, kind: Measurement['kind']): string {
  const label = {
    distance: 'Distance',
    delta: 'Offset',
    angle: 'Angle',
    position: 'Point',
    clearance: 'Clearance',
  }[kind];
  const n = doc.measurements.filter((m) => m.kind === kind).length + 1;
  return freeName(
    doc.measurements.map((m) => m.name),
    n,
    (k) => `${label} ${k}`,
  );
}
