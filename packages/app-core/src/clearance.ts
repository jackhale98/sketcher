/**
 * Minimum clearance between two parts (plan §6.7). Geometry is reduced to world-space segments:
 * line segments and polylines exactly; circles and arcs as inscribed polygons with chord error
 * at most CURVE_TOLERANCE; freehand strokes as their centrelines simplified with the
 * measurement's stated tolerance (ink width is ignored and said so). Overlap is reported
 * explicitly, never as a negative distance. This is measurement, not contact simulation.
 */

import type { ProjectDocument } from '@mechsketch/schema';
import { SAMPLE_STRIDE } from '@mechsketch/sketch';
import { bodyById } from './bodies.ts';
import type { Point } from './coords.ts';
import { GridIndex } from './spatial.ts';

/** Chord error used to polygonise circles and arcs (m). */
export const CURVE_TOLERANCE = 1e-5;

export interface Seg {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

export interface ClearanceResult {
  /** Minimum distance (m); 0 when the parts overlap. */
  distance: number;
  overlap: boolean;
  /** Closest points on part A and part B (world). */
  a: Point;
  b: Point;
  /** Geometric tolerance of the computation (m): the larger of the stroke and curve tolerances used. */
  tolerance: number;
  /** True when freehand strokes contributed (their simplification tolerance applies). */
  usedStrokes: boolean;
}

/** Douglas–Peucker simplification of a polyline (flat x,y pairs) to tolerance `tol`. */
export function simplify(xy: number[], tol: number): number[] {
  const n = xy.length / 2;
  if (n <= 2) return xy.slice();
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const ax = xy[2 * i]!,
      ay = xy[2 * i + 1]!,
      bx = xy[2 * j]!,
      by = xy[2 * j + 1]!;
    const dx = bx - ax,
      dy = by - ay;
    const len = Math.hypot(dx, dy);
    let best = -1,
      bestD = 0;
    for (let k = i + 1; k < j; k++) {
      const px = xy[2 * k]! - ax,
        py = xy[2 * k + 1]! - ay;
      const d = len > 0 ? Math.abs(px * dy - py * dx) / len : Math.hypot(px, py);
      if (d > bestD) {
        bestD = d;
        best = k;
      }
    }
    if (best >= 0 && bestD > tol) {
      keep[best] = 1;
      stack.push([i, best], [best, j]);
    }
  }
  const out: number[] = [];
  for (let k = 0; k < n; k++) if (keep[k]) out.push(xy[2 * k]!, xy[2 * k + 1]!);
  return out;
}

function arcSegs(cx: number, cy: number, r: number, start: number, sweep: number, out: Seg[]): void {
  // Chord error e = r(1 − cos(Δ/2)) ≤ CURVE_TOLERANCE.
  const maxStep = r > CURVE_TOLERANCE ? 2 * Math.acos(Math.max(-1, 1 - CURVE_TOLERANCE / r)) : Math.PI / 4;
  const n = Math.max(8, Math.ceil(Math.abs(sweep) / maxStep));
  let px = cx + r * Math.cos(start),
    py = cy + r * Math.sin(start);
  for (let i = 1; i <= n; i++) {
    const t = start + (sweep * i) / n;
    const x = cx + r * Math.cos(t),
      y = cy + r * Math.sin(t);
    out.push({ ax: px, ay: py, bx: x, by: y });
    px = x;
    py = y;
  }
}

interface LocalSegs {
  segs: Seg[];
  usedStrokes: boolean;
}

/**
 * Segments of a part in its own frame, cached per sketch. Documents are immutable and a sweep or a
 * drag only changes poses, so the (comparatively costly) stroke simplification runs once per shape
 * rather than once per pose. Rigid motion does not change simplification error.
 */
const localCache = new WeakMap<object, Map<string, LocalSegs>>();

function localSegments(doc: ProjectDocument, bodyId: string, strokeTolerance: number): LocalSegs {
  let perSketch = localCache.get(doc.sketch);
  if (!perSketch) localCache.set(doc.sketch, (perSketch = new Map()));
  const key = `${bodyId}|${strokeTolerance}`;
  const hit = perSketch.get(key);
  if (hit) return hit;
  const segs: Seg[] = [];
  let usedStrokes = false;
  for (const s of doc.sketch.strokes) {
    if (s.ownerBodyId !== bodyId) continue;
    const xy: number[] = [];
    for (let i = 0; i + 1 < s.samples.length; i += SAMPLE_STRIDE) xy.push(s.samples[i]!, s.samples[i + 1]!);
    if (xy.length === 0) continue;
    usedStrokes = true;
    const p = simplify(xy, strokeTolerance);
    if (p.length === 2) segs.push({ ax: p[0]!, ay: p[1]!, bx: p[0]!, by: p[1]! });
    for (let i = 2; i < p.length; i += 2)
      segs.push({ ax: p[i - 2]!, ay: p[i - 1]!, bx: p[i]!, by: p[i + 1]! });
  }
  for (const p of doc.sketch.primitives) {
    if (p.ownerBodyId !== bodyId) continue;
    switch (p.kind) {
      case 'point':
        segs.push({ ax: p.at.x, ay: p.at.y, bx: p.at.x, by: p.at.y });
        break;
      case 'segment':
        segs.push({ ax: p.start.x, ay: p.start.y, bx: p.end.x, by: p.end.y });
        break;
      case 'circle':
        arcSegs(p.center.x, p.center.y, p.radius, 0, 2 * Math.PI, segs);
        break;
      case 'arc':
        arcSegs(p.center.x, p.center.y, p.radius, p.startAngle, p.sweepAngle, segs);
        break;
      case 'polyline': {
        const pts = p.closed ? [...p.points, p.points[0]!] : p.points;
        for (let i = 1; i < pts.length; i++)
          segs.push({ ax: pts[i - 1]!.x, ay: pts[i - 1]!.y, bx: pts[i]!.x, by: pts[i]!.y });
        break;
      }
    }
  }
  const out = { segs, usedStrokes };
  perSketch.set(key, out);
  return out;
}

/** World-space segments of everything a part owns (owned geometry is stored in the part's frame). */
export function partSegments(doc: ProjectDocument, bodyId: string, strokeTolerance: number): LocalSegs {
  const local = localSegments(doc, bodyId, strokeTolerance);
  const pose = bodyById(doc, bodyId)?.pose;
  if (!pose || (pose.x === 0 && pose.y === 0 && pose.theta === 0)) return local;
  const c = Math.cos(pose.theta);
  const s = Math.sin(pose.theta);
  return {
    usedStrokes: local.usedStrokes,
    segs: local.segs.map((g) => ({
      ax: pose.x + c * g.ax - s * g.ay,
      ay: pose.y + s * g.ax + c * g.ay,
      bx: pose.x + c * g.bx - s * g.by,
      by: pose.y + s * g.bx + c * g.by,
    })),
  };
}

function closestOnSeg(px: number, py: number, s: Seg): Point {
  const dx = s.bx - s.ax,
    dy = s.by - s.ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - s.ax) * dx + (py - s.ay) * dy) / l2));
  return { x: s.ax + t * dx, y: s.ay + t * dy };
}

/** Proper or touching intersection point of two segments, or null. */
function intersect(p: Seg, q: Seg): Point | null {
  const rx = p.bx - p.ax,
    ry = p.by - p.ay,
    sx = q.bx - q.ax,
    sy = q.by - q.ay;
  const den = rx * sy - ry * sx;
  const qpx = q.ax - p.ax,
    qpy = q.ay - p.ay;
  if (Math.abs(den) < 1e-30) return null;
  const t = (qpx * sy - qpy * sx) / den;
  const u = (qpx * ry - qpy * rx) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { x: p.ax + t * rx, y: p.ay + t * ry };
}

/** Distance and closest points between two segments. */
export function segSeg(p: Seg, q: Seg): { d: number; a: Point; b: Point } {
  const x = intersect(p, q);
  if (x) return { d: 0, a: x, b: x };
  let best = { d: Infinity, a: { x: 0, y: 0 }, b: { x: 0, y: 0 } };
  const tryPt = (px: number, py: number, s: Seg, pIsA: boolean) => {
    const c = closestOnSeg(px, py, s);
    const d = Math.hypot(c.x - px, c.y - py);
    if (d < best.d) best = pIsA ? { d, a: { x: px, y: py }, b: c } : { d, a: c, b: { x: px, y: py } };
  };
  tryPt(p.ax, p.ay, q, true);
  tryPt(p.bx, p.by, q, true);
  tryPt(q.ax, q.ay, p, false);
  tryPt(q.bx, q.by, p, false);
  return best;
}

const segBox = (s: Seg) => ({
  minX: Math.min(s.ax, s.bx),
  minY: Math.min(s.ay, s.by),
  maxX: Math.max(s.ax, s.bx),
  maxY: Math.max(s.ay, s.by),
});

/** Distance between two axis-aligned boxes (0 when they touch or overlap). */
function boxGap(p: { minX: number; minY: number; maxX: number; maxY: number }, q: typeof p): number {
  const dx = Math.max(0, p.minX - q.maxX, q.minX - p.maxX);
  const dy = Math.max(0, p.minY - q.maxY, q.minY - p.maxY);
  return Math.hypot(dx, dy);
}

/**
 * Minimum distance between two sets of segments; null if either is empty. Exact (every pair that
 * could be closer than the answer is tested); the ordering below only makes it fast. A's segments
 * are visited nearest-first relative to B's bounding box, the seed pair is the nearest midpoints,
 * and the loop stops once no remaining A segment's box can beat the best distance found.
 */
export function minDistance(A: Seg[], B: Seg[]): { d: number; a: Point; b: Point; overlap: boolean } | null {
  if (!A.length || !B.length) return null;
  let total = 0;
  const bAll = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const s of B) {
    total += Math.hypot(s.bx - s.ax, s.by - s.ay);
    const bb = segBox(s);
    bAll.minX = Math.min(bAll.minX, bb.minX);
    bAll.minY = Math.min(bAll.minY, bb.minY);
    bAll.maxX = Math.max(bAll.maxX, bb.maxX);
    bAll.maxY = Math.max(bAll.maxY, bb.maxY);
  }
  const cell = Math.max(total / B.length, 1e-6) * 2;
  const grid = new GridIndex(cell);
  B.forEach((s, i) => grid.insert(String(i), segBox(s)));

  const order = A.map((s) => {
    const box = segBox(s);
    return { s, box, gap: boxGap(box, bAll) };
  }).sort((p, q) => p.gap - q.gap);

  // Seed: the nearest A segment against the B segment with the nearest midpoint.
  const s0 = order[0]!.s;
  const mx = (s0.ax + s0.bx) / 2;
  const my = (s0.ay + s0.by) / 2;
  let near = B[0]!;
  let nd = Infinity;
  for (const q of B) {
    const d = Math.hypot((q.ax + q.bx) / 2 - mx, (q.ay + q.by) / 2 - my);
    if (d < nd) {
      nd = d;
      near = q;
    }
  }
  let best = segSeg(s0, near);
  let overlap = best.d === 0;
  for (const { s: p, box: bb, gap } of order) {
    if (gap > best.d) break; // sorted: no later segment can be closer
    const r = best.d;
    // Only the part of the reach that B's segments lie in: a far-off pair reaches over far more.
    for (const h of grid.query({
      minX: Math.max(bb.minX - r, bAll.minX),
      minY: Math.max(bb.minY - r, bAll.minY),
      maxX: Math.min(bb.maxX + r, bAll.maxX),
      maxY: Math.min(bb.maxY + r, bAll.maxY),
    })) {
      const res = segSeg(p, B[Number(h)]!);
      if (res.d < best.d) best = res;
      if (res.d === 0) overlap = true;
    }
  }
  return { ...best, overlap };
}

/** Clearance between two parts, or null when either has no geometry. */
export function clearance(
  doc: ProjectDocument,
  bodyA: string,
  bodyB: string,
  strokeTolerance: number,
): ClearanceResult | null {
  const A = partSegments(doc, bodyA, strokeTolerance);
  const B = partSegments(doc, bodyB, strokeTolerance);
  const r = minDistance(A.segs, B.segs);
  if (!r) return null;
  const usedStrokes = A.usedStrokes || B.usedStrokes;
  return {
    distance: r.overlap ? 0 : r.d,
    overlap: r.overlap,
    a: r.a,
    b: r.b,
    tolerance: usedStrokes ? Math.max(strokeTolerance, CURVE_TOLERANCE) : CURVE_TOLERANCE,
    usedStrokes,
  };
}
