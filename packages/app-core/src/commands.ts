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
  constructor(message: string) {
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
      return { doc: d, inverse: { type: 'restore', items } };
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
