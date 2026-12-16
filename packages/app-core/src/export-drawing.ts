/**
 * The drawing as vector shapes in world metres (ADR-011): ink as filled outlines, geometry as
 * lines, circles and arcs, pin joints as rings, ropes along their route. Optionally, from the open study, the paths of
 * pinned points (traces) and the moving parts at several steps (positions, drawn faint). Shared by
 * the SVG and PDF exports, which only map metres to their page units. DOM-free.
 */
import type { Pose2, ProjectDocument } from '@mechsketch/schema';
import { inkOutline } from '@mechsketch/sketch';
import { withPoses, worldEntity } from './bodies.ts';
import type { Point } from './coords.ts';
import { entityBox } from './document.ts';
import { EMPTY_BOX, unionBox, type Box } from './geometry.ts';
import { jointWorldPoint } from './mechanism.ts';
import { ropeShape, ropeStopsWorld } from './rope.ts';
import { noteLabel, noteWorld } from './notes.ts';
import { bodyLayer, layerOf } from './layers.ts';
import type { StudyResult } from './study.ts';

/**
 * `ghost`: a moving part at another step of the motion, drawn faint under the drawing. `color`:
 * its layer's colour; `faded`: on a layer kept out of the mechanism (a parked option).
 */
type Tone = { ghost?: boolean; color?: string; faded?: boolean };
export type Shape = Tone &
  (
    | /** Closed polygon, flat x,y pairs: a freehand stroke's ink. */
      { kind: 'ink'; xy: number[]; color: string | null }
    | { kind: 'line'; points: Point[]; closed: boolean }
    | { kind: 'circle'; center: Point; r: number }
    /** CCW positive sweep from `start` (radians). */
    | { kind: 'arc'; center: Point; r: number; start: number; sweep: number }
    | { kind: 'dot'; at: Point }
    /** A pin joint; `ground` when one side is the ground. */
    | { kind: 'pin'; at: Point; ground: boolean }
    /** Part of a pinned point's path over the study (unsolved steps break it into runs). */
    | { kind: 'trace'; points: Point[] }
    /** A note: a dot at its point, the text to the right (M6). */
    | { kind: 'note'; at: Point; text: string }
  );

/**
 * Every shape of the drawing at the document's poses (pass a document with study poses applied).
 * `bodies` keeps only the geometry of those parts (and no joints).
 */
export function drawingShapes(doc: ProjectDocument, opts: { bodies?: ReadonlySet<string> } = {}): Shape[] {
  const out: Shape[] = [];
  const keep = (owner: string | undefined) => !opts.bodies || (!!owner && opts.bodies.has(owner));
  // Layers (ADR-016): hidden ones are left out; colours and parked layers carry over.
  const tone = (l: ReturnType<typeof layerOf>): Tone | null =>
    !l
      ? {}
      : !l.visible
        ? null
        : { ...(l.color ? { color: l.color } : {}), ...(l.inMechanism ? {} : { faded: true }) };
  for (const s0 of doc.sketch.strokes) {
    if (!keep(s0.ownerBodyId)) continue;
    const t = tone(layerOf(doc, s0));
    if (!t) continue;
    const e = worldEntity(doc, { kind: 'stroke', value: s0 });
    if (e.kind !== 'stroke') continue;
    const xy = inkOutline(e.value.samples, e.value.style.width);
    if (xy.length >= 6) out.push({ kind: 'ink', xy, color: e.value.style.color || null, ...t } as Shape);
  }
  for (const p0 of doc.sketch.primitives) {
    if (!keep(p0.ownerBodyId)) continue;
    const t = tone(layerOf(doc, p0));
    if (!t) continue;
    const e = worldEntity(doc, { kind: 'primitive', value: p0 });
    if (e.kind !== 'primitive') continue;
    const p = e.value;
    switch (p.kind) {
      case 'segment':
        out.push({ kind: 'line', points: [p.start, p.end], closed: false, ...t });
        break;
      case 'polyline':
        out.push({ kind: 'line', points: p.points, closed: p.closed, ...t });
        break;
      case 'circle':
        out.push({ kind: 'circle', center: p.center, r: p.radius, ...t });
        break;
      case 'arc':
        out.push({
          kind: 'arc',
          center: p.center,
          r: p.radius,
          start: p.startAngle,
          sweep: p.sweepAngle,
          ...t,
        });
        break;
      case 'point':
        out.push({ kind: 'dot', at: p.at, ...t });
        break;
    }
  }
  for (const j of opts.bodies ? [] : doc.model.joints) {
    if (j.purpose !== 'mechanism' || j.kind !== 'rope') continue;
    // A rope as drawn: its straight runs and its wraps on pulleys.
    const g = doc.model.groundBodyId;
    const ls = j.stops.filter((st) => st.body !== g).map((st) => bodyLayer(doc, st.body));
    if (ls.some((l) => l && !l.visible)) continue;
    const faded = ls.some((l) => l && !l.inMechanism) ? { faded: true } : {};
    const stops = ropeStopsWorld(doc, j);
    const shape = stops && ropeShape(stops);
    if (!shape) continue;
    for (const r of shape.runs) out.push({ kind: 'line', points: [r.from, r.to], closed: false, ...faded });
    for (const a of shape.arcs)
      out.push({ kind: 'arc', center: a.centre, r: a.radius, start: a.start, sweep: a.sweep, ...faded });
  }
  for (const j of opts.bodies ? [] : doc.model.joints) {
    if (j.purpose !== 'mechanism') continue;
    if (j.kind !== 'revolute' && j.kind !== 'pinInSlot' && j.kind !== 'pinOnPath') continue;
    const at = jointWorldPoint(doc, j);
    const g = doc.model.groundBodyId;
    const ls = [j.bodyA, j.bodyB].filter((b) => b !== g).map((b) => bodyLayer(doc, b));
    if (ls.some((l) => l && !l.visible)) continue;
    const faded = ls.some((l) => l && !l.inMechanism);
    if (at)
      out.push({ kind: 'pin', at, ground: j.bodyA === g || j.bodyB === g, ...(faded ? { faded } : {}) });
  }
  if (!opts.bodies)
    for (const a of doc.annotations ?? []) {
      const l = layerOf(doc, a);
      if (l && !l.visible) continue;
      out.push({ kind: 'note', at: noteWorld(doc, a), text: noteLabel(a) });
    }
  return out;
}

export interface StudyShapeOptions {
  /** Paths of pinned points over the study. */
  traces: boolean;
  /** How many steps to show the moving parts at (0 for none), spread evenly over the study. */
  positions: number;
}

/**
 * The drawing with the study's traces and positions: positions first (under), then the drawing at
 * `doc`'s poses, then the traces (over). Unsolved steps are never drawn or bridged.
 */
export function exportShapes(
  doc: ProjectDocument,
  study: StudyResult | null,
  opts: StudyShapeOptions,
): Shape[] {
  const under: Shape[] = [];
  const over: Shape[] = [];
  if (study && !study.message) {
    if (opts.positions > 0) {
      const moving = movingBodies(study.frames);
      // A full turn ends where it began: spread the steps over the turn without drawing it twice.
      const n = study.frames.length;
      const loop = n > 2 && samePoses(study.frames[0], study.frames[n - 1]);
      const k = Math.min(opts.positions, loop ? n - 1 : n);
      const picks = new Set(
        Array.from({ length: k }, (_, i) =>
          Math.round(loop ? (i * (n - 1)) / k : (i * (n - 1)) / Math.max(1, k - 1)),
        ),
      );
      for (const i of picks) {
        const f = study.frames[i];
        if (!f || !moving.size) continue;
        for (const sh of drawingShapes(withPoses(doc, f), { bodies: moving }))
          under.push({ ...sh, ghost: true });
      }
    }
    if (opts.traces)
      for (const series of study.probes.values()) {
        if (!series.some((e) => e.value?.kind === 'position')) continue;
        let run: Point[] = [];
        const flush = () => {
          if (run.length > 1) over.push({ kind: 'trace', points: run });
          run = [];
        };
        for (const e of series) {
          const v = e.value;
          if (v?.kind === 'position') run.push({ x: v.x, y: v.y });
          else flush();
        }
        flush();
      }
  }
  return [...under, ...drawingShapes(doc), ...over];
}

/** Two frames put every part in the same pose (angles compared modulo a turn). */
function samePoses(
  a: ReadonlyMap<string, Pose2> | null | undefined,
  b: ReadonlyMap<string, Pose2> | null | undefined,
): boolean {
  if (!a || !b) return false;
  for (const [id, p] of a) {
    const q = b.get(id);
    if (!q) return false;
    const dt = Math.atan2(Math.sin(p.theta - q.theta), Math.cos(p.theta - q.theta));
    if (Math.abs(p.x - q.x) + Math.abs(p.y - q.y) + Math.abs(dt) > 1e-9) return false;
  }
  return true;
}

/** Parts whose pose changes over the frames. */
function movingBodies(frames: readonly (ReadonlyMap<string, Pose2> | null)[]): Set<string> {
  const first = frames.find((f) => f);
  const out = new Set<string>();
  if (!first) return out;
  for (const f of frames) {
    if (!f) continue;
    for (const [id, p] of f) {
      const q = first.get(id);
      if (q && Math.abs(p.x - q.x) + Math.abs(p.y - q.y) + Math.abs(p.theta - q.theta) > 1e-9) out.add(id);
    }
  }
  return out;
}

/** World bounding box of shapes (pins, dots and traces count by their points). */
export function shapesBox(shapes: readonly Shape[]): Box {
  let b = EMPTY_BOX;
  const add = (x: number, y: number, r = 0) =>
    (b = unionBox(b, { minX: x - r, minY: y - r, maxX: x + r, maxY: y + r }));
  for (const s of shapes) {
    switch (s.kind) {
      case 'ink':
        for (let i = 0; i < s.xy.length; i += 2) add(s.xy[i]!, s.xy[i + 1]!);
        break;
      case 'line':
      case 'trace':
        for (const p of s.points) add(p.x, p.y);
        break;
      case 'circle':
      case 'arc':
        add(s.center.x, s.center.y, s.r);
        break;
      case 'dot':
      case 'pin':
      case 'note':
        add(s.at.x, s.at.y);
        break;
    }
  }
  return b;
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
