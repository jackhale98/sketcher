import { describe, expect, it } from 'vitest';
import type { Primitive, ProjectDocument } from '@mechsketch/schema';
import { makePartCommand } from '../src/bodies.ts';
import { applyCommand, type Command } from '../src/commands.ts';
import { bodyPointToWorld } from '../src/coords.ts';
import { setOriginCommand } from '../src/sheet.ts';
import { camCentre, freeFollower, guideFollowerCommand } from '../src/cam.ts';
import { ulid } from '../src/ids.ts';
import {
  curvedSlotJointCommand,
  JOINT_FAMILIES,
  JOINT_MODES,
  jointFamilyOf,
  jointStep,
  pinJointCommand,
} from '../src/joints.ts';
import { docWith, expectValid } from './helpers.ts';

/** An eccentric cam (circle centre (8,0) mm, r 25, turning about the origin) and a follower rod at its edge. */
function cam(pinned = true): { doc: ProjectDocument; jointId: string; follower: string } {
  const m = (v: number) => v / 1000;
  const edge: Primitive = { kind: 'circle', id: ulid(), center: { x: m(8), y: 0 }, radius: m(25) };
  const rod: Primitive = { kind: 'segment', id: ulid(), start: { x: m(33), y: 0 }, end: { x: m(60), y: 0 } };
  let doc = docWith([], [edge, rod]);
  const run = (c: Command) => (doc = applyCommand(doc, c).doc);
  const C = makePartCommand(doc, [edge.id])!;
  run(C.command);
  const F = makePartCommand(doc, [rod.id])!;
  run(F.command);
  if (pinned)
    run(
      pinJointCommand(doc, { kind: 'revolute', a: doc.model.groundBodyId, b: C.bodyId, at: { x: 0, y: 0 } })
        .command,
    );
  const j = curvedSlotJointCommand(doc, {
    pinBody: F.bodyId,
    at: { x: m(33), y: 0 },
    path: { primitiveIds: [edge.id] },
  });
  run(j.command);
  return { doc, jointId: j.jointId, follower: F.bodyId };
}

describe('cam mode', () => {
  it('every mode belongs to exactly one family; steps are counted from the prompt', () => {
    for (const m of JOINT_MODES) {
      expect(JOINT_FAMILIES.filter((f) => f.modes.includes(m.mode))).toHaveLength(1);
      expect(jointFamilyOf(m.mode).modes).toContain(m.mode);
    }
    expect(JOINT_FAMILIES.map((f) => f.family)).toEqual(['pin', 'ground', 'slide', 'cam', 'drive', 'rope']);
    const steps = JOINT_MODES.find((m) => m.mode === 'cam')!.steps;
    expect(jointStep('cam', steps[1]!)).toEqual({ step: 2, of: 2 });
    expect(jointStep('pin', 'Something else')).toBeNull();
  });

  it('a follower held only by the cam is offered a guide pointing at the cam’s pivot', () => {
    const { doc, jointId, follower } = cam();
    expect(freeFollower(doc, jointId)).toBe(follower);
    const c = camCentre(doc, jointId)!;
    expect(c.x).toBeCloseTo(0, 12);
    expect(c.y).toBeCloseTo(0, 12);
    const g = guideFollowerCommand(doc, jointId);
    const after = applyCommand(doc, g.command).doc;
    expectValid(after);
    const slider = after.model.joints.find((x) => x.id === g.jointId)!;
    expect(slider.kind).toBe('prismatic');
    const line = after.sketch.primitives.at(-1)!;
    expect(line.kind).toBe('segment');
    if (line.kind !== 'segment') return;
    // Along the x axis through the tip (33 mm): the radial direction from the pivot.
    expect(line.start.y).toBeCloseTo(0, 12);
    expect(line.end.y).toBeCloseTo(0, 12);
    expect(line.start.x).toBeLessThan(0.033);
    expect(line.end.x).toBeGreaterThan(0.033);
    expect(freeFollower(after, jointId)).toBeNull();
  });

  it('without a pivot the cam’s centre is the middle of its edge', () => {
    const { doc, jointId } = cam(false);
    const c = camCentre(doc, jointId)!;
    expect(c.x).toBeCloseTo(0.008, 6);
    expect(c.y).toBeCloseTo(0, 6);
  });
});

describe('after Set origin', () => {
  it('the guide still runs through the follower’s tip, toward the cam’s pivot', () => {
    const s = cam();
    const o = { x: -0.1, y: -0.1 };
    const doc = applyCommand(s.doc, setOriginCommand(s.doc, o)!).doc;
    const g = guideFollowerCommand(doc, s.jointId);
    const after = applyCommand(doc, g.command).doc;
    expectValid(after);
    const plain = applyCommand(s.doc, guideFollowerCommand(s.doc, s.jointId).command).doc;
    const [a, b] = [after.sketch.primitives.at(-1)!, plain.sketch.primitives.at(-1)!];
    if (a.kind !== 'segment' || b.kind !== 'segment') throw new Error();
    for (const end of ['start', 'end'] as const) {
      expect(a[end].x - 0.1).toBeCloseTo(b[end].x, 12);
      expect(a[end].y - 0.1).toBeCloseTo(b[end].y, 12);
    }
    // The slider holds the follower where it is: its two points are one place.
    const j = after.model.joints.find((x) => x.id === g.jointId)!;
    if (j.kind !== 'prismatic') throw new Error();
    const at = (bodyId: string, id: string) => {
      const body = after.model.bodies.find((x) => x.id === bodyId)!;
      const r = body.referencePoints.find((x) => x.id === id)!;
      return bodyPointToWorld(body.pose, r.x, r.y);
    };
    const [pa, pb] = [at(j.bodyA, j.pointA), at(j.bodyB, j.pointB)];
    // They may be apart along the axis only.
    expect(pa.y - pb.y).toBeCloseTo(0, 12);
  });
});
