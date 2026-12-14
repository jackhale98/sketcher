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
