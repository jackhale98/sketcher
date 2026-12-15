/** Planar geometry helpers in world units (m, rad). Pure functions. */

import type { Point } from './coords.ts';

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export const EMPTY_BOX: Box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };

export function boxOfPoints(xs: Iterable<Point>): Box {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const p of xs) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

export function unionBox(a: Box, b: Box): Box {
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

export function inflate(b: Box, d: number): Box {
  return { minX: b.minX - d, minY: b.minY - d, maxX: b.maxX + d, maxY: b.maxY + d };
}

export function boxesOverlap(a: Box, b: Box): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

export function boxContains(outer: Box, inner: Box): boolean {
  return (
    inner.minX >= outer.minX &&
    inner.maxX <= outer.maxX &&
    inner.minY >= outer.minY &&
    inner.maxY <= outer.maxY
  );
}

export function isEmptyBox(b: Box): boolean {
  return !(b.minX <= b.maxX && b.minY <= b.maxY);
}

export function dist(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Distance from p to segment ab. */
export function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y);
}

/** Normalise an angle to [0, 2π). */
export function angle0To2Pi(t: number): number {
  const r = t % (2 * Math.PI);
  return r < 0 ? r + 2 * Math.PI : r;
}

/** Whether angle `t` lies on the arc starting at `start` sweeping `sweep` (signed). */
export function angleOnArc(t: number, start: number, sweep: number): boolean {
  if (Math.abs(sweep) >= 2 * Math.PI) return true;
  const rel = sweep >= 0 ? angle0To2Pi(t - start) : angle0To2Pi(start - t);
  return rel <= Math.abs(sweep) + 1e-12;
}

export function pointOnCircle(c: Point, r: number, t: number): Point {
  return { x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) };
}

/** Distance from p to an arc. */
export function distToArc(p: Point, c: Point, r: number, start: number, sweep: number): number {
  const t = Math.atan2(p.y - c.y, p.x - c.x);
  if (angleOnArc(t, start, sweep)) return Math.abs(Math.hypot(p.x - c.x, p.y - c.y) - r);
  return Math.min(dist(p, pointOnCircle(c, r, start)), dist(p, pointOnCircle(c, r, start + sweep)));
}

/** Bounding box of an arc (exact: endpoints plus axis crossings inside the sweep). */
export function arcBox(c: Point, r: number, start: number, sweep: number): Box {
  const pts = [pointOnCircle(c, r, start), pointOnCircle(c, r, start + sweep)];
  for (let k = 0; k < 4; k++) {
    const t = (k * Math.PI) / 2;
    if (angleOnArc(t, start, sweep)) pts.push(pointOnCircle(c, r, t));
  }
  return boxOfPoints(pts);
}

/** Uniform scale of point p by factor k about origin o. */
export function scaleAbout(p: Point, o: Point, k: number): Point {
  return { x: o.x + (p.x - o.x) * k, y: o.y + (p.y - o.y) * k };
}

/** Whether a point lies inside (or on) a box. */
export function boxHasPoint(b: Box, p: Point): boolean {
  return p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY;
}

function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const o = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = o(c, d, a);
  const d2 = o(c, d, b);
  const d3 = o(a, b, c);
  const d4 = o(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const on = (p: Point, q: Point, r: Point) =>
    Math.min(p.x, q.x) <= r.x &&
    r.x <= Math.max(p.x, q.x) &&
    Math.min(p.y, q.y) <= r.y &&
    r.y <= Math.max(p.y, q.y);
  return (
    (d1 === 0 && on(c, d, a)) ||
    (d2 === 0 && on(c, d, b)) ||
    (d3 === 0 && on(a, b, c)) ||
    (d4 === 0 && on(a, b, d))
  );
}

/** Whether segment ab touches box b (an end inside, or crossing an edge). */
export function segmentTouchesBox(a: Point, b: Point, box: Box): boolean {
  if (boxHasPoint(box, a) || boxHasPoint(box, b)) return true;
  const c = [
    { x: box.minX, y: box.minY },
    { x: box.maxX, y: box.minY },
    { x: box.maxX, y: box.maxY },
    { x: box.minX, y: box.maxY },
  ];
  return c.some((p, i) => segmentsCross(a, b, p, c[(i + 1) % 4]!));
}

/** Whether a circle's outline (or an arc of it) touches box b. */
export function arcTouchesBox(c: Point, r: number, start: number, sweep: number, box: Box): boolean {
  // Polygon of the arc, fine enough that the chord error is below 1e-4 of the radius.
  const n = Math.max(8, Math.ceil((Math.abs(sweep) / (2 * Math.PI)) * 256));
  let prev = pointOnCircle(c, r, start);
  for (let i = 1; i <= n; i++) {
    const q = pointOnCircle(c, r, start + (sweep * i) / n);
    if (segmentTouchesBox(prev, q, box)) return true;
    prev = q;
  }
  return false;
}
