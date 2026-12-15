/**
 * The drawing as vector shapes in world metres (ADR-011): ink as filled outlines, geometry as
 * lines, circles and arcs, pin joints as rings. Shared by the SVG and PDF exports, which only map
 * metres to their page units. DOM-free.
 */
import type { ProjectDocument } from '@mechsketch/schema';
import { inkOutline } from '@mechsketch/sketch';
import { worldEntity } from './bodies.ts';
import type { Point } from './coords.ts';
import { entityBox } from './document.ts';
import { EMPTY_BOX, unionBox, type Box } from './geometry.ts';
import { jointWorldPoint } from './mechanism.ts';

export type Shape =
  /** Closed polygon, flat x,y pairs: a freehand stroke's ink. */
  | { kind: 'ink'; xy: number[]; color: string | null }
  | { kind: 'line'; points: Point[]; closed: boolean }
  | { kind: 'circle'; center: Point; r: number }
  /** CCW positive sweep from `start` (radians). */
  | { kind: 'arc'; center: Point; r: number; start: number; sweep: number }
  | { kind: 'dot'; at: Point }
  /** A pin joint; `ground` when one side is the ground. */
  | { kind: 'pin'; at: Point; ground: boolean };

/** Every shape of the drawing at the document's poses (pass a document with study poses applied). */
export function drawingShapes(doc: ProjectDocument): Shape[] {
  const out: Shape[] = [];
  for (const s0 of doc.sketch.strokes) {
    const e = worldEntity(doc, { kind: 'stroke', value: s0 });
    if (e.kind !== 'stroke') continue;
    const xy = inkOutline(e.value.samples, e.value.style.width);
    if (xy.length >= 6) out.push({ kind: 'ink', xy, color: e.value.style.color || null });
  }
  for (const p0 of doc.sketch.primitives) {
    const e = worldEntity(doc, { kind: 'primitive', value: p0 });
    if (e.kind !== 'primitive') continue;
    const p = e.value;
    switch (p.kind) {
      case 'segment':
        out.push({ kind: 'line', points: [p.start, p.end], closed: false });
        break;
      case 'polyline':
        out.push({ kind: 'line', points: p.points, closed: p.closed });
        break;
      case 'circle':
        out.push({ kind: 'circle', center: p.center, r: p.radius });
        break;
      case 'arc':
        out.push({ kind: 'arc', center: p.center, r: p.radius, start: p.startAngle, sweep: p.sweepAngle });
        break;
      case 'point':
        out.push({ kind: 'dot', at: p.at });
        break;
    }
  }
  for (const j of doc.model.joints) {
    if (j.purpose !== 'mechanism') continue;
    if (j.kind !== 'revolute' && j.kind !== 'pinInSlot' && j.kind !== 'pinOnPath') continue;
    const at = jointWorldPoint(doc, j);
    const g = doc.model.groundBodyId;
    if (at) out.push({ kind: 'pin', at, ground: j.bodyA === g || j.bodyB === g });
  }
  return out;
}

/** World bounding box of the whole drawing (empty box when there is nothing). */
export function drawingBox(doc: ProjectDocument): Box {
  let box = EMPTY_BOX;
  for (const value of doc.sketch.strokes)
    box = unionBox(box, entityBox(worldEntity(doc, { kind: 'stroke', value })));
  for (const value of doc.sketch.primitives)
    box = unionBox(box, entityBox(worldEntity(doc, { kind: 'primitive', value })));
  return box;
}

/** Points of an arc for page formats that draw curves as Béziers: one cubic per ≤ 90°. */
export function arcBeziers(c: Point, r: number, start: number, sweep: number): Point[][] {
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9));
  const d = sweep / n;
  const k = (4 / 3) * Math.tan(d / 4);
  const out: Point[][] = [];
  for (let i = 0; i < n; i++) {
    const a0 = start + i * d;
    const a1 = a0 + d;
    const p0 = { x: c.x + r * Math.cos(a0), y: c.y + r * Math.sin(a0) };
    const p3 = { x: c.x + r * Math.cos(a1), y: c.y + r * Math.sin(a1) };
    out.push([
      p0,
      { x: p0.x - k * r * Math.sin(a0), y: p0.y + k * r * Math.cos(a0) },
      { x: p3.x + k * r * Math.sin(a1), y: p3.y - k * r * Math.cos(a1) },
      p3,
    ]);
  }
  return out;
}
