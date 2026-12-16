/**
 * Drawn paths for the path joint (ADR-013): from document geometry to solver path segments.
 *
 * A path is either a chain of primitives (segments, arcs, polylines, or one circle) listed in
 * path order and joined end to end, or one freehand stroke. Paths live in the frame of the body
 * that owns the geometry (the joint's bodyA); loose geometry is ground geometry. A stroke is
 * smoothed every time it is used; the ink itself is never changed.
 *
 * This module also evaluates paths (point, direction, closest point) for previews and for the
 * direct sweep oracle. The solver has its own implementation; tests compare the two.
 */

import type { PathRef, Primitive, ProjectDocument, Stroke } from '@mechsketch/schema';
import { bodyById, worldToLocal } from './bodies.ts';
import type { Point } from './coords.ts';
import type { SolverPath, SolverPathSeg } from './solver/api.ts';

type Vec2 = [number, number];

/** Ends of consecutive pieces must meet within this distance (m), as in the solver. */
export const PATH_JOIN_TOL = 1e-6;
/** Following the path's direction refuses corners sharper than this (rad), as in the solver. */
export const TANGENT_CORNER_LIMIT = Math.PI / 180;

export interface BuiltPath extends SolverPath {
  closed: boolean;
  /** Total length (m). */
  length: number;
  /** Largest direction jump at a join (rad). */
  maxCorner: number;
}

export class PathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathError';
  }
}

const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
const len = (a: Vec2) => Math.hypot(a[0], a[1]);
const wrap = (a: number) => {
  const r = (((a + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  return r - Math.PI;
};

// ------------------------------------------------------------------------------ evaluation

function hermite(s: Extract<SolverPathSeg, { kind: 'cubic' }>, u: number, order: 0 | 1 | 2): Vec2 {
  const u2 = u * u;
  const u3 = u2 * u;
  const h =
    order === 0
      ? [2 * u3 - 3 * u2 + 1, u3 - 2 * u2 + u, -2 * u3 + 3 * u2, u3 - u2]
      : order === 1
        ? [6 * u2 - 6 * u, 3 * u2 - 4 * u + 1, -6 * u2 + 6 * u, 3 * u2 - 2 * u]
        : [12 * u - 6, 6 * u - 4, -12 * u + 6, 6 * u - 2];
  return [
    h[0]! * s.p0[0] + h[1]! * s.t0[0] + h[2]! * s.p1[0] + h[3]! * s.t1[0],
    h[0]! * s.p0[1] + h[1]! * s.t0[1] + h[2]! * s.p1[1] + h[3]! * s.t1[1],
  ];
}

// 8-point Gauss–Legendre on [0, 1].
const GL: [number, number][] = [
  [0.019855071751231856, 0.05061426814518813],
  [0.10166676129318664, 0.11119051722668724],
  [0.2372337950418355, 0.15685332293894363],
  [0.4082826787521751, 0.181341891689181],
  [0.591717321247825, 0.181341891689181],
  [0.7627662049581645, 0.15685332293894363],
  [0.8983332387068134, 0.11119051722668724],
  [0.9801449282487681, 0.05061426814518813],
];

export function segLength(s: SolverPathSeg): number {
  switch (s.kind) {
    case 'line':
      return len(sub(s.b, s.a));
    case 'arc':
      return s.radius * Math.abs(s.sweep);
    case 'cubic':
      return GL.reduce((acc, [u, w]) => acc + w * len(hermite(s, u, 1)), 0);
  }
}

/** Point and direction angle (unwrapped within the segment) at distance t from its start. */
function segAt(s: SolverPathSeg, l: number, t: number): { c: Vec2; dir: Vec2 } {
  switch (s.kind) {
    case 'line': {
      const e: Vec2 = [(s.b[0] - s.a[0]) / l, (s.b[1] - s.a[1]) / l];
      return { c: [s.a[0] + e[0] * t, s.a[1] + e[1] * t], dir: e };
    }
    case 'arc': {
      const sg = Math.sign(s.sweep);
      const ang = s.start + (sg * t) / s.radius;
      return {
        c: [s.center[0] + s.radius * Math.cos(ang), s.center[1] + s.radius * Math.sin(ang)],
        dir: [-sg * Math.sin(ang), sg * Math.cos(ang)],
      };
    }
    case 'cubic': {
      const u = t / l;
      return { c: hermite(s, u, 0), dir: hermite(s, u, 1) };
    }
  }
}

/** A path ready to evaluate: point and unwrapped direction φ at distance s. */
export class PathCurve {
  readonly lengths: number[];
  readonly starts: number[];
  readonly total: number;
  private readonly phi0: number[];
  private readonly turn: number;

  constructor(readonly path: SolverPath & { closed?: boolean }) {
    this.lengths = path.segments.map(segLength);
    this.starts = [];
    let acc = 0;
    this.phi0 = [];
    let phiEnd = 0;
    let prevDir: Vec2 | null = null;
    path.segments.forEach((seg, i) => {
      this.starts.push(acc);
      const l = this.lengths[i]!;
      const d0 = segAt(seg, l, 0).dir;
      const a0 = Math.atan2(d0[1], d0[0]);
      const phi = prevDir ? phiEnd + wrap(a0 - Math.atan2(prevDir[1], prevDir[0])) : a0;
      this.phi0.push(phi);
      phiEnd = phi + segTurn(seg, l);
      prevDir = segAt(seg, l, l).dir;
      acc += l;
    });
    this.total = acc;
    if (path.closed && prevDir) {
      const d0 = segAt(path.segments[0]!, this.lengths[0]!, 0).dir;
      const p = prevDir as Vec2;
      this.turn = phiEnd + wrap(Math.atan2(d0[1], d0[0]) - Math.atan2(p[1], p[0])) - this.phi0[0]!;
    } else this.turn = 0;
  }

  private inside(s: number): { c: Vec2; phi: number; dir: Vec2 } {
    let i = this.starts.length - 1;
    while (i > 0 && this.starts[i]! > s) i--;
    const seg = this.path.segments[i]!;
    const l = this.lengths[i]!;
    const t = Math.min(Math.max(s - this.starts[i]!, 0), l);
    const { c, dir } = segAt(seg, l, t);
    const d0 = segAt(seg, l, 0).dir;
    const phi =
      seg.kind === 'line'
        ? this.phi0[i]!
        : seg.kind === 'arc'
          ? this.phi0[i]! + (Math.sign(seg.sweep) * t) / seg.radius
          : this.phi0[i]! + wrap(Math.atan2(dir[1], dir[0]) - Math.atan2(d0[1], d0[0]));
    return { c, phi, dir };
  }

  /** Point and unwrapped direction at s; open paths continue straight past their ends. */
  at(s: number): { c: Vec2; phi: number } {
    if (this.path.closed) {
      const k = Math.floor(s / this.total);
      const r = this.inside(s - k * this.total);
      return { c: r.c, phi: r.phi + k * this.turn };
    }
    if (s >= 0 && s <= this.total) return this.inside(s);
    const edge = s < 0 ? 0 : this.total;
    const r = this.inside(edge);
    const over = s - edge;
    return { c: [r.c[0] + r.dir[0] * over, r.c[1] + r.dir[1] * over], phi: r.phi };
  }

  /** Distance along the path of the point nearest p (within [0, L]). */
  closest(p: Point): number {
    let best = { d: Infinity, s: 0 };
    const consider = (s: number) => {
      const c = this.inside(s).c;
      const d = Math.hypot(c[0] - p.x, c[1] - p.y);
      if (d < best.d) best = { d, s };
    };
    this.path.segments.forEach((seg, i) => {
      const s0 = this.starts[i]!;
      const l = this.lengths[i]!;
      if (seg.kind === 'line') {
        const e = [(seg.b[0] - seg.a[0]) / l, (seg.b[1] - seg.a[1]) / l];
        consider(s0 + Math.min(Math.max(e[0]! * (p.x - seg.a[0]) + e[1]! * (p.y - seg.a[1]), 0), l));
      } else if (seg.kind === 'arc') {
        const ang = Math.atan2(p.y - seg.center[1], p.x - seg.center[0]);
        const along =
          (((Math.sign(seg.sweep) * (ang - seg.start)) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        if (along <= Math.abs(seg.sweep)) consider(s0 + along * seg.radius);
        consider(s0);
        consider(s0 + l);
      } else {
        for (let k = 0; k <= 64; k++) consider(s0 + (l * k) / 64);
        // Refine around the best sample of this piece by golden-section search.
        let lo = Math.max(best.s - l / 64, s0);
        let hi = Math.min(best.s + l / 64, s0 + l);
        if (best.s >= s0 && best.s <= s0 + l) {
          const g = (Math.sqrt(5) - 1) / 2;
          for (let k = 0; k < 40; k++) {
            const a = hi - g * (hi - lo);
            const b = lo + g * (hi - lo);
            const fa = this.inside(a).c;
            const fb = this.inside(b).c;
            if (Math.hypot(fa[0] - p.x, fa[1] - p.y) < Math.hypot(fb[0] - p.x, fb[1] - p.y)) hi = b;
            else lo = a;
          }
          consider((lo + hi) / 2);
        }
      }
    });
    return best.s;
  }

  /** Points along the path for drawing (about `n` per segment, arcs and cubics subdivided). */
  polyline(n = 24): Vec2[] {
    const out: Vec2[] = [];
    this.path.segments.forEach((seg, i) => {
      const steps = seg.kind === 'line' ? 1 : n;
      for (let k = i === 0 ? 0 : 1; k <= steps; k++)
        out.push(this.inside(this.starts[i]! + (this.lengths[i]! * k) / steps).c);
    });
    return out;
  }
}

function segTurn(seg: SolverPathSeg, l: number): number {
  if (seg.kind === 'line') return 0;
  if (seg.kind === 'arc') return seg.sweep;
  let acc = 0;
  let prev = segAt(seg, l, 0).dir;
  for (let k = 1; k <= 32; k++) {
    const d = segAt(seg, l, (l * k) / 32).dir;
    acc += wrap(Math.atan2(d[1], d[0]) - Math.atan2(prev[1], prev[0]));
    prev = d;
  }
  return acc;
}

// ------------------------------------------------------------------------------ building

/** Oriented pieces of one primitive (its natural direction). */
function pieces(p: Primitive): SolverPathSeg[] {
  switch (p.kind) {
    case 'segment':
      return [{ kind: 'line', a: [p.start.x, p.start.y], b: [p.end.x, p.end.y] }];
    case 'arc':
      return [
        {
          kind: 'arc',
          center: [p.center.x, p.center.y],
          radius: p.radius,
          start: p.startAngle,
          sweep: p.sweepAngle,
        },
      ];
    case 'circle':
      return [
        { kind: 'arc', center: [p.center.x, p.center.y], radius: p.radius, start: 0, sweep: 2 * Math.PI },
      ];
    case 'polyline': {
      const pts = p.points.map((q): Vec2 => [q.x, q.y]);
      if (p.closed && pts.length > 2) pts.push(pts[0]!);
      const out: SolverPathSeg[] = [];
      for (let i = 1; i < pts.length; i++)
        if (len(sub(pts[i]!, pts[i - 1]!)) > 0) out.push({ kind: 'line', a: pts[i - 1]!, b: pts[i]! });
      return out;
    }
    case 'point':
      throw new PathError('A point cannot be a path.');
  }
}

function reverseSeg(s: SolverPathSeg): SolverPathSeg {
  switch (s.kind) {
    case 'line':
      return { kind: 'line', a: s.b, b: s.a };
    case 'arc':
      return { ...s, start: s.start + s.sweep, sweep: -s.sweep };
    case 'cubic':
      return { kind: 'cubic', p0: s.p1, p1: s.p0, t0: [-s.t1[0], -s.t1[1]], t1: [-s.t0[0], -s.t0[1]] };
  }
}

const reverseAll = (segs: SolverPathSeg[]) => segs.map(reverseSeg).reverse();

export function segStart(s: SolverPathSeg): Vec2 {
  return s.kind === 'line'
    ? s.a
    : s.kind === 'cubic'
      ? s.p0
      : [s.center[0] + s.radius * Math.cos(s.start), s.center[1] + s.radius * Math.sin(s.start)];
}

export function segEnd(s: SolverPathSeg): Vec2 {
  if (s.kind === 'line') return s.b;
  if (s.kind === 'cubic') return s.p1;
  const a = s.start + s.sweep;
  return [s.center[0] + s.radius * Math.cos(a), s.center[1] + s.radius * Math.sin(a)];
}

/** Orient a chain of primitives (in path order) so each starts where the previous ends. */
export function chainSegments(prims: Primitive[]): { segments: SolverPathSeg[]; closed: boolean } {
  if (prims.length === 0) throw new PathError('Pick at least one line, arc or circle.');
  if (prims.some((p) => p.kind === 'circle') && prims.length > 1)
    throw new PathError('A circle can only be a path on its own.');
  const groups = prims.map(pieces);
  if (groups.some((g) => g.length === 0)) throw new PathError('A path piece has no length.');
  const out: SolverPathSeg[] = [];
  groups.forEach((g, i) => {
    if (i === 0) {
      // Orient the first piece so its far end meets the second piece (either end of it).
      if (groups.length > 1) {
        const next = groups[1]!;
        const ends = [segStart(next[0]!), segEnd(next[next.length - 1]!)];
        const near = (q: Vec2) => Math.min(...ends.map((e) => len(sub(e, q))));
        if (near(segStart(g[0]!)) < near(segEnd(g[g.length - 1]!))) g = reverseAll(g);
      }
      out.push(...g);
      return;
    }
    const at = segEnd(out[out.length - 1]!);
    const dStart = len(sub(segStart(g[0]!), at));
    const dEnd = len(sub(segEnd(g[g.length - 1]!), at));
    if (Math.min(dStart, dEnd) > PATH_JOIN_TOL)
      throw new PathError('These pieces do not join end to end; draw them so their ends meet (ends snap).');
    out.push(...(dEnd < dStart ? reverseAll(g) : g));
  });
  const closed =
    (prims.length === 1 && prims[0]!.kind === 'circle') ||
    (prims.length === 1 && prims[0]!.kind === 'polyline' && prims[0]!.closed === true) ||
    (prims.length > 1 && len(sub(segEnd(out[out.length - 1]!), segStart(out[0]!))) <= PATH_JOIN_TOL);
  return { segments: out, closed };
}

/** Centreline of a stroke, resampled, smoothed and joined with Catmull–Rom cubics. */
/** Path segments of a stroke (smoothed); see `strokePath`. */
export function strokeSegments(stroke: Stroke): SolverPathSeg[] {
  return strokePath(stroke).segments;
}

/**
 * A stroke whose ends meet is a loop (a hand-drawn cam): ends within the larger of 2 mm and 6%
 * of its length of each other, around a real area. The overshoot past the meeting point is
 * trimmed and the gap bridged, so a pin can go round it any number of times.
 */
export function closeLoop(raw: Vec2[], total: number): Vec2[] | null {
  if (raw.length < 8) return null;
  const tol = Math.max(0.002, 0.06 * total);
  // Head and tail: the first and last 30% of the length.
  const cum = [0];
  for (let i = 1; i < raw.length; i++) cum.push(cum[i - 1]! + len(sub(raw[i]!, raw[i - 1]!)));
  const head = cum.findIndex((c) => c > 0.3 * total);
  const tail = cum.findIndex((c) => c >= 0.7 * total);
  if (head < 1 || tail < 0 || tail <= head) return null;
  let best = { d: Infinity, i: 0, j: raw.length - 1 };
  for (let i = 0; i <= head; i++)
    for (let j = tail; j < raw.length; j++) {
      const d = len(sub(raw[j]!, raw[i]!));
      if (d < best.d) best = { d, i, j };
    }
  if (!(best.d <= tol)) return null;
  const loop = raw.slice(best.i, best.j + 1);
  if (best.d === 0) loop.pop();
  let area = 0;
  let length = 0;
  for (let i = 0; i < loop.length; i++) {
    const p = loop[i]!;
    const q = loop[(i + 1) % loop.length]!;
    area += p[0] * q[1] - q[0] * p[1];
    length += len(sub(q, p));
  }
  // A hairpin (out and back) meets itself too, around almost no area.
  return Math.abs(area / 2) > 0.02 * length * length ? loop : null;
}

/** A stroke as a smooth path: uniformly resampled, lightly smoothed, Catmull–Rom cubics. */
export function strokePath(stroke: Stroke): { segments: SolverPathSeg[]; closed: boolean } {
  const raw0: Vec2[] = [];
  for (let i = 0; i + 1 < stroke.samples.length; i += 4) {
    const q: Vec2 = [stroke.samples[i]!, stroke.samples[i + 1]!];
    if (!raw0.length || len(sub(q, raw0[raw0.length - 1]!)) > 0) raw0.push(q);
  }
  let total0 = 0;
  for (let i = 1; i < raw0.length; i++) total0 += len(sub(raw0[i]!, raw0[i - 1]!));
  if (raw0.length < 2 || !(total0 > 0)) throw new PathError('That stroke is too short to follow.');
  const loop = closeLoop(raw0, total0);
  const closed = loop !== null;
  // A loop is resampled round its closing gap too.
  const raw = loop ? [...loop, loop[0]!] : raw0;
  let total = 0;
  for (let i = 1; i < raw.length; i++) total += len(sub(raw[i]!, raw[i - 1]!));
  // Uniform resampling: about 1/120 of the length, between 0.25 mm and 2 mm.
  const n = Math.max(2, Math.min(600, Math.round(total / Math.min(Math.max(total / 120, 0.00025), 0.002))));
  const step = total / n;
  const pts: Vec2[] = [raw[0]!];
  let seg = 1;
  let segStartS = 0;
  for (let k = 1; k < n; k++) {
    const target = k * step;
    while (seg < raw.length - 1 && segStartS + len(sub(raw[seg]!, raw[seg - 1]!)) < target) {
      segStartS += len(sub(raw[seg]!, raw[seg - 1]!));
      seg++;
    }
    const a = raw[seg - 1]!;
    const b = raw[seg]!;
    const l = len(sub(b, a));
    const f = l > 0 ? (target - segStartS) / l : 0;
    pts.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
  }
  // A loop's last point is its first again: keep it once.
  if (!closed) pts.push(raw[raw.length - 1]!);
  // Light smoothing: removes hand jitter, keeps the drawn shape. Open ends stay fixed; a loop
  // smooths round.
  let cur = pts;
  const m = cur.length;
  const at = (i: number) => cur[closed ? (i + m) % m : i]!;
  for (let pass = 0; pass < 4; pass++) {
    cur = cur.map((p, i) =>
      !closed && (i === 0 || i === m - 1)
        ? p
        : [(at(i - 1)[0] + 2 * p[0] + at(i + 1)[0]) / 4, (at(i - 1)[1] + 2 * p[1] + at(i + 1)[1]) / 4],
    );
  }
  // Catmull–Rom tangents with respect to each piece's u ∈ [0, 1]. Open ends stay where they were
  // drawn, so a wobble right at an end would tilt the end direction: there, take the direction
  // towards the mean of the next few points (one piece long).
  const endTan = (from: number, dir: 1 | -1): Vec2 => {
    const k = Math.max(1, Math.min(6, Math.floor((m - 1) / 4)));
    let sx = 0;
    let sy = 0;
    for (let j = 1; j <= k; j++) {
      sx += cur[from + dir * j]![0] - cur[from]![0];
      sy += cur[from + dir * j]![1] - cur[from]![1];
    }
    const l = Math.hypot(sx, sy);
    return l > 0 ? [((dir * sx) / l) * step, ((dir * sy) / l) * step] : [0, 0];
  };
  const tan = cur.map((_, i): Vec2 => {
    if (!closed && i === 0) return endTan(0, 1);
    if (!closed && i === m - 1) return endTan(m - 1, -1);
    const a = at(i - 1);
    const b = at(i + 1);
    return [(b[0] - a[0]) / 2, (b[1] - a[1]) / 2];
  });
  const out: SolverPathSeg[] = [];
  for (let i = 0; i + 1 < m; i++)
    out.push({ kind: 'cubic', p0: cur[i]!, p1: cur[i + 1]!, t0: tan[i]!, t1: tan[i + 1]! });
  if (closed) out.push({ kind: 'cubic', p0: cur[m - 1]!, p1: cur[0]!, t0: tan[m - 1]!, t1: tan[0]! });
  return { segments: out, closed };
}

function maxCorner(segments: SolverPathSeg[], closed: boolean): number {
  const dirAt = (s: SolverPathSeg, end: boolean) => {
    const l = segLength(s);
    const d = segAt(s, l, end ? l : 0).dir;
    return Math.atan2(d[1], d[0]);
  };
  let m = 0;
  for (let i = 1; i < segments.length; i++)
    m = Math.max(m, Math.abs(wrap(dirAt(segments[i]!, false) - dirAt(segments[i - 1]!, true))));
  if (closed)
    m = Math.max(m, Math.abs(wrap(dirAt(segments[0]!, false) - dirAt(segments[segments.length - 1]!, true))));
  return m;
}

/**
 * The solver path for a path reference, in the frame of `ownerBodyId` (the joint's bodyA).
 * Throws PathError with a reason a person can act on.
 */
export function buildPath(doc: ProjectDocument, ref: PathRef, ownerBodyId: string): BuiltPath {
  const ground = doc.model.groundBodyId;
  const owner = bodyById(doc, ownerBodyId);
  if (!owner) throw new PathError('The part the path belongs to no longer exists.');
  const belongs = (o: string | undefined) => o === ownerBodyId || (o === undefined && ownerBodyId === ground);
  // Loose geometry is in the world frame: express it in ground's frame.
  const toOwner = (o: string | undefined) =>
    o === undefined
      ? (p: Vec2): Vec2 => {
          const l = worldToLocal(owner.pose, { x: p[0], y: p[1] });
          return [l.x, l.y];
        }
      : (p: Vec2) => p;
  let segments: SolverPathSeg[];
  let closed = false;
  let ownerOf: string | undefined;
  if ('strokeId' in ref) {
    const s = doc.sketch.strokes.find((x) => x.id === ref.strokeId);
    if (!s) throw new PathError('The stroke used as the path was deleted.');
    if (!belongs(s.ownerBodyId))
      throw new PathError('The path must be drawn on ground or on the part it guides.');
    ownerOf = s.ownerBodyId;
    ({ segments, closed } = strokePath(s));
  } else {
    const prims = ref.primitiveIds.map((id) => doc.sketch.primitives.find((p) => p.id === id));
    if (prims.some((p) => !p)) throw new PathError('Geometry used by the path was deleted.');
    const owners = new Set(prims.map((p) => p!.ownerBodyId));
    if (owners.size > 1 || !belongs(prims[0]!.ownerBodyId))
      throw new PathError('Every piece of a path must belong to the same part (or all be loose).');
    ownerOf = prims[0]!.ownerBodyId;
    ({ segments, closed } = chainSegments(prims as Primitive[]));
  }
  const f = toOwner(ownerOf);
  segments = segments.map((s) => mapSeg(s, f, ownerOf === undefined ? -owner.pose.theta : 0));
  if (ref.reversed) segments = reverseAll(segments);
  const length = segments.reduce((a, s) => a + segLength(s), 0);
  if (!(length > 0)) throw new PathError('The path has no length.');
  return { segments, closed, length, maxCorner: maxCorner(segments, closed) };
}

/** Express a segment in another frame: points through `f`, directions rotated by `dTheta`. */
function mapSeg(s: SolverPathSeg, f: (p: Vec2) => Vec2, dTheta: number): SolverPathSeg {
  const r = (v: Vec2): Vec2 => [
    Math.cos(dTheta) * v[0] - Math.sin(dTheta) * v[1],
    Math.sin(dTheta) * v[0] + Math.cos(dTheta) * v[1],
  ];
  switch (s.kind) {
    case 'line':
      return { kind: 'line', a: f(s.a), b: f(s.b) };
    case 'arc':
      return { ...s, center: f(s.center), start: s.start + dTheta };
    case 'cubic':
      return { kind: 'cubic', p0: f(s.p0), p1: f(s.p1), t0: r(s.t0), t1: r(s.t1) };
  }
}

/** Which body a path's geometry belongs to (ground for loose geometry); null if it is missing. */
export function pathOwner(doc: ProjectDocument, ref: PathRef): string | null {
  const owner =
    'strokeId' in ref
      ? doc.sketch.strokes.find((x) => x.id === ref.strokeId)?.ownerBodyId
      : doc.sketch.primitives.find((x) => x.id === ref.primitiveIds[0])?.ownerBodyId;
  const exists =
    'strokeId' in ref
      ? doc.sketch.strokes.some((x) => x.id === ref.strokeId)
      : doc.sketch.primitives.some((x) => x.id === ref.primitiveIds[0]);
  return exists ? (owner ?? doc.model.groundBodyId) : null;
}

// ------------------------------------------------------------------------------ picking

const dist2 = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function naturalEnds(p: Primitive): [Vec2, Vec2] | null {
  if (p.kind === 'point' || p.kind === 'circle' || (p.kind === 'polyline' && p.closed)) return null;
  const g = pieces(p);
  if (!g.length) return null;
  return [segStart(g[0]!), segEnd(g[g.length - 1]!)];
}

/**
 * The chain of primitives connected end to end through `primitiveId`, in path order. It grows
 * from both ends while exactly one other piece (same owner) touches the current end; it stops
 * at a branch, so the result is never a guess. A circle or closed polyline is a path on its own.
 */
export function connectedChain(doc: ProjectDocument, primitiveId: string): string[] {
  const first = doc.sketch.primitives.find((p) => p.id === primitiveId);
  if (!first || first.kind === 'point') return [];
  const ends0 = naturalEnds(first);
  if (!ends0) return [first.id];
  const candidates = doc.sketch.primitives
    .filter((p) => p.ownerBodyId === first.ownerBodyId && p.id !== first.id)
    .map((p) => ({ id: p.id, ends: naturalEnds(p) }))
    .filter((c): c is { id: string; ends: [Vec2, Vec2] } => c.ends !== null);
  const used = new Set([first.id]);
  const grow = (from: Vec2): string[] => {
    const out: string[] = [];
    let at = from;
    for (;;) {
      const touching = candidates.filter(
        (c) => !used.has(c.id) && c.ends.some((e) => dist2(e, at) <= PATH_JOIN_TOL),
      );
      if (touching.length !== 1) return out;
      const c = touching[0]!;
      used.add(c.id);
      out.push(c.id);
      at = dist2(c.ends[0], at) <= PATH_JOIN_TOL ? c.ends[1] : c.ends[0];
      // Branches at the new end stop the walk next time round.
    }
  };
  const forward = grow(ends0[1]);
  const back = grow(ends0[0]);
  return [...back.reverse(), first.id, ...forward];
}

/** A path reference for tapped geometry, or the reason it cannot be one. */
export function pathRefFor(doc: ProjectDocument, entityId: string): PathRef | string {
  // Paths may be drawn on the ground or on another part (the sweep checks it is not the part
  // being moved).
  const s = doc.sketch.strokes.find((x) => x.id === entityId);
  if (s) return { strokeId: s.id };
  const p = doc.sketch.primitives.find((x) => x.id === entityId);
  if (!p) return 'Tap a line, arc, circle or stroke to follow.';
  if (p.kind === 'point') return 'A point cannot be a path; tap a line, arc, circle or stroke.';
  const [head, ...rest] = connectedChain(doc, p.id);
  return { primitiveIds: [head ?? p.id, ...rest] };
}

/** Short description of a path for the UI: piece count, length, closed. */
export function describePath(
  doc: ProjectDocument,
  ref: PathRef,
): { pieces: number; length: number; closed: boolean; kind: 'stroke' | 'drawn' } | string {
  try {
    const owner = (() => {
      const o =
        'strokeId' in ref
          ? doc.sketch.strokes.find((x) => x.id === ref.strokeId)?.ownerBodyId
          : doc.sketch.primitives.find((x) => x.id === ref.primitiveIds[0])?.ownerBodyId;
      return o ?? doc.model.groundBodyId;
    })();
    const b = buildPath(doc, ref, owner);
    return {
      pieces: 'strokeId' in ref ? 1 : ref.primitiveIds.length,
      length: b.length,
      closed: b.closed,
      kind: 'strokeId' in ref ? 'stroke' : 'drawn',
    };
  } catch (e) {
    if (e instanceof PathError) return e.message;
    throw e;
  }
}
