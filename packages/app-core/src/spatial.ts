/**
 * Spatial index over sketch entities (uniform grid, as measured in the M0 rendering spike) and
 * hit testing. Kept in sync with an immutable document by object identity, so updates cost
 * O(entities) comparisons plus work proportional to what changed.
 */

import type { Body, Primitive, ProjectDocument, Stroke } from '@mechsketch/schema';
import { primitiveToWorld, strokeToWorld } from './bodies.ts';
import { SAMPLE_STRIDE } from '@mechsketch/sketch';
import type { Point } from './coords.ts';
import { entityBox, primitiveKeyPoints, type Entity } from './document.ts';
import {
  arcTouchesBox,
  boxContains,
  boxesOverlap,
  boxHasPoint,
  dist,
  distToArc,
  distToSegment,
  inflate,
  segmentTouchesBox,
  type Box,
} from './geometry.ts';

/** A box over more cells than this is not looked up cell by cell. */
const MAX_CELLS = 10_000;

export class GridIndex {
  private readonly cells = new Map<string, Set<string>>();
  private readonly boxes = new Map<string, Box>();

  constructor(readonly cell: number) {
    if (!(cell > 0)) throw new Error('cell size must be positive');
  }

  /** The cells a box covers; just '*' for a huge one (a stray far-away point). */
  private *keys(b: Box): Generator<string> {
    const x0 = Math.floor(b.minX / this.cell);
    const x1 = Math.floor(b.maxX / this.cell);
    const y0 = Math.floor(b.minY / this.cell);
    const y1 = Math.floor(b.maxY / this.cell);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_CELLS) {
      yield '*';
      return;
    }
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) yield `${x},${y}`;
  }

  insert(id: string, b: Box): void {
    this.remove(id);
    if (!(b.minX <= b.maxX && b.minY <= b.maxY)) return;
    this.boxes.set(id, b);
    for (const k of this.keys(b)) {
      let s = this.cells.get(k);
      if (!s) this.cells.set(k, (s = new Set()));
      s.add(id);
    }
  }

  remove(id: string): void {
    const b = this.boxes.get(id);
    if (!b) return;
    this.boxes.delete(id);
    for (const k of this.keys(b)) {
      const s = this.cells.get(k);
      s?.delete(id);
      if (s && s.size === 0) this.cells.delete(k);
    }
  }

  box(id: string): Box | undefined {
    return this.boxes.get(id);
  }

  /** Ids whose boxes overlap `b`. */
  query(b: Box): string[] {
    const out = new Set<string>();
    const visit = (k: string) => {
      const s = this.cells.get(k);
      if (s) for (const id of s) if (!out.has(id) && boxesOverlap(this.boxes.get(id)!, b)) out.add(id);
    };
    visit('*');
    for (const k of this.keys(b)) {
      if (k !== '*') visit(k);
      else {
        // Over more cells than are worth visiting (a zoomed-out view), look at every box.
        for (const [id, box] of this.boxes) if (boxesOverlap(box, b)) out.add(id);
      }
    }
    return [...out];
  }

  get size(): number {
    return this.boxes.size;
  }
}

/**
 * Index of a document's sketch entities in world coordinates, synced by identity. Geometry owned
 * by a part is indexed at its part's current pose and re-indexed only when that part's body
 * object changes (it moved) or the entity itself changes.
 */
export class SceneIndex {
  private grid: GridIndex;
  private known = new Map<string, { src: Stroke | Primitive; body: Body | undefined; world: Entity }>();
  private doc: ProjectDocument | null = null;
  private cellFor = 0;

  constructor() {
    this.grid = new GridIndex(1);
  }

  /** Bring the index up to date with `doc`. */
  sync(doc: ProjectDocument): void {
    if (this.doc === doc) return;
    const ls = doc.layers ?? [];
    this.firstLayer = ls[0]?.id;
    this.hiddenLayers = new Set(ls.filter((l) => !l.visible).map((l) => l.id));
    this.lockedLayers = new Set(ls.filter((l) => l.locked).map((l) => l.id));
    // Cell ≈ 64 CSS px at 100% zoom; rebuild when the document's scale changes (calibration).
    const cell = doc.scale.nominalMetresPerCssPx * 64;
    if (cell !== this.cellFor) {
      this.grid = new GridIndex(cell);
      this.known.clear();
      this.cellFor = cell;
    }
    const bodies = new Map(doc.model.bodies.map((b) => [b.id, b]));
    const seen = new Set<string>();
    const upd = (e: Entity) => {
      const v = e.value;
      seen.add(v.id);
      const body = v.ownerBodyId ? bodies.get(v.ownerBodyId) : undefined;
      const k = this.known.get(v.id);
      if (k && k.src === v && k.body === body) return;
      const world = body
        ? e.kind === 'stroke'
          ? ({ kind: 'stroke', value: strokeToWorld(e.value, body.pose) } as Entity)
          : ({ kind: 'primitive', value: primitiveToWorld(e.value, body.pose) } as Entity)
        : e;
      this.known.set(v.id, { src: v, body, world });
      this.grid.insert(v.id, entityBox(world));
    };
    for (const value of doc.sketch.strokes) upd({ kind: 'stroke', value });
    for (const value of doc.sketch.primitives) upd({ kind: 'primitive', value });
    for (const id of [...this.known.keys()]) {
      if (!seen.has(id)) {
        this.known.delete(id);
        this.grid.remove(id);
      }
    }
    this.doc = doc;
  }

  /** Kinds shown or not (M6 Show settings): hidden kinds are neither drawn nor hit. */
  hide = { stroke: false, primitive: false };
  /** Drawing layers (M6): hidden ones are neither drawn nor hit; locked ones are drawn, not hit. */
  private hiddenLayers = new Set<string>();
  private lockedLayers = new Set<string>();
  private firstLayer: string | undefined;

  private layerOf(id: string): string | undefined {
    return this.known.get(id)?.src.layerId ?? this.firstLayer;
  }

  private shown(id: string): boolean {
    const k = this.known.get(id)?.world.kind;
    if (k && this.hide[k]) return false;
    const l = this.layerOf(id);
    return !(l && this.hiddenLayers.has(l));
  }

  /** What taps, boxes and snapping see: shown, on an unlocked layer. */
  query(b: Box): string[] {
    return this.grid.query(b).filter((id) => {
      if (!this.shown(id)) return false;
      const l = this.layerOf(id);
      return !(l && this.lockedLayers.has(l));
    });
  }

  /** What is drawn: shown (locked layers included). */
  visible(b: Box): string[] {
    return this.grid.query(b).filter((id) => this.shown(id));
  }

  /** The drawing layer an entity is on (the first layer when it names none). */
  layer(id: string): string | undefined {
    return this.layerOf(id);
  }

  /** The entity in world coordinates. */
  entity(id: string): Entity | null {
    return this.known.get(id)?.world ?? null;
  }

  /** The part that owns this entity, if any. */
  owner(id: string): string | undefined {
    return this.known.get(id)?.src.ownerBodyId;
  }

  get size(): number {
    return this.grid.size;
  }
}

/** Distance from p to an entity's drawn geometry (strokes include half their ink width). */
export function distanceToEntity(e: Entity, p: Point): number {
  if (e.kind === 'stroke') {
    const s = e.value.samples;
    const n = Math.floor(s.length / SAMPLE_STRIDE);
    if (n === 0) return Infinity;
    let best = Math.hypot(s[0]! - p.x, s[1]! - p.y);
    for (let i = 1; i < n; i++) {
      const k = i * SAMPLE_STRIDE;
      const d = distToSegment(p, { x: s[k - 4]!, y: s[k - 3]! }, { x: s[k]!, y: s[k + 1]! });
      if (d < best) best = d;
    }
    return Math.max(0, best - e.value.style.width / 2);
  }
  const q = e.value;
  switch (q.kind) {
    case 'point':
      return dist(p, q.at);
    case 'segment':
      return distToSegment(p, q.start, q.end);
    case 'circle':
      return Math.abs(dist(p, q.center) - q.radius);
    case 'arc':
      return distToArc(p, q.center, q.radius, q.startAngle, q.sweepAngle);
    case 'polyline': {
      let best = Infinity;
      const pts = q.closed ? [...q.points, q.points[0]!] : q.points;
      for (let i = 1; i < pts.length; i++) best = Math.min(best, distToSegment(p, pts[i - 1]!, pts[i]!));
      return best;
    }
  }
}

/** Nearest entity within `tol` of p, or null. Primitives win ties within 20% (they are thinner). */
export function hitTest(
  index: SceneIndex,
  p: Point,
  tol: number,
  exclude?: ReadonlySet<string>,
): string | null {
  let best: string | null = null;
  let bestD = Infinity;
  for (const id of index.query(inflate({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }, tol))) {
    if (exclude?.has(id)) continue;
    const e = index.entity(id)!;
    const d = distanceToEntity(e, p) * (e.kind === 'primitive' ? 0.8 : 1);
    if (d <= tol && d < bestD) {
      bestD = d;
      best = id;
    }
  }
  return best;
}

/** All entities within `tol` of p (for the eraser). */
export function hitAll(index: SceneIndex, p: Point, tol: number): string[] {
  return index
    .query(inflate({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }, tol))
    .filter((id) => distanceToEntity(index.entity(id)!, p) <= tol);
}

/** Whether an entity's drawn geometry touches box b (crossing selection). */
export function entityTouchesBox(e: Entity, b: Box): boolean {
  if (boxContains(b, entityBox(e))) return true;
  if (e.kind === 'stroke') {
    const s = e.value.samples;
    const n = Math.floor(s.length / SAMPLE_STRIDE);
    if (n === 1) return boxHasPoint(b, { x: s[0]!, y: s[1]! });
    for (let i = 1; i < n; i++) {
      const k = i * SAMPLE_STRIDE;
      if (segmentTouchesBox({ x: s[k - 4]!, y: s[k - 3]! }, { x: s[k]!, y: s[k + 1]! }, b)) return true;
    }
    return false;
  }
  const q = e.value;
  switch (q.kind) {
    case 'point':
      return boxHasPoint(b, q.at);
    case 'segment':
      return segmentTouchesBox(q.start, q.end, b);
    case 'circle':
      return arcTouchesBox(q.center, q.radius, 0, 2 * Math.PI, b);
    case 'arc':
      return arcTouchesBox(q.center, q.radius, q.startAngle, q.sweepAngle, b);
    case 'polyline': {
      const pts = q.closed ? [...q.points, q.points[0]!] : q.points;
      if (pts.length === 1) return boxHasPoint(b, pts[0]!);
      for (let i = 1; i < pts.length; i++) if (segmentTouchesBox(pts[i - 1]!, pts[i]!, b)) return true;
      return false;
    }
  }
}

/** Entities that touch box b anywhere (crossing selection, drawn right to left). */
export function entitiesTouching(index: SceneIndex, b: Box): string[] {
  return index.query(b).filter((id) => entityTouchesBox(index.entity(id)!, b));
}

/** Entities whose bounding box lies entirely inside `b` (window selection, drawn left to right). */
export function entitiesInside(index: SceneIndex, b: Box): string[] {
  return index.query(b).filter((id) => {
    const e = index.entity(id)!;
    return boxContains(b, entityBox(e));
  });
}

export interface SnapTarget {
  point: Point;
  kind: 'endpoint' | 'midpoint' | 'center';
  entityId: string;
  /** Which key point of a primitive (stable reference role), or which end of a stroke. */
  role: 'start' | 'end' | 'center' | 'mid' | 'at';
}

/** Snap targets near p: primitive key points and stroke ends. */
export function snapTargets(
  index: SceneIndex,
  p: Point,
  tol: number,
  opts: { endpoints: boolean; midpoints: boolean },
): SnapTarget[] {
  const out: SnapTarget[] = [];
  for (const id of index.query(inflate({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }, tol))) {
    const e = index.entity(id)!;
    if (e.kind === 'stroke') {
      if (!opts.endpoints) continue;
      const s = e.value.samples;
      if (s.length < SAMPLE_STRIDE) continue;
      out.push({ point: { x: s[0]!, y: s[1]! }, kind: 'endpoint', entityId: id, role: 'start' });
      const k = s.length - SAMPLE_STRIDE;
      out.push({ point: { x: s[k]!, y: s[k + 1]! }, kind: 'endpoint', entityId: id, role: 'end' });
      continue;
    }
    for (const kp of primitiveKeyPoints(e.value)) {
      const kind = kp.role === 'mid' ? 'midpoint' : kp.role === 'center' ? 'center' : 'endpoint';
      if (kind === 'midpoint' ? !opts.midpoints : !opts.endpoints) continue;
      out.push({ point: kp.point, kind, entityId: id, role: kp.role });
    }
  }
  return out.filter((t) => dist(t.point, p) <= tol);
}
