/**
 * Parts (rigid bodies, plan §6.5). Geometry owned by a body is stored in the body's local frame
 * (§8.4 ownership rule), so moving a part is a single pose change. These helpers convert between
 * frames and build the commands that group, dissolve, move and delete parts.
 */

import type { Body, Joint, Pose2, Primitive, ProjectDocument, Stroke } from '@mechsketch/schema';
import { SAMPLE_STRIDE } from '@mechsketch/sketch';
import type { Command } from './commands.ts';
import { bodyPointToWorld, type Point } from './coords.ts';
import { entityBox, type Entity } from './document.ts';
import { EMPTY_BOX, unionBox, type Box } from './geometry.ts';
import { ulid } from './ids.ts';
import { clampName, freeName, NAME_MAX } from './names.ts';

/** Every part a joint touches: its two bodies, or each stop of a rope. */
export function jointBodies(j: Joint): string[] {
  return j.kind === 'rope' ? [...new Set(j.stops.map((s) => s.body))] : [j.bodyA, j.bodyB];
}

export function bodyById(doc: ProjectDocument, id: string): Body | undefined {
  return doc.model.bodies.find((b) => b.id === id);
}

/** Bodies the user made (everything except ground). */
export function parts(doc: ProjectDocument): Body[] {
  return doc.model.bodies.filter((b) => b.id !== doc.model.groundBodyId);
}

export function worldToLocal(pose: Pose2, p: Point): Point {
  const c = Math.cos(pose.theta);
  const s = Math.sin(pose.theta);
  const dx = p.x - pose.x;
  const dy = p.y - pose.y;
  return { x: c * dx + s * dy, y: -s * dx + c * dy };
}

type PointMap = (p: Point) => Point;

function mapStroke(s: Stroke, f: PointMap): Stroke {
  const samples = s.samples.slice();
  for (let i = 0; i + 1 < samples.length; i += SAMPLE_STRIDE) {
    const q = f({ x: samples[i]!, y: samples[i + 1]! });
    samples[i] = q.x;
    samples[i + 1] = q.y;
  }
  return { ...s, samples };
}

/** Map a primitive's points; `dTheta` is the rotation the map applies (for arc angles). */
function mapPrimitive(p: Primitive, f: PointMap, dTheta: number): Primitive {
  switch (p.kind) {
    case 'point':
      return { ...p, at: f(p.at) };
    case 'segment':
      return { ...p, start: f(p.start), end: f(p.end) };
    case 'circle':
      return { ...p, center: f(p.center) };
    case 'arc':
      return { ...p, center: f(p.center), startAngle: p.startAngle + dTheta };
    case 'polyline':
      return { ...p, points: p.points.map(f) as typeof p.points };
  }
}

export function strokeToWorld(s: Stroke, pose: Pose2): Stroke {
  return mapStroke(s, (q) => bodyPointToWorld(pose, q.x, q.y));
}
export function primitiveToWorld(p: Primitive, pose: Pose2): Primitive {
  return mapPrimitive(p, (q) => bodyPointToWorld(pose, q.x, q.y), pose.theta);
}
export function strokeToLocal(s: Stroke, pose: Pose2): Stroke {
  return mapStroke(s, (q) => worldToLocal(pose, q));
}
export function primitiveToLocal(p: Primitive, pose: Pose2): Primitive {
  return mapPrimitive(p, (q) => worldToLocal(pose, q), -pose.theta);
}

/** An entity in world coordinates (owned geometry transformed by its body's pose). */
export function worldEntity(doc: ProjectDocument, e: Entity): Entity {
  const owner = e.value.ownerBodyId;
  if (!owner) return e;
  const b = bodyById(doc, owner);
  if (!b) return e;
  return e.kind === 'stroke'
    ? { kind: 'stroke', value: strokeToWorld(e.value, b.pose) }
    : { kind: 'primitive', value: primitiveToWorld(e.value, b.pose) };
}

/** World bounding box of a part's geometry. */
export function partBox(doc: ProjectDocument, bodyId: string): Box {
  let box = EMPTY_BOX;
  for (const s of doc.sketch.strokes)
    if (s.ownerBodyId === bodyId)
      box = unionBox(box, entityBox(worldEntity(doc, { kind: 'stroke', value: s })));
  for (const p of doc.sketch.primitives)
    if (p.ownerBodyId === bodyId)
      box = unionBox(box, entityBox(worldEntity(doc, { kind: 'primitive', value: p })));
  return box;
}

/** Default rotation centre of a part: the centre of its world bounding box (or its origin). */
export function partPivot(doc: ProjectDocument, bodyId: string): Point {
  const b = partBox(doc, bodyId);
  if (b.minX <= b.maxX) return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
  const body = bodyById(doc, bodyId);
  return body ? { x: body.pose.x, y: body.pose.y } : { x: 0, y: 0 };
}

/** Rotate a pose by dθ about a world point. */
export function rotatePoseAbout(pose: Pose2, centre: Point, dTheta: number): Pose2 {
  const c = Math.cos(dTheta);
  const s = Math.sin(dTheta);
  const dx = pose.x - centre.x;
  const dy = pose.y - centre.y;
  return { x: centre.x + c * dx - s * dy, y: centre.y + s * dx + c * dy, theta: pose.theta + dTheta };
}

export function translatePose(pose: Pose2, dx: number, dy: number): Pose2 {
  return { ...pose, x: pose.x + dx, y: pose.y + dy };
}

/**
 * Group loose strokes and primitives into a new part. Geometry already owned by a part is left
 * where it is. Returns null when nothing loose was selected.
 */
export function makePartCommand(
  doc: ProjectDocument,
  ids: Iterable<string>,
  name?: string,
): { command: Command; bodyId: string } | null {
  const want = new Set(ids);
  const strokes = doc.sketch.strokes.filter((s) => want.has(s.id) && !s.ownerBodyId);
  const prims = doc.sketch.primitives.filter((p) => want.has(p.id) && !p.ownerBodyId);
  if (strokes.length + prims.length === 0) return null;
  let box = EMPTY_BOX;
  for (const value of strokes) box = unionBox(box, entityBox({ kind: 'stroke', value }));
  for (const value of prims) box = unionBox(box, entityBox({ kind: 'primitive', value }));
  const pose: Pose2 = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2, theta: 0 };
  const bodyId = ulid();
  const auto = () =>
    freeName(
      doc.model.bodies.map((b) => b.name),
      parts(doc).length + 1,
      (n) => `Part ${n}`,
    );
  const body: Body = { id: bodyId, name: name ?? auto(), pose, referencePoints: [] };
  // A part is on one layer (ADR-016): that of its first geometry, as bodyLayer reads it.
  const onLayer = withLayerOf((strokes[0] ?? prims[0])!);
  // Paths drawn on ground stop being ground geometry: joints following them go (ADR-013).
  const moved = new Set([...strokes.map((x) => x.id), ...prims.map((x) => x.id)]);
  const orphaned = jointsUsingGeometry(doc, moved);
  const drop = orphaned.length ? [...deletionClosure(doc, orphaned)] : [];
  return {
    bodyId,
    command: {
      type: 'batch',
      commands: [
        ...(drop.length ? [{ type: 'remove' as const, ids: drop }] : []),
        { type: 'add', bodies: [body] },
        {
          type: 'replace',
          items: {
            strokes: strokes.map((s) => onLayer({ ...strokeToLocal(s, pose), ownerBodyId: bodyId })),
            primitives: prims.map((p) => onLayer({ ...primitiveToLocal(p, pose), ownerBodyId: bodyId })),
          },
        },
      ],
    },
  };
}

/** Put geometry on the layer `like` is on (none named: the first layer). */
function withLayerOf(like: Stroke | Primitive): <T extends { layerId?: string }>(x: T) => T {
  return (x) => {
    if (x.layerId === like.layerId) return x;
    const { layerId: _l, ...rest } = x;
    return (like.layerId === undefined ? rest : { ...rest, layerId: like.layerId }) as typeof x;
  };
}

/**
 * Move loose strokes and primitives into an existing part, keeping where they are on the sheet.
 * Geometry already in a part is left alone. Returns null when nothing loose was given.
 */
export function addToPartCommand(
  doc: ProjectDocument,
  bodyId: string,
  ids: Iterable<string>,
): Command | null {
  const body = doc.model.bodies.find((b) => b.id === bodyId);
  if (!body || bodyId === doc.model.groundBodyId) return null;
  const want = new Set(ids);
  const strokes = doc.sketch.strokes.filter((s) => want.has(s.id) && !s.ownerBodyId);
  const prims = doc.sketch.primitives.filter((p) => want.has(p.id) && !p.ownerBodyId);
  if (strokes.length + prims.length === 0) return null;
  // Paths drawn on ground stop being ground geometry: joints following them go (ADR-013).
  const moved = new Set([...strokes.map((x) => x.id), ...prims.map((x) => x.id)]);
  const orphaned = jointsUsingGeometry(doc, moved);
  const drop = orphaned.length ? [...deletionClosure(doc, orphaned)] : [];
  // What is added comes to the part's layer, not the part to its (ADR-016).
  const own =
    doc.sketch.strokes.find((s) => s.ownerBodyId === bodyId) ??
    doc.sketch.primitives.find((p) => p.ownerBodyId === bodyId);
  const onLayer = withLayerOf((own ?? strokes[0] ?? prims[0])!);
  return {
    type: 'batch',
    commands: [
      ...(drop.length ? [{ type: 'remove' as const, ids: drop }] : []),
      {
        type: 'replace',
        items: {
          strokes: strokes.map((s) => onLayer({ ...strokeToLocal(s, body.pose), ownerBodyId: bodyId })),
          primitives: prims.map((p) => onLayer({ ...primitiveToLocal(p, body.pose), ownerBodyId: bodyId })),
        },
      },
    ],
  };
}

/** Parts (not the ground) with no drawing left once `removed` is gone. */
export function partsLeftEmpty(doc: ProjectDocument, removed: ReadonlySet<string> = new Set()): string[] {
  const kept = new Set<string>();
  for (const s of doc.sketch.strokes) if (s.ownerBodyId && !removed.has(s.id)) kept.add(s.ownerBodyId);
  for (const p of doc.sketch.primitives) if (p.ownerBodyId && !removed.has(p.id)) kept.add(p.ownerBodyId);
  return doc.model.bodies
    .filter((b) => b.id !== doc.model.groundBodyId && !kept.has(b.id) && !removed.has(b.id))
    .map((b) => b.id);
}

/**
 * Every id that must go when `ids` are deleted (plan §8.5): a part takes its geometry, the joints
 * that reference it, their drivers and the studies that drive them. Measurements are never
 * removed by this: their references dangle and they show as broken.
 */
export function deletionClosure(doc: ProjectDocument, ids: Iterable<string>): Set<string> {
  const out = new Set(ids);
  out.delete(doc.model.groundBodyId);
  // A part whose last drawing goes, goes too: an empty part would keep its joints, unseen.
  const losing = new Set<string>();
  for (const g of [...doc.sketch.strokes, ...doc.sketch.primitives])
    if (g.ownerBodyId && out.has(g.id)) losing.add(g.ownerBodyId);
  for (const id of partsLeftEmpty(doc, out)) if (losing.has(id)) out.add(id);
  const bodies = new Set(doc.model.bodies.filter((b) => out.has(b.id)).map((b) => b.id));
  for (const s of doc.sketch.strokes) if (s.ownerBodyId && bodies.has(s.ownerBodyId)) out.add(s.id);
  for (const p of doc.sketch.primitives) if (p.ownerBodyId && bodies.has(p.ownerBodyId)) out.add(p.id);
  for (const j of doc.model.joints) if (jointBodies(j).some((b) => bodies.has(b))) out.add(j.id);
  // A note on a part goes with the part.
  for (const a of doc.annotations ?? []) if (a.ownerBodyId && bodies.has(a.ownerBodyId)) out.add(a.id);
  // A path joint goes with any geometry its path uses (ADR-013).
  for (const id of jointsUsingGeometry(doc, out)) out.add(id);
  for (const d of doc.model.drivers) if (out.has(d.jointId)) out.add(d.id);
  for (const st of doc.studies) if (st.driverIds.some((id) => out.has(id))) out.add(st.id);
  // A study's own joints/drivers go with it.
  for (const st of doc.studies) {
    if (!out.has(st.id)) continue;
    for (const id of st.driverIds) {
      out.add(id);
      const d = doc.model.drivers.find((x) => x.id === id);
      if (d && doc.model.joints.find((j) => j.id === d.jointId)?.purpose === 'sweep') out.add(d.jointId);
    }
  }
  return out;
}

/** Path joints whose path uses, and ropes whose pulleys are, any of the given geometry ids. */
export function jointsUsingGeometry(doc: ProjectDocument, ids: ReadonlySet<string>): string[] {
  return doc.model.joints
    .filter(
      (j) =>
        (j.kind === 'pinOnPath' &&
          ('strokeId' in j.path
            ? ids.has(j.path.strokeId)
            : j.path.primitiveIds.some((id) => ids.has(id)))) ||
        // A rope goes with any pulley circle it wraps.
        (j.kind === 'rope' && j.stops.some((s) => s.primitiveId !== undefined && ids.has(s.primitiveId))),
    )
    .map((j) => j.id);
}

/**
 * Ungroup a part: its geometry and notes return to world coordinates and the part (and its
 * sweeps) go.
 */
export function dissolvePartCommand(doc: ProjectDocument, bodyId: string): Command | null {
  const body = bodyById(doc, bodyId);
  if (!body || bodyId === doc.model.groundBodyId) return null;
  const strokes = doc.sketch.strokes.filter((s) => s.ownerBodyId === bodyId);
  const prims = doc.sketch.primitives.filter((p) => p.ownerBodyId === bodyId);
  const notes = (doc.annotations ?? []).filter((a) => a.ownerBodyId === bodyId);
  const loose = <T extends { ownerBodyId?: string }>(x: T): T => {
    const { ownerBodyId: _o, ...rest } = x;
    return rest as T;
  };
  const stays = new Set([...strokes, ...prims, ...notes].map((x) => x.id));
  const remove = [...deletionClosure(doc, [bodyId])].filter((id) => !stays.has(id));
  return {
    type: 'batch',
    commands: [
      {
        type: 'replace',
        items: {
          strokes: strokes.map((s) => loose(strokeToWorld(s, body.pose))),
          primitives: prims.map((p) => loose(primitiveToWorld(p, body.pose))),
          ...(notes.length
            ? {
                annotations: notes.map((a) =>
                  loose({ ...a, at: bodyPointToWorld(body.pose, a.at.x, a.at.y) }),
                ),
              }
            : {}),
        },
      },
      { type: 'remove', ids: remove },
    ],
  };
}

export function setPoseCommand(doc: ProjectDocument, bodyId: string, pose: Pose2): Command | null {
  const b = bodyById(doc, bodyId);
  if (!b) return null;
  return { type: 'replace', items: { bodies: [{ ...b, pose }] } };
}

/** A copy of the document with some body poses replaced (for previews while dragging or sweeping). */
export function withPoses(doc: ProjectDocument, poses: ReadonlyMap<string, Pose2>): ProjectDocument {
  if (poses.size === 0) return doc;
  return {
    ...doc,
    model: {
      ...doc.model,
      bodies: doc.model.bodies.map((b) => {
        const p = poses.get(b.id);
        return p ? { ...b, pose: p } : b;
      }) as typeof doc.model.bodies,
    },
  };
}

/** The part a sketch entity belongs to, if any. */
export function ownerOf(doc: ProjectDocument, id: string): string | undefined {
  return (doc.sketch.strokes.find((s) => s.id === id) ?? doc.sketch.primitives.find((p) => p.id === id))
    ?.ownerBodyId;
}

/**
 * Duplicate a part: a new part with copies of its ink, shapes, notes and reference points (new
 * ids), placed `offset` (world, m) from the original. Joints are not copied: the copy starts free.
 */
export function duplicatePartCommand(
  doc: ProjectDocument,
  bodyId: string,
  offset: Point,
): { command: Command; bodyId: string } | null {
  const body = doc.model.bodies.find((b) => b.id === bodyId);
  if (!body || bodyId === doc.model.groundBodyId) return null;
  const id = ulid();
  const ids = new Map<string, string>();
  const fresh = (old: string) => {
    const n = ulid();
    ids.set(old, n);
    return n;
  };
  const taken = new Set(doc.model.bodies.map((b) => b.name));
  const name = freeName(taken, 1, (n) => clampName(body.name, NAME_MAX, n === 1 ? ' copy' : ` copy ${n}`));
  const copy: Body = {
    id,
    name,
    pose: { x: body.pose.x + offset.x, y: body.pose.y + offset.y, theta: body.pose.theta },
    referencePoints: body.referencePoints.map((r) => ({ ...r, id: fresh(r.id) })),
  };
  const strokes = doc.sketch.strokes
    .filter((s) => s.ownerBodyId === bodyId)
    .map((s) => ({ ...s, id: fresh(s.id), ownerBodyId: id }));
  const primitives = doc.sketch.primitives
    .filter((p) => p.ownerBodyId === bodyId)
    .map((p) => ({ ...p, id: fresh(p.id), ownerBodyId: id }));
  // A fitted shape keeps pointing at its own copy of the stroke it was fitted to.
  for (const p of primitives)
    if (p.sourceStrokeIds) p.sourceStrokeIds = p.sourceStrokeIds.map((s) => ids.get(s) ?? s);
  const annotations = (doc.annotations ?? [])
    .filter((a) => a.ownerBodyId === bodyId)
    .map((a) => ({ ...a, id: ulid(), ownerBodyId: id }));
  return {
    bodyId: id,
    command: {
      type: 'add',
      bodies: [copy],
      strokes,
      primitives,
      ...(annotations.length ? { annotations } : {}),
    },
  };
}
