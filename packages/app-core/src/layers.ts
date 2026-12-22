/**
 * Drawing layers (M6, ADR-016): named layers that ink, geometry and notes belong to. A part takes
 * the layer of its geometry. A layer can be hidden, locked, coloured, kept out of the mechanism,
 * and marked as an alternative: of the alternatives, at most one is in the mechanism at a time.
 *
 * A document with no `layers` has one implicit layer holding everything. The first extra layer
 * makes that one explicit ("Layer 1") and puts everything on it, in the same undo step.
 */
import type { Annotation, Layer, Primitive, ProjectDocument, Stroke } from '@mechsketch/schema';
import { deletionClosure, jointBodies } from './bodies.ts';
import type { Command } from './commands.ts';
import { ulid } from './ids.ts';
import { freeName } from './names.ts';

/** Layer colours: distinct on paper and for colour-blind viewers; no red (selection, warnings). */
export const LAYER_COLORS: readonly { color: string | null; name: string }[] = [
  { color: null, name: 'Default' },
  { color: '#2f6db5', name: 'Blue' },
  { color: '#1f8a80', name: 'Teal' },
  { color: '#4f8a2b', name: 'Green' },
  { color: '#b07d12', name: 'Amber' },
  { color: '#7a4fb0', name: 'Purple' },
  { color: '#8a5a3c', name: 'Brown' },
  { color: '#5b6b7a', name: 'Slate' },
];

/** Strength of a layer that is shown but not in the mechanism (a parked alternative). */
export const PARKED_ALPHA = 0.35;

type OnLayer = Pick<Stroke | Primitive | Annotation, 'layerId'>;

export function layersOf(doc: ProjectDocument): readonly Layer[] {
  return doc.layers ?? [];
}

/** The layer an item is on: its own, or the first layer when it names none (or a gone one). */
export function layerOf(doc: ProjectDocument, item: OnLayer): Layer | undefined {
  const ls = layersOf(doc);
  return (item.layerId ? ls.find((l) => l.id === item.layerId) : undefined) ?? ls[0];
}

/** A part's layer: that of its first geometry. */
export function bodyLayer(doc: ProjectDocument, bodyId: string): Layer | undefined {
  const g =
    doc.sketch.strokes.find((s) => s.ownerBodyId === bodyId) ??
    doc.sketch.primitives.find((p) => p.ownerBodyId === bodyId);
  return g ? layerOf(doc, g) : layersOf(doc)[0];
}

/** Parts on layers kept out of the mechanism. */
export function parkedBodies(doc: ProjectDocument): Set<string> {
  const out = new Set<string>();
  if (!doc.layers?.some((l) => !l.inMechanism)) return out;
  for (const b of doc.model.bodies) {
    if (b.id === doc.model.groundBodyId) continue;
    const l = bodyLayer(doc, b.id);
    if (l && !l.inMechanism) out.add(b.id);
  }
  return out;
}

/**
 * The document as the mechanism sees it: joints touching a part on a layer out of the
 * mechanism are left out, and so are their drivers. (The parts stay; unjoined, they don't solve.)
 */
export function mechanismView(doc: ProjectDocument): ProjectDocument {
  const parked = parkedBodies(doc);
  if (!parked.size) return doc;
  const joints = doc.model.joints.filter((j) => !jointBodies(j).some((b) => parked.has(b)));
  const kept = new Set(joints.map((j) => j.id));
  return {
    ...doc,
    model: { ...doc.model, joints, drivers: doc.model.drivers.filter((d) => kept.has(d.jointId)) },
  };
}

/** What Suggest reads: loose ink on the active layer, and parts on shown layers in the mechanism. */
export function suggestView(doc: ProjectDocument, activeLayerId: string | null): ProjectDocument {
  if (!doc.layers?.length) return doc;
  const usable = (l: Layer | undefined) => !!l && l.visible && !l.locked && l.inMechanism;
  const keep = (x: Stroke | Primitive) => {
    const l = layerOf(doc, x);
    return x.ownerBodyId ? !!l && l.visible && l.inMechanism : usable(l) && l!.id === activeLayerId;
  };
  return {
    ...doc,
    sketch: { strokes: doc.sketch.strokes.filter(keep), primitives: doc.sketch.primitives.filter(keep) },
  };
}

function newLayer(doc: ProjectDocument, name?: string): Layer {
  const n = layersOf(doc).length || 1;
  const used = new Set(layersOf(doc).map((l) => l.color));
  const color = LAYER_COLORS.slice(1).find((c) => !used.has(c.color!))?.color;
  return {
    id: ulid(),
    name:
      name ??
      freeName(
        layersOf(doc).map((l) => l.name),
        n + 1,
        (k) => `Layer ${k}`,
      ),
    ...(color ? { color } : {}),
    visible: true,
    locked: false,
    inMechanism: true,
  };
}

/** Add a layer (on top). The first one also makes the implicit layer explicit, holding everything. */
export function addLayerCommand(doc: ProjectDocument, name?: string): { command: Command; id: string } {
  if (doc.layers?.length) {
    const l = newLayer(doc, name);
    return { command: { type: 'add', layers: [l] }, id: l.id };
  }
  const base: Layer = { id: ulid(), name: 'Layer 1', visible: true, locked: false, inMechanism: true };
  const l = newLayer({ ...doc, layers: [base] }, name);
  const on = <T extends OnLayer>(x: T): T => ({ ...x, layerId: base.id });
  return {
    command: {
      type: 'batch',
      commands: [
        { type: 'add', layers: [base, l] },
        {
          type: 'replace',
          items: {
            strokes: doc.sketch.strokes.map(on),
            primitives: doc.sketch.primitives.map(on),
            ...(doc.annotations?.length ? { annotations: doc.annotations.map(on) } : {}),
          },
        },
      ],
    },
    id: l.id,
  };
}

/** Change a layer's name, colour, visibility, lock or mechanism switch. */
export function updateLayerCommand(
  doc: ProjectDocument,
  id: string,
  patch: Partial<Omit<Layer, 'id'>>,
): Command | null {
  const l = layersOf(doc).find((x) => x.id === id);
  if (!l) return null;
  const next: Layer = { ...l, ...patch };
  if (patch.color === undefined && 'color' in patch) delete next.color;
  if (next.name.trim() === '') return null;
  const commands: Command[] = [{ type: 'replace', items: { layers: [next] } }];
  // Only one alternative in the mechanism at a time.
  if (next.alternative && next.inMechanism && (patch.inMechanism || patch.alternative)) {
    const others = layersOf(doc).filter((x) => x.id !== id && x.alternative && x.inMechanism);
    if (others.length)
      commands.push({
        type: 'replace',
        items: { layers: others.map((x) => ({ ...x, inMechanism: false })) },
      });
  }
  return commands.length === 1 ? commands[0]! : { type: 'batch', commands };
}

/** Make this alternative the one in the mechanism (the others are parked). */
export function useAlternativeCommand(doc: ProjectDocument, id: string): Command | null {
  return updateLayerCommand(doc, id, { inMechanism: true, alternative: true });
}

/** New order of the layers, bottom first. */
export function reorderLayersCommand(doc: ProjectDocument, id: string, by: -1 | 1): Command | null {
  const ls = [...layersOf(doc)];
  const i = ls.findIndex((l) => l.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= ls.length) return null;
  [ls[i], ls[j]] = [ls[j]!, ls[i]!];
  return { type: 'replaceParts', parts: { layers: ls } };
}

/**
 * Delete a layer and everything on it (parts on it go with their joints, as with Delete). The
 * last layer cannot be deleted.
 */
export function deleteLayerCommand(doc: ProjectDocument, id: string): Command | null {
  const ls = layersOf(doc);
  if (ls.length < 2 || !ls.some((l) => l.id === id)) return null;
  const on = (x: OnLayer) => layerOf(doc, x)?.id === id;
  const ids = [
    ...doc.sketch.strokes.filter(on).map((s) => s.id),
    ...doc.sketch.primitives.filter(on).map((p) => p.id),
    ...(doc.annotations ?? []).filter(on).map((a) => a.id),
  ];
  const gone = deletionClosure(doc, ids);
  // Items without a layer fall to the first layer: if that one goes, pin them to the new first.
  const next = ls.find((l) => l.id !== id)!;
  const commands: Command[] = [];
  if (ls[0]!.id === id) {
    const unnamed = <T extends OnLayer & { id: string }>(xs: readonly T[]) =>
      xs.filter((x) => !x.layerId && !gone.has(x.id)).map((x) => ({ ...x, layerId: next.id }));
    const s = unnamed(doc.sketch.strokes);
    const p = unnamed(doc.sketch.primitives);
    if (s.length + p.length) commands.push({ type: 'replace', items: { strokes: s, primitives: p } });
  }
  commands.push({ type: 'remove', ids: [...gone, id] });
  return commands.length === 1 ? commands[0]! : { type: 'batch', commands };
}

/** Move items to a layer. A selected part brings its geometry and notes; geometry of a part moves its whole part. */
export function moveToLayerCommand(
  doc: ProjectDocument,
  ids: Iterable<string>,
  layerId: string,
): Command | null {
  if (!layersOf(doc).some((l) => l.id === layerId)) return null;
  const want = new Set(ids);
  const bodies = new Set(doc.model.bodies.filter((b) => want.has(b.id)).map((b) => b.id));
  for (const g of [...doc.sketch.strokes, ...doc.sketch.primitives])
    if (want.has(g.id) && g.ownerBodyId) bodies.add(g.ownerBodyId);
  const pick = <T extends OnLayer & { id: string; ownerBodyId?: string }>(xs: readonly T[]) =>
    xs
      .filter(
        (x) => (want.has(x.id) || (x.ownerBodyId && bodies.has(x.ownerBodyId))) && x.layerId !== layerId,
      )
      .map((x) => ({ ...x, layerId }));
  const strokes = pick(doc.sketch.strokes);
  const primitives = pick(doc.sketch.primitives);
  const annotations = pick(doc.annotations ?? []);
  if (strokes.length + primitives.length + annotations.length === 0) return null;
  return { type: 'replace', items: { strokes, primitives, ...(annotations.length ? { annotations } : {}) } };
}

/**
 * New ink, geometry and notes go on the active layer: every item an `add` brings without a
 * layer gets `layerId` (used by the editor on each command it runs).
 */
export function onLayer(cmd: Command, layerId: string | null): Command {
  if (!layerId) return cmd;
  switch (cmd.type) {
    case 'batch':
      return { ...cmd, commands: cmd.commands.map((c) => onLayer(c, layerId)) };
    case 'add': {
      const tag = <T extends OnLayer>(xs: T[] | undefined) =>
        xs?.map((x) => (x.layerId ? x : { ...x, layerId }));
      return {
        ...cmd,
        ...(cmd.strokes ? { strokes: tag(cmd.strokes) } : {}),
        ...(cmd.primitives ? { primitives: tag(cmd.primitives) } : {}),
        ...(cmd.annotations ? { annotations: tag(cmd.annotations) } : {}),
      };
    }
    default:
      return cmd;
  }
}

// ---------- planes (layers with depth) ----------

/** A layer's thickness when none is set (m). */
export const DEFAULT_THICKNESS = 0.003;

export interface Plane {
  /** Bottom and top of the layer's slab (m, from the bottom of the stack). */
  z0: number;
  z1: number;
}

/**
 * Where each layer sits in depth: layers stack bottom-up in list order, each as thick as its
 * `thickness`. Options to compare are alternatives in the same space, so they share one slot (as
 * thick as the thickest of them), at the place of the first.
 */
export function planes(doc: ProjectDocument): Map<string, Plane> {
  const out = new Map<string, Plane>();
  let z = 0;
  let slot: Plane | null = null;
  const alts = layersOf(doc).filter((l) => l.alternative);
  const slotHeight = Math.max(0, ...alts.map((l) => l.thickness ?? DEFAULT_THICKNESS));
  for (const l of layersOf(doc)) {
    if (l.alternative) {
      if (!slot) {
        slot = { z0: z, z1: z + slotHeight };
        z = slot.z1;
      }
      out.set(l.id, { z0: slot.z0, z1: slot.z0 + (l.thickness ?? DEFAULT_THICKNESS) });
      continue;
    }
    const t = l.thickness ?? DEFAULT_THICKNESS;
    out.set(l.id, { z0: z, z1: z + t });
    z += t;
  }
  return out;
}

/** A part's plane (the ground has none: it spans the stack). */
export function bodyPlane(doc: ProjectDocument, bodyId: string): Plane | null {
  if (!doc.layers?.length || bodyId === doc.model.groundBodyId) return null;
  const l = bodyLayer(doc, bodyId);
  return l ? (planes(doc).get(l.id) ?? null) : null;
}

/** Can two parts touch: are their planes overlapping in depth (or is either the ground)? */
export function samePlane(doc: ProjectDocument, a: string, b: string): boolean {
  const pa = bodyPlane(doc, a);
  const pb = bodyPlane(doc, b);
  if (!pa || !pb) return true;
  return pa.z0 < pb.z1 - 1e-12 && pb.z0 < pa.z1 - 1e-12;
}

/** Gears, belts and racks joining parts on planes that don't overlap (they can't mesh). */
export function planeConflicts(doc: ProjectDocument): { jointId: string; text: string }[] {
  if (!doc.layers?.length) return [];
  const name = (id: string) => doc.model.bodies.find((b) => b.id === id)?.name ?? 'a part';
  return doc.model.joints
    .filter(
      (j) =>
        (j.kind === 'gear' || j.kind === 'belt' || j.kind === 'rackPinion') &&
        !samePlane(doc, j.bodyA, j.bodyB),
    )
    .map((j) => ({
      jointId: j.id,
      text: `${j.kind === 'gear' ? 'Gears' : j.kind === 'belt' ? 'Belt' : 'Rack'} ${name(j.bodyA)}–${name(j.bodyB)}: on planes that don't meet`,
    }));
}
