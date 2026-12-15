/**
 * Shared shafts (owner request): parts on different layers whose circles share a centre, such as
 * a compound gear stacked on one axle. The inspector offers to join them there: welded (they turn
 * together) or pinned (each turns freely on the other).
 */
import type { ProjectDocument } from '@mechsketch/schema';
import { bodyPointToWorld, type Point } from './coords.ts';
import { deletionClosure } from './bodies.ts';
import type { Command } from './commands.ts';
import { pinJointCommand } from './joints.ts';
import { bodyLayer } from './layers.ts';

export interface SharedShaft {
  /** The other part. */
  other: string;
  /** The shared centre, world. */
  at: Point;
  /** How the two are already joined, if they are. */
  joined: 'fixed' | 'revolute' | null;
}

/** Centres closer than this share a shaft: 0.5 mm, or 3% of the smaller radius if that is more. */
const MIN_TOL = 5e-4;

function centres(doc: ProjectDocument, bodyId: string): { at: Point; r: number }[] {
  const b = doc.model.bodies.find((x) => x.id === bodyId);
  if (!b) return [];
  return doc.sketch.primitives.flatMap((p) =>
    p.ownerBodyId === bodyId && (p.kind === 'circle' || p.kind === 'arc')
      ? [{ at: bodyPointToWorld(b.pose, p.center.x, p.center.y), r: p.radius }]
      : [],
  );
}

/** Parts on other layers that share a circle centre with `bodyId`. */
export function sharedShafts(doc: ProjectDocument, bodyId: string): SharedShaft[] {
  const ground = doc.model.groundBodyId;
  const mine = centres(doc, bodyId);
  const layer = bodyLayer(doc, bodyId);
  if (!mine.length || !layer || bodyId === ground) return [];
  const out: SharedShaft[] = [];
  for (const other of doc.model.bodies) {
    if (other.id === bodyId || other.id === ground) continue;
    const ol = bodyLayer(doc, other.id);
    if (!ol || ol.id === layer.id || !ol.inMechanism || !layer.inMechanism) continue;
    const hit = centres(doc, other.id).flatMap((c) =>
      mine
        .filter(
          (m) => Math.hypot(m.at.x - c.at.x, m.at.y - c.at.y) <= Math.max(MIN_TOL, 0.03 * Math.min(m.r, c.r)),
        )
        .map((m) => m.at),
    )[0];
    if (!hit) continue;
    const j = doc.model.joints.find(
      (x) =>
        (x.kind === 'fixed' || x.kind === 'revolute') &&
        ((x.bodyA === bodyId && x.bodyB === other.id) || (x.bodyA === other.id && x.bodyB === bodyId)),
    );
    out.push({ other: other.id, at: hit, joined: j ? (j.kind as 'fixed' | 'revolute') : null });
  }
  return out;
}

/** Where a revolute joint's pin is, world (its point on body A). */
function pinAt(doc: ProjectDocument, j: { bodyA: string; pointA: string }): Point | null {
  const b = doc.model.bodies.find((x) => x.id === j.bodyA);
  const r = b?.referencePoints.find((p) => p.id === j.pointA);
  return b && r ? bodyPointToWorld(b.pose, r.x, r.y) : null;
}

/** Axles (pins to the ground) of a part at `at`. */
function axlesAt(doc: ProjectDocument, bodyId: string, at: Point): string[] {
  const g = doc.model.groundBodyId;
  return doc.model.joints.flatMap((j) => {
    if (j.kind !== 'revolute') return [];
    if (!((j.bodyA === g && j.bodyB === bodyId) || (j.bodyB === g && j.bodyA === bodyId))) return [];
    const p = pinAt(doc, j);
    return p && Math.hypot(p.x - at.x, p.y - at.y) <= MIN_TOL ? [j.id] : [];
  });
}

/**
 * Joins two parts on a shared shaft at `at`: welded (`fixed`, they turn together) or pinned
 * (`revolute`, each turns freely). Welding two parts that each have their own axle there keeps
 * one axle: two would hold the same shaft twice. One undo step.
 */
export function joinShaftCommand(
  doc: ProjectDocument,
  a: string,
  b: string,
  at: Point,
  kind: 'fixed' | 'revolute',
): Command {
  const join = pinJointCommand(doc, { kind, a, b, at }).command;
  if (kind !== 'fixed' || !axlesAt(doc, a, at).length) return join;
  const extra = axlesAt(doc, b, at);
  if (!extra.length) return join;
  return { type: 'batch', commands: [{ type: 'remove', ids: [...deletionClosure(doc, extra)] }, join] };
}
