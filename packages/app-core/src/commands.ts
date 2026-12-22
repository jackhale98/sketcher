/**
 * Domain commands (ADR-008). A command is plain data; `applyCommand` returns the new document
 * and the exact inverse command. Documents are treated immutably (structural sharing), so undo
 * restores the previous values exactly, not approximately.
 *
 * `add`, `remove`/`restore` and `replace` work over every id-bearing collection of the document.
 */

import type {
  Annotation,
  Body,
  Layer,
  Driver,
  Joint,
  Measurement,
  Primitive,
  ProjectDocument,
  Stroke,
  Study,
  Underlay,
} from '@mechsketch/schema';
import { calibrationParts } from './calibration.ts';
import type { Point } from './coords.ts';

export interface Collections {
  strokes: Stroke;
  primitives: Primitive;
  bodies: Body;
  joints: Joint;
  drivers: Driver;
  measurements: Measurement;
  studies: Study;
  underlays: Underlay;
  annotations: Annotation;
  layers: Layer;
}
export type CollectionName = keyof Collections;
export const COLLECTIONS: readonly CollectionName[] = [
  'strokes',
  'primitives',
  'bodies',
  'joints',
  'drivers',
  'measurements',
  'studies',
  'underlays',
  'annotations',
  'layers',
];

export type Items = { [K in CollectionName]?: Collections[K][] };
export type IndexedItems = { [K in CollectionName]?: { index: number; value: Collections[K] }[] };

/** Parts of the document a command may replace wholesale. */
export type DocumentParts = Partial<
  Pick<
    ProjectDocument,
    | 'title'
    | 'units'
    | 'scale'
    | 'sketch'
    | 'model'
    | 'measurements'
    | 'studies'
    | 'underlays'
    | 'annotations'
    | 'layers'
  >
>;

/**
 * Tells the UI how the content moved so its view can follow and nothing jumps on screen: scale
 * about `origin` by `factor`, then translate by `offset` (world, m). See `applyViewHint`.
 */
export interface ViewHint {
  origin: Point;
  factor: number;
  offset?: Point;
}

/** The hint that undoes `h`. */
export function inverseViewHint(h: ViewHint): ViewHint {
  const out: ViewHint = { origin: h.origin, factor: 1 / h.factor };
  if (h.offset) out.offset = { x: -h.offset.x / h.factor, y: -h.offset.y / h.factor };
  return out;
}

export type Command =
  | ({ type: 'add' } & Items)
  | { type: 'remove'; ids: string[] }
  | { type: 'restore'; items: IndexedItems }
  | { type: 'replace'; items: Items }
  | { type: 'replacePrimitive'; value: Primitive }
  | { type: 'replaceParts'; parts: DocumentParts; viewHint?: ViewHint }
  /** Calibrate the drawing: computed against the document at apply time (see calibration.ts). */
  | { type: 'calibrate'; referenceId: string; realLength: number; appliedAt: string }
  | { type: 'batch'; commands: Command[] };

export interface Applied {
  doc: ProjectDocument;
  inverse: Command;
  viewHint?: ViewHint;
}

export class CommandError extends Error {
  constructor(
    message: string,
    /** The technical reason, for logs. */
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'CommandError';
  }
}

export function getList<K extends CollectionName>(doc: ProjectDocument, k: K): readonly Collections[K][] {
  switch (k) {
    case 'strokes':
      return doc.sketch.strokes as Collections[K][];
    case 'primitives':
      return doc.sketch.primitives as Collections[K][];
    case 'bodies':
      return doc.model.bodies as unknown as Collections[K][];
    case 'joints':
      return doc.model.joints as Collections[K][];
    case 'drivers':
      return doc.model.drivers as Collections[K][];
    case 'annotations':
      return (doc.annotations ?? []) as Collections[K][];
    case 'layers':
      return (doc.layers ?? []) as Collections[K][];
    default:
      return doc[k as 'measurements' | 'studies' | 'underlays'] as Collections[K][];
  }
}

function setList<K extends CollectionName>(
  doc: ProjectDocument,
  k: K,
  list: Collections[K][],
): ProjectDocument {
  switch (k) {
    case 'strokes':
      return { ...doc, sketch: { ...doc.sketch, strokes: list as Stroke[] } };
    case 'primitives':
      return { ...doc, sketch: { ...doc.sketch, primitives: list as Primitive[] } };
    case 'bodies':
      return { ...doc, model: { ...doc.model, bodies: list as unknown as [Body, ...Body[]] } };
    case 'joints':
      return { ...doc, model: { ...doc.model, joints: list as Joint[] } };
    case 'drivers':
      return { ...doc, model: { ...doc.model, drivers: list as Driver[] } };
    case 'annotations': {
      // No notes: no field, so a document without notes stays as it was.
      if (list.length) return { ...doc, annotations: list as Annotation[] };
      const { annotations: _a, ...rest } = doc;
      return rest as ProjectDocument;
    }
    case 'layers': {
      if (list.length) return { ...doc, layers: list as Layer[] };
      const { layers: _l, ...rest } = doc;
      return rest as ProjectDocument;
    }
    default:
      return { ...doc, [k]: list };
  }
}

/** Every id in the document (entities, bodies and their reference points, model, studies…). */
export function allIds(doc: ProjectDocument): Set<string> {
  const ids = new Set<string>();
  for (const k of COLLECTIONS) for (const e of getList(doc, k)) ids.add(e.id);
  for (const b of doc.model.bodies) for (const p of b.referencePoints) ids.add(p.id);
  return ids;
}

/** Insert values at their recorded indices (ascending), in order. */
function reinsert<T>(list: readonly T[], items: { index: number; value: T }[]): T[] {
  const out = [...list];
  for (const { index, value } of [...items].sort((a, b) => a.index - b.index)) {
    out.splice(Math.min(index, out.length), 0, value);
  }
  return out;
}

/**
 * What stays when `ids` go, but lists them: studies probing a measurement, shapes fitted to a
 * stroke, items on a layer. Left alone these would dangle, and the sketch would not open again.
 * (What cannot stay without them, such as the joints of a part, is `deletionClosure`'s to add.)
 */
function withoutReferencesTo(
  doc: ProjectDocument,
  ids: ReadonlySet<string>,
): { items: Items; emptied: string[] } {
  const items: Items = {};
  const emptied: string[] = [];
  const studies: Study[] = [];
  for (const s of doc.studies) {
    if (ids.has(s.id)) continue;
    const measurementIds = s.measurementIds.filter((id) => !ids.has(id));
    const driverIds = s.driverIds.filter((id) => !ids.has(id));
    if (!driverIds.length) emptied.push(s.id);
    else if (measurementIds.length < s.measurementIds.length || driverIds.length < s.driverIds.length)
      studies.push({ ...s, measurementIds, driverIds: driverIds as Study['driverIds'] });
  }
  if (studies.length) items.studies = studies;

  const layerGoes = !!doc.layers?.some((l) => ids.has(l.id));
  const offLayer = <T extends { layerId?: string }>(x: T): T => {
    if (!layerGoes || x.layerId === undefined || !ids.has(x.layerId)) return x;
    const { layerId: _l, ...rest } = x;
    return rest as T;
  };
  const primitives: Primitive[] = [];
  for (const p of doc.sketch.primitives) {
    if (ids.has(p.id)) continue;
    let q = offLayer(p);
    if (q.sourceStrokeIds?.some((id) => ids.has(id))) {
      const { sourceStrokeIds, ...rest } = q;
      const left = sourceStrokeIds!.filter((id) => !ids.has(id));
      q = (left.length ? { ...rest, sourceStrokeIds: left } : rest) as Primitive;
    }
    if (q !== p) primitives.push(q);
  }
  if (primitives.length) items.primitives = primitives;
  if (layerGoes) {
    const moved = <T extends { id: string; layerId?: string }>(xs: readonly T[]) =>
      xs.filter((x) => !ids.has(x.id) && offLayer(x) !== x).map(offLayer);
    const strokes = moved(doc.sketch.strokes);
    const annotations = moved(doc.annotations ?? []);
    if (strokes.length) items.strokes = strokes;
    if (annotations.length) items.annotations = annotations;
  }

  // A rope keeps its pulley's centre and radius without the circle they were read from.
  const joints: Joint[] = [];
  for (const j of doc.model.joints) {
    if (j.kind !== 'rope' || ids.has(j.id)) continue;
    if (!j.stops.some((s) => s.primitiveId !== undefined && ids.has(s.primitiveId))) continue;
    const stops = j.stops.map((s) => {
      if (s.primitiveId === undefined || !ids.has(s.primitiveId)) return s;
      const { primitiveId: _p, ...rest } = s;
      return rest;
    }) as typeof j.stops;
    joints.push({ ...j, stops });
  }
  if (joints.length) items.joints = joints;
  return { items, emptied };
}

function applyInner(doc: ProjectDocument, cmd: Command): Applied {
  switch (cmd.type) {
    case 'add': {
      const existing = allIds(doc);
      let d = doc;
      const added: string[] = [];
      for (const k of COLLECTIONS) {
        const items = cmd[k] as { id: string }[] | undefined;
        if (!items?.length) continue;
        for (const e of items) {
          if (existing.has(e.id)) throw new CommandError(`add: id ${e.id} already exists`);
          existing.add(e.id);
          added.push(e.id);
        }
        d = setList(d, k, [...getList(d, k), ...(items as never[])]);
      }
      return { doc: d, inverse: { type: 'remove', ids: added } };
    }
    case 'remove': {
      const ids = new Set(cmd.ids);
      if (ids.has(doc.model.groundBodyId))
        throw new CommandError('remove: the ground body cannot be removed');
      const cut = withoutReferencesTo(doc, ids);
      // A study whose drives all go has nothing left to play.
      for (const id of cut.emptied) ids.add(id);
      let d = doc;
      const items: IndexedItems = {};
      for (const k of COLLECTIONS) {
        const list = getList(d, k);
        const removed: { index: number; value: never }[] = [];
        const kept = list.filter((e, index) => {
          if (!ids.has(e.id)) return true;
          removed.push({ index, value: e as never });
          return false;
        });
        if (removed.length) {
          (items as Record<string, unknown>)[k] = removed;
          d = setList(d, k, kept as never[]);
        }
      }
      const restore: Command = { type: 'restore', items };
      if (!Object.keys(cut.items).length) return { doc: d, inverse: restore };
      const r = applyInner(d, { type: 'replace', items: cut.items });
      return { doc: r.doc, inverse: { type: 'batch', commands: [r.inverse, restore] } };
    }
    case 'restore': {
      let d = doc;
      const ids: string[] = [];
      for (const k of COLLECTIONS) {
        const items = cmd.items[k] as { index: number; value: { id: string } }[] | undefined;
        if (!items?.length) continue;
        d = setList(d, k, reinsert(getList(d, k) as readonly { id: string }[], items) as never[]);
        ids.push(...items.map((x) => x.value.id));
      }
      return { doc: d, inverse: { type: 'remove', ids } };
    }
    case 'replace': {
      let d = doc;
      const old: Items = {};
      for (const k of COLLECTIONS) {
        const items = cmd.items[k] as { id: string }[] | undefined;
        if (!items?.length) continue;
        const byId = new Map(items.map((x) => [x.id, x]));
        const prev: { id: string }[] = [];
        const list = (getList(d, k) as readonly { id: string }[]).map((e) => {
          const n = byId.get(e.id);
          if (!n) return e;
          prev.push(e);
          byId.delete(e.id);
          return n;
        });
        if (byId.size) throw new CommandError(`replace: no ${k} with id ${[...byId.keys()][0]}`);
        (old as Record<string, unknown>)[k] = prev;
        d = setList(d, k, list as never[]);
      }
      return { doc: d, inverse: { type: 'replace', items: old } };
    }
    case 'replacePrimitive': {
      const cur = doc.sketch.primitives.find((p) => p.id === cmd.value.id);
      if (!cur) throw new CommandError(`replacePrimitive: no primitive ${cmd.value.id}`);
      if (cur.kind !== cmd.value.kind) throw new CommandError('replacePrimitive: kind changed');
      const r = applyInner(doc, { type: 'replace', items: { primitives: [cmd.value] } });
      return { doc: r.doc, inverse: { type: 'replacePrimitive', value: cur } };
    }
    case 'replaceParts': {
      const old: DocumentParts = {};
      for (const k of Object.keys(cmd.parts) as (keyof DocumentParts)[])
        (old as Record<string, unknown>)[k] = doc[k];
      const inverse: Command = { type: 'replaceParts', parts: old };
      if (cmd.viewHint) inverse.viewHint = inverseViewHint(cmd.viewHint);
      const out: Applied = { doc: { ...doc, ...cmd.parts }, inverse };
      if (cmd.viewHint) out.viewHint = cmd.viewHint;
      return out;
    }
    case 'calibrate': {
      const { parts, viewHint } = calibrationParts(doc, cmd.referenceId, cmd.realLength, cmd.appliedAt);
      return applyInner(doc, { type: 'replaceParts', parts, viewHint });
    }
    case 'batch': {
      let d = doc;
      const inverses: Command[] = [];
      let viewHint: ViewHint | undefined;
      for (const c of cmd.commands) {
        const r = applyInner(d, c);
        d = r.doc;
        inverses.unshift(r.inverse);
        if (r.viewHint) {
          if (viewHint && (viewHint.offset || r.viewHint.offset))
            throw new CommandError('A batch may contain at most one view translation.');
          viewHint = viewHint
            ? { origin: r.viewHint.origin, factor: viewHint.factor * r.viewHint.factor }
            : r.viewHint;
        }
      }
      const out: Applied = { doc: d, inverse: { type: 'batch', commands: inverses } };
      if (viewHint) out.viewHint = viewHint;
      return out;
    }
  }
}

/** Apply a command; stamps modifiedAt. Throws CommandError for commands that cannot apply. */
export function applyCommand(doc: ProjectDocument, cmd: Command, now: Date = new Date()): Applied {
  const r = applyInner(doc, cmd);
  r.doc = { ...r.doc, modifiedAt: now.toISOString() };
  return r;
}
