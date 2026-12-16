/**
 * Recognition assistance (plan §10, ADR-015): suggested parts, pins and shapes read from the ink.
 * A pure function of the document; it never edits anything. Accepting a suggestion builds the
 * same commands the Make part and Joint tools build, so the result is ordinary and undoable.
 *
 * Pipeline: fit each loose stroke (line, circle, arc, free) → find junctions (ends that meet, an
 * end on another stroke, strokes that cross, an end on a pivot mark, ground line or block) →
 * give strokes roles (link, ground line, hatching, pivot mark, block, unused) → suggestions.
 */
import type { Joint, Primitive, ProjectDocument } from '@mechsketch/schema';
import { SAMPLE_STRIDE } from '@mechsketch/sketch';
import { bodyById, jointBodies, makePartCommand, worldEntity, worldToLocal } from './bodies.ts';
import { applyCommand, type Command } from './commands.ts';
import type { Point } from './coords.ts';
import { isApproximate } from './document.ts';
import { dist, distToSegment } from './geometry.ts';
import { ulid } from './ids.ts';
import { freeFollower, guideFollowerCommand } from './cam.ts';
import {
  beltJointCommand,
  curvedSlotJointCommand,
  gearJointCommand,
  pinJointCommand,
  rackJointCommand,
  sliderJointCommand,
} from './joints.ts';
import { layerOf, planes } from './layers.ts';
import { jointWorldPoint } from './mechanism.ts';
import { pathRefFor } from './path.ts';
import { formatLength } from './units.ts';

export type ShapeKind = 'line' | 'circle' | 'arc';

export interface Fit {
  kind: ShapeKind | 'free';
  /** The fitted geometry (world), for lines, circles and arcs. */
  primitive?: Primitive;
  /** RMS distance of the ink from the fit (m). */
  rms: number;
}

/** A pin's member: a loose stroke or primitive (becoming a part), an existing part, or the ground. */
export type Member = { kind: 'item'; id: string } | { kind: 'body'; id: string } | { kind: 'ground' };

export type Suggestion =
  | { id: string; kind: 'part'; itemIds: string[]; at: Point; reason: string }
  | { id: string; kind: 'pin'; at: Point; members: Member[]; reason: string }
  | { id: string; kind: 'shape'; itemId: string; shape: ShapeKind; primitive: Primitive; reason: string }
  /** Two wheels whose circles touch: a gear mesh (outside, or one inside the other). */
  | {
      id: string;
      kind: 'gear';
      wheels: [string, string];
      mesh: 'external' | 'internal';
      at: Point;
      reason: string;
    }
  /** Two wheels joined by two lines tangent to both: a belt, open or crossed. */
  | {
      id: string;
      kind: 'belt';
      wheels: [string, string];
      lines: [string, string];
      crossed: boolean;
      at: Point;
      reason: string;
    }
  /** A circle touching a straight line on another part: a rack and pinion. */
  | { id: string; kind: 'rack'; wheel: string; rack: string; at: Point; reason: string }
  /**
   * The end of a part resting on the edge of a closed shape on a part that turns: a cam and its
   * follower (`tip` on the edge). `guide`: the follower is held by nothing else, so accepting
   * also guides it in a straight line toward the cam (as the Cam joint offers).
   */
  | {
      id: string;
      kind: 'cam';
      cam: string;
      follower: string;
      tip: Point;
      guide: boolean;
      at: Point;
      reason: string;
    }
  /** A block sitting on a straight line, or a rod lying along one: a slider on that line. */
  | { id: string; kind: 'slide'; slider: string; guide: string; at: Point; reason: string };

export interface Recognition {
  suggestions: Suggestion[];
  /** Joint suggestions left out because accepting one would stop the mechanism moving. */
  locking: Suggestion[];
  /** The tolerance used (m): see ADR-015. */
  tolerance: number;
  /** Every loose stroke's fit and role, for the overlay and for tests. */
  items: { id: string; role: Role; fit: Fit }[];
}

export type Role = 'link' | 'block' | 'groundLine' | 'hatch' | 'mark' | 'wheel' | 'belt' | 'rack' | 'unused';

interface Item {
  id: string;
  /** Owning part, or null for loose ink (the ground). */
  body: string | null;
  pts: Point[];
  closed: boolean;
  length: number;
  width: number;
  fit: Fit;
  role: Role;
  box: { minX: number; minY: number; maxX: number; maxY: number };
  isStroke: boolean;
}

interface Junction {
  at: Point;
  members: Member[];
  /** The strokes it rests on (and "ground"): stable when their parts are made. */
  keys: string[];
  why: string;
}

const MIN_ARC_SWEEP = (40 * Math.PI) / 180;

// ---------- geometry helpers ----------

function polyLength(p: Point[]): number {
  let s = 0;
  for (let i = 1; i < p.length; i++) s += dist(p[i - 1]!, p[i]!);
  return s;
}

function distToPoly(q: Point, p: Point[]): { d: number; at: Point; s: number } {
  let best = { d: Infinity, at: p[0]!, s: 0 };
  let run = 0;
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1]!;
    const b = p[i]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / l2)) : 0;
    const f = { x: a.x + t * dx, y: a.y + t * dy };
    const d = dist(q, f);
    if (d < best.d) best = { d, at: f, s: run + t * Math.sqrt(l2) };
    run += Math.sqrt(l2);
  }
  return best;
}

/** Douglas–Peucker. */
function simplify(p: Point[], tol: number): Point[] {
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length);
  keep[0] = keep[p.length - 1] = 1;
  const stack: [number, number][] = [[0, p.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    let k = -1;
    let dmax = tol;
    for (let m = i + 1; m < j; m++) {
      const d = distToSegment(p[m]!, p[i]!, p[j]!);
      if (d > dmax) ((dmax = d), (k = m));
    }
    if (k >= 0) {
      keep[k] = 1;
      stack.push([i, k], [k, j]);
    }
  }
  return p.filter((_, i) => keep[i]);
}

function segIntersect(a: Point, b: Point, c: Point, d: Point): Point | null {
  const r = { x: b.x - a.x, y: b.y - a.y };
  const s = { x: d.x - c.x, y: d.y - c.y };
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < 1e-18) return null;
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den;
  const u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { x: a.x + t * r.x, y: a.y + t * r.y } : null;
}

/** Least-squares circle (Kåsa): centre, radius, RMS radial error. */
function fitCircle(p: Point[]): { c: Point; r: number; rms: number } | null {
  // Solve [Σx² Σxy Σx; Σxy Σy² Σy; Σx Σy n] [A B C]ᵀ = [-Σx z; -Σy z; -Σz], z = x² + y², about the mean.
  const n = p.length;
  if (n < 5) return null;
  const mx = p.reduce((s, q) => s + q.x, 0) / n;
  const my = p.reduce((s, q) => s + q.y, 0) / n;
  let sxx = 0,
    sxy = 0,
    syy = 0,
    sx = 0,
    sy = 0,
    sxz = 0,
    syz = 0,
    sz = 0;
  for (const q of p) {
    const x = q.x - mx;
    const y = q.y - my;
    const z = x * x + y * y;
    ((sxx += x * x),
      (sxy += x * y),
      (syy += y * y),
      (sx += x),
      (sy += y),
      (sxz += x * z),
      (syz += y * z),
      (sz += z));
  }
  const M = [
    [sxx, sxy, sx, -sxz],
    [sxy, syy, sy, -syz],
    [sx, sy, n, -sz],
  ];
  for (let i = 0; i < 3; i++) {
    let piv = i;
    for (let k = i + 1; k < 3; k++) if (Math.abs(M[k]![i]!) > Math.abs(M[piv]![i]!)) piv = k;
    if (Math.abs(M[piv]![i]!) < 1e-30) return null;
    [M[i], M[piv]] = [M[piv]!, M[i]!];
    for (let k = 0; k < 3; k++) {
      if (k === i) continue;
      const f = M[k]![i]! / M[i]![i]!;
      for (let m = i; m < 4; m++) M[k]![m]! -= f * M[i]![m]!;
    }
  }
  const A = M[0]![3]! / M[0]![0]!;
  const B = M[1]![3]! / M[1]![1]!;
  const C = M[2]![3]! / M[2]![2]!;
  const r2 = (A * A + B * B) / 4 - C;
  if (!(r2 > 0)) return null;
  const c = { x: mx - A / 2, y: my - B / 2 };
  const r = Math.sqrt(r2);
  const rms = Math.sqrt(p.reduce((s, q) => s + (dist(q, c) - r) ** 2, 0) / n);
  return { c, r, rms };
}

function fitShape(pts: Point[], closed: boolean, length: number): Fit {
  const a = pts[0]!;
  const b = pts[pts.length - 1]!;
  if (!closed) {
    const dev = Math.max(...pts.map((q) => distToSegment(q, a, b)));
    const rms = Math.sqrt(pts.reduce((s, q) => s + distToSegment(q, a, b) ** 2, 0) / pts.length);
    if (dev / Math.max(length, 1e-12) < 0.035)
      return { kind: 'line', rms, primitive: { kind: 'segment', id: '', start: a, end: b } };
  }
  const c = fitCircle(pts);
  if (c && c.rms / c.r < 0.05 && c.r > 0) {
    if (closed)
      return { kind: 'circle', rms: c.rms, primitive: { kind: 'circle', id: '', center: c.c, radius: c.r } };
    let sweep = 0;
    for (let i = 1; i < pts.length; i++) {
      const t0 = Math.atan2(pts[i - 1]!.y - c.c.y, pts[i - 1]!.x - c.c.x);
      const t1 = Math.atan2(pts[i]!.y - c.c.y, pts[i]!.x - c.c.x);
      sweep += Math.atan2(Math.sin(t1 - t0), Math.cos(t1 - t0));
    }
    if (Math.abs(sweep) >= MIN_ARC_SWEEP && Math.abs(sweep) < 2 * Math.PI - 0.2)
      return {
        kind: 'arc',
        rms: c.rms,
        primitive: {
          kind: 'arc',
          id: '',
          center: c.c,
          radius: c.r,
          startAngle: Math.atan2(a.y - c.c.y, a.x - c.c.x),
          sweepAngle: sweep,
        },
      };
  }
  return { kind: 'free', rms: NaN };
}

function median(xs: number[]): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((p, q) => p - q);
  return s[Math.floor(s.length / 2)]!;
}

function samplePrimitive(p: Primitive): { pts: Point[]; closed: boolean } {
  switch (p.kind) {
    case 'segment':
      return { pts: [p.start, p.end], closed: false };
    case 'polyline':
      return { pts: p.closed ? [...p.points, p.points[0]] : p.points, closed: p.closed };
    case 'point':
      return { pts: [p.at], closed: false };
    case 'circle':
    case 'arc': {
      const start = p.kind === 'arc' ? p.startAngle : 0;
      const sweep = p.kind === 'arc' ? p.sweepAngle : 2 * Math.PI;
      const n = Math.max(8, Math.ceil(Math.abs(sweep) / (Math.PI / 24)));
      return {
        pts: Array.from({ length: n + 1 }, (_, k) => ({
          x: p.center.x + p.radius * Math.cos(start + (sweep * k) / n),
          y: p.center.y + p.radius * Math.sin(start + (sweep * k) / n),
        })),
        closed: p.kind === 'circle',
      };
    }
  }
}

function itemsOf(doc: ProjectDocument): Item[] {
  const out: Item[] = [];
  const box = (pts: Point[]) => ({
    minX: Math.min(...pts.map((q) => q.x)),
    minY: Math.min(...pts.map((q) => q.y)),
    maxX: Math.max(...pts.map((q) => q.x)),
    maxY: Math.max(...pts.map((q) => q.y)),
  });
  // Geometry made from a stroke stands in for it (the ink stays, but is read once).
  const replaced = new Set(doc.sketch.primitives.flatMap((p) => p.sourceStrokeIds ?? []));
  for (const s0 of doc.sketch.strokes) {
    if (replaced.has(s0.id)) continue;
    const e = worldEntity(doc, { kind: 'stroke', value: s0 });
    if (e.kind !== 'stroke') continue;
    const sm = e.value.samples;
    const pts: Point[] = [];
    for (let i = 0; i + 1 < sm.length; i += SAMPLE_STRIDE) pts.push({ x: sm[i]!, y: sm[i + 1]! });
    if (pts.length < 2) continue;
    const length = polyLength(pts);
    out.push({
      id: s0.id,
      body: s0.ownerBodyId ?? null,
      pts,
      closed: false,
      length,
      width: s0.style.width,
      fit: { kind: 'free', rms: NaN },
      role: 'unused',
      box: box(pts),
      isStroke: true,
    });
  }
  for (const p0 of doc.sketch.primitives) {
    if (p0.kind === 'point') continue;
    const e = worldEntity(doc, { kind: 'primitive', value: p0 });
    if (e.kind !== 'primitive') continue;
    const { pts, closed } = samplePrimitive(e.value);
    out.push({
      id: p0.id,
      body: p0.ownerBodyId ?? null,
      pts,
      closed,
      length: polyLength(pts),
      width: 0,
      fit:
        e.value.kind === 'circle'
          ? { kind: 'circle', rms: 0, primitive: e.value }
          : { kind: 'free', rms: NaN },
      role: 'unused',
      box: box(pts),
      isStroke: false,
    });
  }
  return out;
}

// ---------- recognition ----------

export function recognize(doc: ProjectDocument): Recognition {
  const items = itemsOf(doc);
  const loose = items.filter((i) => !i.body);
  const widths = items.filter((i) => i.isStroke).map((i) => i.width);
  const tolW = 2.5 * (median(widths) || 0.0005);
  const open = items.filter(
    (i) => !(i.isStroke && dist(i.pts[0]!, i.pts[i.pts.length - 1]!) < 0.12 * i.length),
  );
  const lens = open.filter((i) => i.length > 8 * tolW).map((i) => i.length);
  const medLen = median(lens) || median(items.map((i) => i.length)) || 0.05;
  const tol = Math.max(tolW, 0.04 * medLen);
  const L = (m: number) => formatLength(m, doc.units, { approximate: isApproximate(doc) });

  // Closedness and fits.
  for (const it of items) {
    const a = it.pts[0]!;
    const b = it.pts[it.pts.length - 1]!;
    if (it.isStroke) it.closed = it.length > 4 * tol && dist(a, b) < Math.max(1.5 * tol, 0.12 * it.length);
    if (it.isStroke && (!it.body || it.closed)) it.fit = fitShape(it.pts, it.closed, it.length);
  }
  const diag = (i: Item) => Math.hypot(i.box.maxX - i.box.minX, i.box.maxY - i.box.minY);
  const centre = (i: Item) => ({ x: (i.box.minX + i.box.maxX) / 2, y: (i.box.minY + i.box.maxY) / 2 });
  const ends = (i: Item): Point[] => (i.closed ? [] : [i.pts[0]!, i.pts[i.pts.length - 1]!]);
  const straight = (i: Item) => !i.closed && (i.fit.kind === 'line' || (!i.isStroke && i.pts.length === 2));
  const nearEnd = (q: Point, i: Item) => ends(i).some((e) => dist(e, q) < tol);

  // Wheels: circles that mesh, or are joined by two tangent lines (a belt). These take precedence
  // over pivot marks and blocks.
  const drives: Suggestion[] = [];
  const circleOf = (i: Item) =>
    i.fit.kind === 'circle' && i.fit.primitive?.kind === 'circle' ? i.fit.primitive : null;
  const wheels = items.filter((i) => i.closed && circleOf(i) && circleOf(i)!.radius > 2 * tol);
  const done = (a: Item, b: Item) =>
    !!a.body &&
    !!b.body &&
    doc.model.joints.some(
      (j) =>
        (j.kind === 'gear' || j.kind === 'belt') &&
        [j.bodyA, j.bodyB].includes(a.body!) &&
        [j.bodyA, j.bodyB].includes(b.body!),
    );
  const lines = loose.filter((i) => !i.closed && straight(i) && i.isStroke);
  const zs = planes(doc);
  const planeOf = (i: Item) => {
    const st =
      doc.sketch.strokes.find((x) => x.id === i.id) ?? doc.sketch.primitives.find((x) => x.id === i.id);
    const l = st ? layerOf(doc, st) : undefined;
    return l ? zs.get(l.id) : undefined;
  };
  const itemsMeet = (a: Item, b: Item) => {
    const pa = planeOf(a);
    const pb = planeOf(b);
    return !pa || !pb || (pa.z0 < pb.z1 - 1e-12 && pb.z0 < pa.z1 - 1e-12);
  };
  for (let x = 0; x < wheels.length; x++)
    for (let y = x + 1; y < wheels.length; y++) {
      const A = wheels[x]!;
      const B = wheels[y]!;
      if (A.body && A.body === B.body) continue;
      if (!itemsMeet(A, B)) continue; // on planes that don't overlap: they can't mesh
      const ca = circleOf(A)!;
      const cb = circleOf(B)!;
      // Belt runs: a line with one end on each circle, tangent to both. Found first, so a belt
      // already made keeps its lines out of shape suggestions.
      const runs = lines.filter((l) => {
        if (l.role === 'belt') return false;
        const [p, q] = [l.pts[0]!, l.pts[l.pts.length - 1]!];
        const on = (e: Point, c: typeof ca) => Math.abs(dist(e, c.center) - c.radius) < 2 * tol;
        const ends = (on(p, ca) && on(q, cb)) || (on(p, cb) && on(q, ca));
        const off = (c: typeof ca) => Math.abs(distToSegment(c.center, p, q) - c.radius) < 2 * tol;
        return ends && off(ca) && off(cb);
      });
      if (done(A, B)) {
        for (const r of runs) r.role = 'belt';
        continue;
      }
      const d = dist(ca.center, cb.center);
      const meshTol = Math.max(tol, 0.06 * Math.min(ca.radius, cb.radius));
      const outside = Math.abs(d - (ca.radius + cb.radius));
      const inside = Math.abs(d - Math.abs(ca.radius - cb.radius));
      const mid = { x: (ca.center.x + cb.center.x) / 2, y: (ca.center.y + cb.center.y) / 2 };
      if (Math.min(outside, inside) < meshTol) {
        const mesh = outside <= inside ? 'external' : 'internal';
        drives.push({
          id: `gear:${[A.id, B.id].sort().join('+')}`,
          kind: 'gear',
          wheels: [A.id, B.id],
          mesh,
          at: mid,
          reason: `circles touch ${mesh === 'external' ? 'outside' : 'inside'} (within ${L(Math.min(outside, inside))})`,
        });
        A.role = A.body ? A.role : 'wheel';
        B.role = B.body ? B.role : 'wheel';
        continue;
      }
      if (d <= ca.radius + cb.radius) continue;
      if (runs.length < 2) continue;
      const [r1, r2] = runs as [Item, Item];
      const side = (l: Item, c: Point) => {
        const a = l.pts[0]!;
        const b = l.pts[l.pts.length - 1]!;
        return Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
      };
      const crossed = side(r1, ca.center) !== side(r1, cb.center);
      drives.push({
        id: `belt:${[A.id, B.id].sort().join('+')}`,
        kind: 'belt',
        wheels: [A.id, B.id],
        lines: [r1.id, r2.id],
        crossed,
        at: mid,
        reason: `two lines tangent to both circles${crossed ? ', crossing between them' : ''}`,
      });
      for (const w of [A, B]) if (!w.body) w.role = 'wheel';
      r1.role = 'belt';
      r2.role = 'belt';
    }

  // Racks, cams and slides (owner-approved 2026-12-16; ADR-015 amendment).
  const g0 = doc.model.groundBodyId;
  const joined = (a: string | null, b: string | null, kinds: string[]) =>
    !!a &&
    !!b &&
    doc.model.joints.some(
      (j) =>
        kinds.includes(j.kind) &&
        j.purpose === 'mechanism' &&
        jointBodies(j).includes(a) &&
        jointBodies(j).includes(b),
    );
  const seg = (i: Item) => ({ a: i.pts[0]!, b: i.pts[i.pts.length - 1]! });
  /** Where q falls along a straight item: distance off its line, and how far along (0…length). */
  const along = (q: Point, i: Item) => {
    const { a, b } = seg(i);
    const len = dist(a, b) || 1e-12;
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    const s0 = (q.x - a.x) * ux + (q.y - a.y) * uy;
    return { off: Math.abs((q.x - a.x) * uy - (q.y - a.y) * ux), s: s0, len };
  };
  const straightItems = items.filter(
    (i) => straight(i) && i.role !== 'belt' && i.role !== 'hatch' && i.role !== 'rack',
  );
  const drivesMore: Suggestion[] = [];
  const hatched = (r: Item) =>
    loose.some(
      (h) =>
        h !== r &&
        straight(h) &&
        h.length < 0.2 * medLen &&
        ends(h).some((e) => distToPoly(e, r.pts).d < 2 * tol),
    );
  // Rack: a circle (on a part, or loose) touching a straight line, away from the line's ends, on
  // another part or loose ink (the rack must be able to slide, so not a ground line).
  for (const w of wheels) {
    const c = circleOf(w)!;
    for (const r of straightItems) {
      if (r.body && r.body === w.body) continue;
      // A hatched line is the ground, and a rack must slide.
      if (!r.body && hatched(r)) continue;
      if (!itemsMeet(w, r)) continue;
      if (joined(w.body, r.body, ['rackPinion'])) continue;
      const h = along(c.center, r);
      const meshTol = Math.max(tol, 0.06 * c.radius);
      if (Math.abs(h.off - c.radius) > meshTol || h.s < 2 * tol || h.s > h.len - 2 * tol) continue;
      const { a, b } = seg(r);
      const t = h.s / h.len;
      drivesMore.push({
        id: `rack:${w.id}+${r.id}`,
        kind: 'rack',
        wheel: w.id,
        rack: r.id,
        at: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t },
        reason: `circle touches the line (within ${L(Math.abs(h.off - c.radius))})`,
      });
      if (!w.body && w.role === 'unused') w.role = 'wheel';
      if (!r.body) r.role = 'rack';
    }
  }
  // Cams and slides come after the ground and block readings below.

  // Roles of loose ink, before junctions: hatching, long lines, small closed shapes.
  const long = loose.filter((i) => straight(i) && i.length >= 0.8 * medLen && i.role === 'unused');
  for (const it of loose) {
    if (it.role !== 'unused') continue;
    if (!it.closed && straight(it) && it.length < 0.2 * medLen) {
      const touches = long.some((g) => g !== it && ends(it).some((e) => distToPoly(e, g.pts).d < 2 * tol));
      if (touches) it.role = 'hatch';
    } else if (it.closed && diag(it) < 1.2 * medLen) {
      // A block rides on a guide line that runs past it; a pivot mark is small and sits at a
      // link's end. Other closed shapes (a wheel, a plate) are left for the junctions to decide.
      const c = centre(it);
      const onLine = long.some((g) => {
        const h = distToPoly(c, g.pts);
        return h.d <= 0.5 * diag(it) + tol && ends(g).every((e) => dist(e, c) > diag(it));
      });
      if (onLine) it.role = 'block';
      else if (diag(it) < 0.35 * medLen) it.role = 'mark';
    }
  }
  // A ground line: long and straight, its own ends free, with an end or a block resting on it.
  const others = (it: Item) => items.filter((o) => o !== it && o.role !== 'hatch');
  for (const g of long) {
    if (g.role !== 'unused') continue;
    const free = ends(g).every((e) => others(g).every((o) => !nearEnd(e, o) && distToPoly(e, o.pts).d > tol));
    if (!free) continue;
    const rests = others(g).some(
      (o) =>
        (o.role === 'block' && distToPoly(centre(o), g.pts).d <= 0.5 * diag(o) + tol) ||
        ends(o).some((e) => {
          const h = distToPoly(e, g.pts);
          return h.d < tol && h.s > tol && h.s < g.length - tol;
        }),
    );
    if (rests) g.role = 'groundLine';
  }

  // Cam: a closed shape on a part that turns (pinned), and the end of a part (or a loose stroke)
  // resting on its edge.
  const turns = (b: string | null) =>
    !!b && doc.model.joints.some((j) => j.kind === 'revolute' && jointBodies(j).includes(b));
  const camItems = items.filter((i) => i.closed && i.body && turns(i.body) && i.length > 8 * tol);
  for (const cm of camItems) {
    for (const f of items) {
      if (f.closed || f === cm || (f.body && f.body === cm.body) || f.role === 'hatch' || f.role === 'belt')
        continue;
      if (f.role === 'groundLine' || (!f.body && f.length < 4 * tol)) continue;
      if (joined(cm.body, f.body, ['pinOnPath', 'pinInSlot'])) continue;
      for (const e of ends(f)) {
        const h = distToPoly(e, cm.pts);
        if (h.d >= tol) continue;
        const free =
          !f.body ||
          !doc.model.joints.some((j) => j.purpose === 'mechanism' && jointBodies(j).includes(f.body!));
        drivesMore.push({
          id: `cam:${cm.id}+${f.id}`,
          kind: 'cam',
          cam: cm.id,
          follower: f.id,
          tip: e,
          guide: free,
          at: e,
          reason: `end rests on the edge of a turning part (within ${L(h.d)})${free ? '; guided toward its centre' : ''}`,
        });
        break;
      }
    }
  }
  // Slide: a block whose centre sits on a straight line, or a straight rod lying along one, the
  // line on the ground or on another part.
  const guides = straightItems.filter((i) => i.length >= 0.5 * medLen);
  const collinear = new Set<string>();
  for (const g of guides) {
    for (const sl of items) {
      if (sl === g || (sl.body && sl.body === g.body) || sl.role === 'hatch' || sl.role === 'belt') continue;
      if (joined(sl.body ?? null, g.body ?? g0, ['prismatic'])) continue;
      if (!g.body && !sl.body && g.role !== 'groundLine') continue; // two loose lines: not a cue
      let at: Point | null = null;
      let why = '';
      const inDrive = drives.some(
        (x) => (x.kind === 'gear' || x.kind === 'belt') && x.wheels.includes(sl.id),
      );
      const block = sl.role === 'block' || (!!sl.body && sl.closed && diag(sl) < 1.2 * medLen && !inDrive);
      if (block && !drivesMore.some((x) => x.kind === 'rack' && x.wheel === sl.id)) {
        const c = centre(sl);
        const h = along(c, g);
        if (h.off <= 0.5 * diag(sl) + tol && h.s > 0 && h.s < h.len) {
          at = c;
          why = 'block sits on a straight line';
        }
      } else if (straight(sl) && sl.length > 4 * tol && sl.length < 0.9 * g.length) {
        const [p, q] = ends(sl) as [Point, Point];
        const hp = along(p, g);
        const hq = along(q, g);
        if (
          hp.off < tol &&
          hq.off < tol &&
          hp.s > -tol &&
          hq.s > -tol &&
          hp.s < hp.len + tol &&
          hq.s < hq.len + tol
        ) {
          at = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
          why = 'rod lies along a straight line';
          collinear.add(`${sl.id}|${g.id}`);
        }
      }
      if (!at) continue;
      drivesMore.push({
        id: `slide:${sl.id}+${g.id}`,
        kind: 'slide',
        slider: sl.id,
        guide: g.id,
        at,
        reason: why,
      });
    }
  }

  // Members: existing parts, loose candidates (decided below), ground cues.
  const candidate = (i: Item) => i.role === 'unused' || i.role === 'block';
  const memberOf = (i: Item): Member => (i.body ? { kind: 'body', id: i.body } : { kind: 'item', id: i.id });
  const pool = items.filter((i) => i.body || candidate(i));
  const junctions: Junction[] = [];

  // 1. Ends that meet (union-find over ends from different items).
  const E: { item: Item; p: Point }[] = [];
  for (const it of pool) for (const p of ends(it)) E.push({ item: it, p });
  const parent = E.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  for (let i = 0; i < E.length; i++)
    for (let j = i + 1; j < E.length; j++)
      if (E[i]!.item !== E[j]!.item && dist(E[i]!.p, E[j]!.p) < tol) parent[find(i)] = find(j);
  const groups = new Map<number, number[]>();
  E.forEach((_, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), i]));
  for (const g of groups.values()) {
    const its = [...new Set(g.map((i) => E[i]!.item))];
    if (its.length < 2) continue;
    const at = {
      x: g.reduce((s, i) => s + E[i]!.p.x, 0) / g.length,
      y: g.reduce((s, i) => s + E[i]!.p.y, 0) / g.length,
    };
    const spread = Math.max(...g.flatMap((i) => g.map((j) => dist(E[i]!.p, E[j]!.p))));
    junctions.push({
      at,
      members: its.map(memberOf),
      keys: its.map((i) => i.id),
      why: `ends within ${L(spread)}`,
    });
  }
  // 2. An end on another stroke's middle (a T), on a ground line, on a pivot mark, at a block.
  for (const it of pool) {
    if (it.role === 'block') continue;
    for (const e of ends(it)) {
      for (const o of items) {
        if (o === it || o.role === 'hatch' || (o.body && o.body === it.body)) continue;
        if (o.role === 'mark' || o.role === 'block') {
          const inside =
            e.x > o.box.minX - tol &&
            e.x < o.box.maxX + tol &&
            e.y > o.box.minY - tol &&
            e.y < o.box.maxY + tol;
          if (!inside) continue;
          if (o.role === 'mark')
            junctions.push({
              at: e,
              members: [{ kind: 'ground' }, memberOf(it)],
              keys: ['ground', it.id],
              why: 'end on a pivot mark',
            });
          else
            junctions.push({
              at: centre(o),
              members: [memberOf(it), memberOf(o)],
              keys: [it.id, o.id],
              why: 'end at the centre of a closed shape',
            });
          continue;
        }
        if (o.closed) continue;
        const h = distToPoly(e, o.pts);
        if (h.d >= tol || nearEnd(e, o)) continue;
        if (o.role === 'groundLine')
          junctions.push({
            at: e,
            members: [{ kind: 'ground' }, memberOf(it)],
            keys: ['ground', it.id],
            why: 'end on the ground line',
          });
        else if (!o.body && !candidate(o)) continue;
        else
          junctions.push({
            at: e,
            members: [memberOf(o), memberOf(it)],
            keys: [o.id, it.id],
            why: `end on another stroke (${L(h.d)} off)`,
          });
      }
    }
  }
  // 3. Strokes that cross away from their ends (an X).
  const crossable = pool.filter((i) => !i.closed && i.role !== 'block' && i.length > 4 * tol);
  const simple = new Map(crossable.map((i) => [i, simplify(i.pts, tol / 4)]));
  for (let a = 0; a < crossable.length; a++)
    for (let b = a + 1; b < crossable.length; b++) {
      const A = crossable[a]!;
      const B = crossable[b]!;
      if (A.body && A.body === B.body) continue;
      const pa = simple.get(A)!;
      const pb = simple.get(B)!;
      const hits: Point[] = [];
      for (let i = 1; i < pa.length; i++)
        for (let j = 1; j < pb.length; j++) {
          const x = segIntersect(pa[i - 1]!, pa[i]!, pb[j - 1]!, pb[j]!);
          if (!x || hits.some((h) => dist(h, x) < tol)) continue;
          if ([...ends(A), ...ends(B)].some((e) => dist(e, x) < 2 * tol)) continue;
          hits.push(x);
        }
      for (const x of hits)
        junctions.push({
          at: x,
          members: [memberOf(A), memberOf(B)],
          keys: [A.id, B.id],
          why: 'strokes cross',
        });
    }

  // Merge junctions at the same place.
  const key = (m: Member) => (m.kind === 'ground' ? 'ground' : `${m.kind}:${m.id}`);
  const merged: Junction[] = [];
  for (const j of junctions) {
    const same = merged.find(
      (m) => dist(m.at, j.at) < tol && j.members.some((x) => m.members.some((y) => key(x) === key(y))),
    );
    if (!same) {
      merged.push({ ...j, members: [...j.members], keys: [...j.keys] });
      continue;
    }
    for (const x of j.members) if (!same.members.some((y) => key(x) === key(y))) same.members.push(x);
    for (const k of j.keys) if (!same.keys.includes(k)) same.keys.push(k);
    if (!same.why.includes(j.why)) same.why += `; ${j.why}`;
  }

  // Roles: loose candidates in a junction are links (or blocks); the rest are unused.
  const inJunction = new Set(
    merged.flatMap((j) => j.members.flatMap((m) => (m.kind === 'item' ? [m.id] : []))),
  );
  for (const it of loose)
    if (candidate(it)) it.role = inJunction.has(it.id) ? (it.role === 'block' ? 'block' : 'link') : 'unused';

  // Suggestions.
  const suggestions: Suggestion[] = [...drives, ...drivesMore];
  for (const it of loose)
    if (it.role === 'link' || it.role === 'block')
      suggestions.push({
        id: `part:${it.id}`,
        kind: 'part',
        itemIds: [it.id],
        at: it.pts[Math.floor(it.pts.length / 2)]!,
        reason: it.role === 'block' ? 'closed shape joined to a link' : 'its ends meet other strokes',
      });
  const ground = doc.model.groundBodyId;
  const bodyKey = (m: Member) => (m.kind === 'ground' ? ground : m.kind === 'body' ? m.id : `item:${m.id}`);
  for (const j0 of merged) {
    // A rod lying along a line slides on it (above): where its ends touch the line is not a pin
    // to that line (a part pinned there to the rod keeps its pin).
    const along0 = [...collinear].map((pair) => pair.split('|') as [string, string]);
    const drop = new Set(
      along0.flatMap(([r, g]) => {
        if (!j0.keys.includes(r)) return [];
        const gi = items.find((i) => i.id === g);
        return gi?.body ? [`body:${gi.body}`, `item:${g}`] : ['ground', `item:${g}`];
      }),
    );
    const j = drop.size
      ? {
          ...j0,
          members: j0.members.filter((m) => !drop.has(m.kind === 'ground' ? 'ground' : `${m.kind}:${m.id}`)),
          keys: j0.keys.filter((k) => !drop.has(k === 'ground' ? 'ground' : `item:${k}`)),
        }
      : j0;
    const members = [...new Map(j.members.map((m) => [bodyKey(m), m])).values()];
    if (members.length < 2) continue;
    // Already joined here (every member to the first, by an existing joint at this point)?
    const bodies = members.map(bodyKey);
    const done = bodies.slice(1).every((b) =>
      doc.model.joints.some((x) => {
        if (x.purpose !== 'mechanism') return false;
        const pair = [x.bodyA, x.bodyB];
        if (!pair.includes(b) || !pair.some((p) => bodies.includes(p) && p !== b)) return false;
        const w = jointWorldPoint(doc, x);
        return !!w && dist(w, j.at) < tol;
      }),
    );
    if (done) continue;
    members.sort((p, q) => (p.kind === 'ground' ? -1 : q.kind === 'ground' ? 1 : 0));
    suggestions.push({
      id: `pin:${[...j.keys].sort().join('+')}@${Math.round(j.at.x / tol)},${Math.round(j.at.y / tol)}`,
      kind: 'pin',
      at: j.at,
      members,
      reason: j.why,
    });
  }
  for (const it of loose) {
    if (it.role !== 'unused' || !it.isStroke || it.fit.kind === 'free' || it.length < 4 * tol) continue;
    const kind = it.fit.kind;
    suggestions.push({
      id: `shape:${it.id}`,
      kind: 'shape',
      itemId: it.id,
      shape: kind,
      primitive: { ...it.fit.primitive!, sourceStrokeIds: [it.id] },
      reason: `ink within ${L(it.fit.rms)} of a ${kind === 'line' ? 'straight line' : kind}`,
    });
  }
  // Leave out joints that would stop the mechanism moving (a count of freedoms: 3 per part, less
  // what each joint takes), and put the ones that leave it one freedom first.
  const shown: Suggestion[] = [];
  const locking: Suggestion[] = [];
  for (const sg of suggestions) {
    const m = mobility(doc, sg, suggestions);
    if (m && m.before >= 1 && m.after < 1) locking.push(sg);
    else shown.push(sg);
  }
  return {
    suggestions: shown,
    locking,
    tolerance: tol,
    items: loose.map((i) => ({ id: i.id, role: i.role, fit: i.fit })),
  };
}

// ---------- freedoms ----------

/** Freedoms each joint takes (Grübler): a pin or a slider 2, a weld 3, the rest 1. */
const COST: Record<Joint['kind'], number> = {
  revolute: 2,
  prismatic: 2,
  fixed: 3,
  pinInSlot: 1,
  pinOnPath: 1,
  gear: 1,
  belt: 1,
  rackPinion: 1,
  rope: 1,
};

/**
 * Freedoms of the parts a joint suggestion touches (and everything joined to them), before and
 * after accepting it, by count: 3 per part, less what each joint takes. Ink that would become a
 * part counts as a free part. A count, not a solve: redundant joints can fool it, so it only
 * hides suggestions that would plainly lock the mechanism. Null for parts and shapes.
 */
export function mobility(
  doc: ProjectDocument,
  s: Suggestion,
  all: readonly Suggestion[],
): { before: number; after: number } | null {
  if (s.kind === 'part' || s.kind === 'shape') return null;
  const g = doc.model.groundBodyId;
  const ownerOf = (id: string) =>
    doc.sketch.strokes.find((x) => x.id === id)?.ownerBodyId ??
    doc.sketch.primitives.find((x) => x.id === id)?.ownerBodyId;
  const bodyKey = (id: string) => {
    const o = ownerOf(id);
    if (o) return o;
    const ps = all.find((x) => x.kind === 'part' && x.itemIds.includes(id));
    return `new:${ps ? ps.id : id}`;
  };
  const mech = doc.model.joints.filter((j) => j.purpose === 'mechanism');
  const pinned = (b: string) =>
    !b.startsWith('new:') &&
    mech.some((j) => j.kind === 'revolute' && jointBodies(j).includes(b) && jointBodies(j).includes(g));
  const sliding = (b: string) =>
    !b.startsWith('new:') &&
    mech.some((j) => j.kind === 'prismatic' && jointBodies(j).includes(b) && jointBodies(j).includes(g));
  let bodies: string[];
  let cost: number;
  switch (s.kind) {
    case 'pin': {
      bodies = [
        ...new Set(
          s.members.map((m) => (m.kind === 'ground' ? g : m.kind === 'body' ? m.id : bodyKey(m.id))),
        ),
      ];
      cost = 2 * (bodies.length - 1);
      break;
    }
    case 'gear':
    case 'belt': {
      bodies = s.wheels.map(bodyKey);
      cost = 1 + 2 * bodies.filter((b) => !pinned(b)).length;
      bodies.push(g);
      break;
    }
    case 'rack': {
      const pinion = bodyKey(s.wheel);
      const rack = bodyKey(s.rack);
      bodies = [pinion, rack, g];
      cost = 1 + (pinned(pinion) ? 0 : 2) + (sliding(rack) ? 0 : 2);
      break;
    }
    case 'cam': {
      bodies = [bodyKey(s.cam), bodyKey(s.follower), ...(s.guide ? [g] : [])];
      cost = 1 + (s.guide ? 2 : 0);
      break;
    }
    case 'slide': {
      bodies = [bodyKey(s.slider), ownerOf(s.guide) ?? g];
      cost = 2;
      break;
    }
  }
  // The parts joined to these (union-find over the mechanism's joints).
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    const p = parent.get(x) ?? x;
    if (p === x) return x;
    const r = find(p);
    parent.set(x, r);
    return r;
  };
  const join = (a: string, b: string) => parent.set(find(a), find(b));
  for (const j of mech) {
    const bs = jointBodies(j);
    for (const b of bs.slice(1)) join(bs[0]!, b);
  }
  for (const b of bodies.slice(1)) join(bodies[0]!, b);
  const root = find(bodies[0]!);
  const inSet = (b: string) => find(b) === root;
  const existing = doc.model.bodies.filter((b) => b.id !== g && inSet(b.id)).length;
  const fresh = new Set(bodies.filter((b) => b.startsWith('new:'))).size;
  const taken = mech.filter((j) => jointBodies(j).some(inSet)).reduce((n, j) => n + COST[j.kind], 0);
  const before = 3 * (existing + fresh) - taken;
  return { before, after: before - cost };
}

// ---------- accepting ----------

/**
 * The line or circle a pen stroke clearly is (world terms), or null: for tools that need exact
 * geometry (gears, belts, racks) when the user drew it by hand.
 */
export function fitInk(doc: ProjectDocument, strokeId: string): Primitive | null {
  const it = itemsOf(doc).find((i) => i.id === strokeId && i.isStroke);
  if (!it) return null;
  const a = it.pts[0]!;
  const b = it.pts[it.pts.length - 1]!;
  const closed = dist(a, b) < 0.12 * it.length;
  const f = fitShape(it.pts, closed, it.length);
  return f.kind === 'line' || f.kind === 'circle' ? (f.primitive ?? null) : null;
}

/** The circle fitted to an owned stroke, in world terms (recognize() fits owned closed strokes too). */
function fitOwnedCircle(doc: ProjectDocument, strokeId: string): Primitive | undefined {
  const it = itemsOf(doc).find((i) => i.id === strokeId);
  if (!it) return undefined;
  return fitShape(it.pts, true, it.length).primitive;
}

export interface AcceptOptions {
  /** A pin accepted as a weld. */
  weld?: boolean;
  /** Join the loose strokes of a pin's members into one part instead of pinning them. */
  join?: boolean;
  /** A belt the other way round (open ↔ crossed). */
  flip?: boolean;
  /** A cam without the straight guide for its follower. */
  noGuide?: boolean;
}

/**
 * The command for accepting a suggestion: Make part, the pin (making any suggested parts it
 * needs first), or the fitted geometry. One command, so one undo.
 */
export function acceptCommand(
  doc: ProjectDocument,
  s: Suggestion,
  all: readonly Suggestion[],
  opts: AcceptOptions = {},
): { command: Command; label: string } {
  if (s.kind === 'shape')
    return {
      command: { type: 'add', primitives: [{ ...s.primitive, id: ulid() }] },
      label: `Add ${s.shape} from ink`,
    };
  if (s.kind === 'gear' || s.kind === 'belt' || s.kind === 'rack' || s.kind === 'cam' || s.kind === 'slide') {
    const commands: Command[] = [];
    let d = doc;
    const run = (c: Command) => {
      commands.push(c);
      d = applyCommand(d, c).doc;
    };
    const owner = (id: string) =>
      d.sketch.strokes.find((x) => x.id === id)?.ownerBodyId ??
      d.sketch.primitives.find((x) => x.id === id)?.ownerBodyId;
    /** The part an item is on, making it (with its suggested part's ink) when it is loose. */
    const bodyFor = (id: string, also: string[] = []): string => {
      const o = owner(id);
      if (o) return o;
      const sug = all.find((x) => x.kind === 'part' && x.itemIds.includes(id));
      const r = makePartCommand(d, [...new Set([...(sug?.kind === 'part' ? sug.itemIds : [id]), ...also])]);
      if (!r) throw new Error('That ink could not be made into a part.');
      run(r.command);
      return r.bodyId;
    };
    /**
     * Exact geometry for an item: the primitive itself, or one fitted to the ink (the ink stays,
     * and the fit names it). On the ink's part; loose ink becomes a part when `part` is asked.
     */
    const exact = (id: string, want: 'circle' | 'segment', part: boolean): string => {
      const prim = d.sketch.primitives.find((p) => p.id === id);
      if (prim) {
        if (prim.kind !== want) throw new Error('That is no longer the right shape.');
        if (part && !prim.ownerBodyId) run(makePartCommand(d, [id])!.command);
        return id;
      }
      const st = d.sketch.strokes.find((x) => x.id === id);
      const made = d.sketch.primitives.find((p) => p.kind === want && p.sourceStrokeIds?.includes(id));
      if (st && made) {
        if (part && !made.ownerBodyId) bodyFor(id, [made.id]);
        return made.id;
      }
      const fit =
        want === 'circle'
          ? (recognize(d).items.find((x) => x.id === id)?.fit.primitive ?? fitOwnedCircle(d, id))
          : fitInk(d, id);
      if (!st || fit?.kind !== want)
        throw new Error(
          want === 'circle' ? 'That wheel is no longer a circle.' : 'That line is no longer straight.',
        );
      const cid = ulid();
      const ob = st.ownerBodyId ? bodyById(d, st.ownerBodyId) : undefined;
      const local = (q: Point) => (ob ? worldToLocal(ob.pose, q) : q);
      const geometry =
        fit.kind === 'circle'
          ? { kind: 'circle' as const, center: local(fit.center), radius: fit.radius }
          : fit.kind === 'segment'
            ? { kind: 'segment' as const, start: local(fit.start), end: local(fit.end) }
            : null;
      run({
        type: 'add',
        primitives: [
          {
            ...geometry!,
            id: cid,
            sourceStrokeIds: [id],
            ...(ob ? { ownerBodyId: ob.id } : {}),
            ...(st.layerId ? { layerId: st.layerId } : {}),
          } as Primitive,
        ],
      });
      if (part && !ob) bodyFor(id, [cid]);
      return cid;
    };
    if (s.kind === 'gear' || s.kind === 'belt') {
      // Each wheel needs a circle on its own part.
      const [a, b] = s.wheels.map((id) => exact(id, 'circle', true)) as [string, string];
      run(
        s.kind === 'gear'
          ? gearJointCommand(d, { circleA: a, circleB: b }).command
          : beltJointCommand(d, { circleA: a, circleB: b, crossed: s.crossed !== !!opts.flip }).command,
      );
      return {
        command: { type: 'batch', commands },
        label: s.kind === 'gear' ? 'Add gears' : s.crossed !== !!opts.flip ? 'Add crossed belt' : 'Add belt',
      };
    }
    if (s.kind === 'rack') {
      const circle = exact(s.wheel, 'circle', true);
      const line = exact(s.rack, 'segment', true);
      run(rackJointCommand(d, { circle, rackLine: line }).command);
      return { command: { type: 'batch', commands }, label: 'Add rack and pinion' };
    }
    if (s.kind === 'slide') {
      const slider = bodyFor(s.slider);
      const guide = exact(s.guide, 'segment', false);
      run(sliderJointCommand(d, { slider, guideId: guide }).command);
      return { command: { type: 'batch', commands }, label: 'Add slider' };
    }
    // A cam: the follower's tip rides the cam's edge; a free follower is guided toward the cam.
    const follower = bodyFor(s.follower);
    const path = pathRefFor(d, s.cam);
    if (typeof path === 'string') throw new Error(path);
    const cam = curvedSlotJointCommand(d, { pinBody: follower, at: s.tip, path });
    run(cam.command);
    if (s.guide && !opts.noGuide && freeFollower(d, cam.jointId))
      run(guideFollowerCommand(d, cam.jointId).command);
    return { command: { type: 'batch', commands }, label: 'Add cam' };
  }
  if (s.kind === 'part') {
    const r = makePartCommand(doc, s.itemIds);
    if (!r) throw new Error('That ink is already part of a part.');
    return { command: r.command, label: 'Make part' };
  }
  const commands: Command[] = [];
  let d = doc;
  const run = (c: Command) => {
    commands.push(c);
    d = applyCommand(d, c).doc;
  };
  if (opts.join) {
    const ids = s.members.flatMap((m) => (m.kind === 'item' ? [m.id] : []));
    const r = makePartCommand(d, ids);
    if (!r || ids.length < 2) throw new Error('Only loose strokes can be joined into one part.');
    return { command: r.command, label: 'Make part (joined)' };
  }
  // Members as parts: a loose stroke becomes its own part (or the part a suggestion gives it).
  const bodies: string[] = [];
  for (const m of s.members) {
    if (m.kind === 'ground') bodies.push(doc.model.groundBodyId);
    else if (m.kind === 'body') bodies.push(m.id);
    else {
      const owner =
        d.sketch.strokes.find((x) => x.id === m.id)?.ownerBodyId ??
        d.sketch.primitives.find((x) => x.id === m.id)?.ownerBodyId;
      if (owner) {
        bodies.push(owner);
        continue;
      }
      const sug = all.find((x) => x.kind === 'part' && x.itemIds.includes(m.id));
      const r = makePartCommand(d, sug?.kind === 'part' ? sug.itemIds : [m.id]);
      if (!r) throw new Error('A stroke of this pin could not be made into a part.');
      run(r.command);
      bodies.push(r.bodyId);
    }
  }
  const unique = [...new Set(bodies)];
  if (unique.length < 2) throw new Error('This pin joins a part to itself.');
  const kind = opts.weld ? 'fixed' : 'revolute';
  for (const b of unique.slice(1)) run(pinJointCommand(d, { kind, a: unique[0]!, b, at: s.at }).command);
  const name = (b: string) => (b === doc.model.groundBodyId ? 'ground' : (bodyById(d, b)?.name ?? 'a part'));
  return {
    command: commands.length === 1 ? commands[0]! : { type: 'batch', commands },
    label: `${opts.weld ? 'Weld' : 'Pin'} ${unique.map(name).join(' – ')}`,
  };
}
