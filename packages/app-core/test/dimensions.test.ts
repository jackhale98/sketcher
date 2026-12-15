import { describe, expect, it } from 'vitest';
import { bodyById, makePartCommand } from '../src/bodies.ts';
import { applyCommand } from '../src/commands.ts';
import { bodyPointToWorld } from '../src/coords.ts';
import { resizeCommand } from '../src/dimensions.ts';
import { ulid } from '../src/ids.ts';
import { gearJointCommand, pinJointCommand } from '../src/joints.ts';
import { docWith, expectValid, seg } from './helpers.ts';

describe('dimensions of geometry in a part', () => {
  it('a line lengthens from its start; the pin at its end moves with it; one undo', () => {
    const bar = seg(0, 0, 0.05, 0);
    let d = docWith([], [bar]);
    const P = makePartCommand(d, [bar.id])!;
    d = applyCommand(d, P.command).doc;
    d = applyCommand(
      d,
      pinJointCommand(d, { kind: 'revolute', a: d.model.groundBodyId, b: P.bodyId, at: { x: 0.05, y: 0 } })
        .command,
    ).doc;
    const r = applyCommand(d, resizeCommand(d, bar.id, { length: 0.08 })!);
    expectValid(r.doc);
    const b = bodyById(r.doc, P.bodyId)!;
    const line = r.doc.sketch.primitives[0]!;
    if (line.kind !== 'segment') throw new Error();
    const end = bodyPointToWorld(b.pose, line.end.x, line.end.y);
    expect(end.x).toBeCloseTo(0.08, 12);
    const ref = b.referencePoints[0]!;
    const w = bodyPointToWorld(b.pose, ref.x, ref.y);
    expect(w.x).toBeCloseTo(0.08, 12);
    expect(applyCommand(r.doc, r.inverse).doc).toEqual({ ...d, modifiedAt: expect.any(String) });
  });

  it('a circle keeps its centre; gears on it take the new radius', () => {
    const a = { kind: 'circle' as const, id: ulid(), center: { x: 0, y: 0 }, radius: 0.02 };
    const b = { kind: 'circle' as const, id: ulid(), center: { x: 0.03, y: 0 }, radius: 0.01 };
    let d = docWith([], [a, b]);
    for (const c of [a, b]) d = applyCommand(d, makePartCommand(d, [c.id])!.command).doc;
    d = applyCommand(d, gearJointCommand(d, { circleA: a.id, circleB: b.id }).command).doc;
    d = applyCommand(d, resizeCommand(d, b.id, { radius: 0.012 })!).doc;
    expectValid(d);
    const g = d.model.joints.find((j) => j.kind === 'gear')!;
    expect(g).toMatchObject({ radiusA: 0.02, radiusB: 0.012 });
    expect(d.sketch.primitives.find((p) => p.id === b.id)).toMatchObject({ radius: 0.012 });
  });
});
