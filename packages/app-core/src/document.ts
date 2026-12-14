/** Creating documents and reading entities. All stored values SI (ADR-001). */

import type { Primitive, ProjectDocument, ScaleState, Stroke, UnitSettings } from '@mechsketch/schema';
import { SCHEMA_VERSION } from '@mechsketch/schema/constants';
import { strokePoints } from '@mechsketch/sketch';
import type { Point } from './coords.ts';
import { arcBox, boxOfPoints, inflate, type Box } from './geometry.ts';
import { ulid } from './ids.ts';
import { DEFAULT_UNITS } from './units.ts';

/** 1 CSS px at 100% zoom = 0.25 mm while uncalibrated (plan §6.1). */
export const NOMINAL_METRES_PER_CSS_PX = 0.00025;
/** Nominal size of a CSS pixel (1/96 inch), used for declared scales like 1:1. */
export const CSS_PX_METRES = 0.0254 / 96;

/** Declared drawing scales offered when creating a document. ratio = real size / screen size. */
export const DECLARED_SCALES: readonly { label: string; ratio: number }[] = [
  { label: '2:1', ratio: 0.5 },
  { label: '1:1', ratio: 1 },
  { label: '1:2', ratio: 2 },
  { label: '1:5', ratio: 5 },
  { label: '1:10', ratio: 10 },
  { label: '1:20', ratio: 20 },
  { label: '1:50', ratio: 50 },
];

export interface NewDocumentOptions {
  title?: string;
  now?: Date;
  units?: UnitSettings;
  /** Declared scale ratio (real/screen). Omit for an uncalibrated document. */
  declaredRatio?: number;
}

export function createDocument(opts: NewDocumentOptions = {}): ProjectDocument {
  const now = (opts.now ?? new Date()).toISOString();
  const groundId = ulid();
  const scale: ScaleState =
    opts.declaredRatio !== undefined
      ? { status: 'declared', nominalMetresPerCssPx: CSS_PX_METRES * opts.declaredRatio }
      : { status: 'uncalibrated', nominalMetresPerCssPx: NOMINAL_METRES_PER_CSS_PX };
  return {
    schemaVersion: SCHEMA_VERSION,
    id: ulid(),
    title: opts.title ?? 'Untitled sketch',
    createdAt: now,
    modifiedAt: now,
    units: opts.units ?? DEFAULT_UNITS,
    scale,
    sketch: { strokes: [], primitives: [] },
    model: {
      groundBodyId: groundId,
      bodies: [{ id: groundId, name: 'Ground', pose: { x: 0, y: 0, theta: 0 }, referencePoints: [] }],
      joints: [],
      drivers: [],
    },
    measurements: [],
    studies: [],
    underlays: [],
    view: { center: { x: 0, y: 0 }, zoom: 1 },
  };
}

/** Values are approximate (shown with '~') until the scale is calibrated or declared. */
export function isApproximate(doc: Pick<ProjectDocument, 'scale'>): boolean {
  return doc.scale.status === 'uncalibrated';
}

export type EntityKind = 'stroke' | 'primitive';
export type Entity = { kind: 'stroke'; value: Stroke } | { kind: 'primitive'; value: Primitive };

export function findEntity(doc: ProjectDocument, id: string): Entity | null {
  const s = doc.sketch.strokes.find((x) => x.id === id);
  if (s) return { kind: 'stroke', value: s };
  const p = doc.sketch.primitives.find((x) => x.id === id);
  return p ? { kind: 'primitive', value: p } : null;
}

export function* entities(doc: ProjectDocument): Generator<Entity> {
  for (const value of doc.sketch.strokes) yield { kind: 'stroke', value };
  for (const value of doc.sketch.primitives) yield { kind: 'primitive', value };
}

/** Key points of a primitive (endpoints, centres, midpoints), for snapping and selection handles. */
export function primitiveKeyPoints(
  p: Primitive,
): { point: Point; role: 'start' | 'end' | 'center' | 'mid' | 'at' }[] {
  switch (p.kind) {
    case 'point':
      return [{ point: p.at, role: 'at' }];
    case 'segment':
      return [
        { point: p.start, role: 'start' },
        { point: p.end, role: 'end' },
        { point: { x: (p.start.x + p.end.x) / 2, y: (p.start.y + p.end.y) / 2 }, role: 'mid' },
      ];
    case 'circle':
      return [{ point: p.center, role: 'center' }];
    case 'arc': {
      const at = (t: number) => ({
        x: p.center.x + p.radius * Math.cos(t),
        y: p.center.y + p.radius * Math.sin(t),
      });
      return [
        { point: at(p.startAngle), role: 'start' },
        { point: at(p.startAngle + p.sweepAngle), role: 'end' },
        { point: at(p.startAngle + p.sweepAngle / 2), role: 'mid' },
        { point: p.center, role: 'center' },
      ];
    }
    case 'polyline':
      return [
        { point: p.points[0]!, role: 'start' },
        { point: p.points[p.points.length - 1]!, role: 'end' },
      ];
  }
}

export function primitiveBox(p: Primitive): Box {
  switch (p.kind) {
    case 'point':
      return boxOfPoints([p.at]);
    case 'segment':
      return boxOfPoints([p.start, p.end]);
    case 'circle':
      return inflate(boxOfPoints([p.center]), p.radius);
    case 'arc':
      return arcBox(p.center, p.radius, p.startAngle, p.sweepAngle);
    case 'polyline':
      return boxOfPoints(p.points);
  }
}

export function strokeBox(s: Stroke): Box {
  return inflate(boxOfPoints(strokePoints(s)), s.style.width / 2);
}

export function entityBox(e: Entity): Box {
  return e.kind === 'stroke' ? strokeBox(e.value) : primitiveBox(e.value);
}
