/**
 * Cam mode (UI design pass): the follower's tip rides the cam's edge as a pin on a path (ADR-013).
 * A follower held by nothing else swings freely around the cam, so the editor offers to guide it
 * in a straight line toward the cam's centre: a radial translating follower.
 */
import type { Joint, Primitive, ProjectDocument } from '@mechsketch/schema';
import { bodyById, jointBodies } from './bodies.ts';
import { applyCommand, type Command } from './commands.ts';
import { bodyPointToWorld, type Point } from './coords.ts';
import { ulid } from './ids.ts';
import { JointError, sliderJointCommand, type JointResult } from './joints.ts';
import { jointWorldPoint } from './mechanism.ts';
import { buildPath, PathCurve } from './path.ts';

type PinOnPath = Extract<Joint, { kind: 'pinOnPath' }>;

function camJoint(doc: ProjectDocument, jointId: string): PinOnPath | null {
  const j = doc.model.joints.find((x) => x.id === jointId);
  return j?.kind === 'pinOnPath' ? j : null;
}

/** The follower, when the cam joint is the only thing holding it (else null). */
export function freeFollower(doc: ProjectDocument, jointId: string): string | null {
  const j = camJoint(doc, jointId);
  if (!j || j.bodyB === doc.model.groundBodyId) return null;
  const held = doc.model.joints.some(
    (o) => o.id !== j.id && o.purpose === 'mechanism' && jointBodies(o).includes(j.bodyB),
  );
  return held ? null : j.bodyB;
}

/** Where the cam turns: its pin to the ground if it has one, else the middle of its edge. */
export function camCentre(doc: ProjectDocument, jointId: string): Point | null {
  const j = camJoint(doc, jointId);
  if (!j) return null;
  const ground = doc.model.groundBodyId;
  const pivot = doc.model.joints.find(
    (o) =>
      o.kind === 'revolute' &&
      ((o.bodyA === j.bodyA && o.bodyB === ground) || (o.bodyB === j.bodyA && o.bodyA === ground)),
  );
  if (pivot) return jointWorldPoint(doc, pivot);
  const cam = bodyById(doc, j.bodyA);
  if (!cam) return null;
  try {
    const curve = new PathCurve(buildPath(doc, j.path, j.bodyA));
    const n = 48;
    let x = 0;
    let y = 0;
    for (let i = 0; i < n; i++) {
      const c = curve.at((curve.total * i) / n).c;
      x += c[0];
      y += c[1];
    }
    return bodyPointToWorld(cam.pose, x / n, y / n);
  } catch {
    return null;
  }
}

/**
 * Guide the follower along a ground line through its tip, pointing at the cam's centre (one
 * command: the line and a slider).
 */
export function guideFollowerCommand(doc: ProjectDocument, jointId: string): JointResult {
  const j = camJoint(doc, jointId);
  if (!j) throw new JointError('The cam joint was deleted.');
  const tip = jointWorldPoint(doc, j);
  const centre = camCentre(doc, jointId);
  if (!tip || !centre) throw new JointError('Could not find where the cam turns.');
  const dx = tip.x - centre.x;
  const dy = tip.y - centre.y;
  const d = Math.hypot(dx, dy);
  if (d < 1e-6) throw new JointError('The follower tip is at the cam’s centre: move it to the edge.');
  const ux = dx / d;
  const uy = dy / d;
  const back = 0.15 * d;
  const ahead = 0.9 * d;
  const g = bodyById(doc, doc.model.groundBodyId)!;
  const toGround = (p: Point) => {
    const c = Math.cos(g.pose.theta);
    const s = Math.sin(g.pose.theta);
    const px = p.x - g.pose.x;
    const py = p.y - g.pose.y;
    return { x: c * px + s * py, y: -s * px + c * py };
  };
  const line: Primitive = {
    kind: 'segment',
    id: ulid(),
    start: toGround({ x: tip.x - ux * back, y: tip.y - uy * back }),
    end: toGround({ x: tip.x + ux * ahead, y: tip.y + uy * ahead }),
  };
  const add: Command = { type: 'add', primitives: [line] };
  const slider = sliderJointCommand(applyCommand(doc, add).doc, { slider: j.bodyB, guideId: line.id });
  return { jointId: slider.jointId, command: { type: 'batch', commands: [add, slider.command] } };
}
