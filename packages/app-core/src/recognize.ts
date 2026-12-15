/**
 * Recognition assistance (plan §10, ADR-015): suggested parts, pins and shapes read from the ink.
 * A pure function of the document; it never edits anything. Accepting a suggestion builds the
 * same commands the Make part and Joint tools build, so the result is ordinary and undoable.
 *
 * Pipeline: fit each loose stroke (line, circle, arc, free) → find junctions (ends that meet, an
 * end on another stroke, strokes that cross, an end on a pivot mark, ground line or block) →
 * give strokes roles (link, ground line, hatching, pivot mark, block, unused) → suggestions.
 */
import type { Primitive, ProjectDocument } from '@mechsketch/schema';
import { SAMPLE_STRIDE } from '@mechsketch/sketch';
import { bodyById, makePartCommand, worldEntity, worldToLocal } from './bodies.ts';
import { applyCommand, type Command } from './commands.ts';
import type { Point } from './coords.ts';
import { isApproximate } from './document.ts';
import { dist, distToSegment } from './geometry.ts';
import { ulid } from './ids.ts';
import { beltJointCommand, gearJointCommand, pinJointCommand } from './joints.ts';
import { layerOf, planes } from './layers.ts';
import { jointWorldPoint } from './mechanism.ts';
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
    };

export interface Recognition {
  suggestions: Suggestion[];
  /** The tolerance used (m): see ADR-015. */
  tolerance: number;
  /** Every loose stroke's fit and role, for the overlay and for tests. */
  items: { id: string; role: Role; fit: Fit }[];
}

export type Role = 'link' | 'block' | 'groundLine' | 'hatch' | 'mark' | 'wheel' | 'belt' | 'unused';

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
  const suggestions: Suggestion[] = [...drives];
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
  for (const j of merged) {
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
  return {
    suggestions,
    tolerance: tol,
    items: loose.map((i) => ({ id: i.id, role: i.role, fit: i.fit })),
  };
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
  if (s.kind === 'gear' || s.kind === 'belt') {
    const commands: Command[] = [];
    let d = doc;
    const run = (c: Command) => {
      commands.push(c);
      d = applyCommand(d, c).doc;
    };
    // Each wheel needs a circle on its own part: fit one to the ink (the ink stays), then make
    // the part (or put the circle on the wheel's part when it already has one).
    const circleIds = s.wheels.map((id) => {
      const prim = d.sketch.primitives.find((p) => p.id === id);
      if (prim?.kind === 'circle') {
        if (!prim.ownerBodyId) run(makePartCommand(d, [id])!.command);
        return id;
      }
      const it = recognize(d).items.find((x) => x.id === id);
      const st = d.sketch.strokes.find((x) => x.id === id);
      const fit = it?.fit.primitive ?? fitOwnedCircle(d, id);
      if (!st || fit?.kind !== 'circle') throw new Error('That wheel is no longer a circle.');
      const cid = ulid();
      const owner = st.ownerBodyId ? bodyById(d, st.ownerBodyId) : undefined;
      const centre = owner ? worldToLocal(owner.pose, fit.center) : fit.center;
      run({
        type: 'add',
        primitives: [
          {
            kind: 'circle',
            id: cid,
            center: centre,
            radius: fit.radius,
            sourceStrokeIds: [id],
            ...(owner ? { ownerBodyId: owner.id } : {}),
            ...(st.layerId ? { layerId: st.layerId } : {}),
          },
        ],
      });
      if (!owner) run(makePartCommand(d, [id, cid])!.command);
      return cid;
    });
    const [a, b] = circleIds as [string, string];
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
