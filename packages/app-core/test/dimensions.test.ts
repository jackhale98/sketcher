import { describe, expect, it } from 'vitest';
import { bodyById, makePartCommand } from '../src/bodies.ts';
import { applyCommand } from '../src/commands.ts';
import { bodyPointToWorld } from '../src/coords.ts';
import { resizeCommand } from '../src/dimensions.ts';
import { ulid } from '../src/ids.ts';
import { gearJointCommand, pinJointCommand, rackJointCommand } from '../src/joints.ts';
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

describe('gears meshed from circles that did not quite touch', () => {
  const circle = (x: number, r: number) =>
    ({ kind: 'circle', id: ulid(), center: { x, y: 0 }, radius: r }) as const;

  it('resizing the circle scales the pitch radius by the same factor', () => {
    // 20 and 32 mm at 50 mm: meshed at 19.23 and 30.77.
    const [a, b] = [circle(0, 0.02), circle(0.05, 0.032)];
    let d = docWith([], [a, b]);
    for (const c of [a, b]) d = applyCommand(d, makePartCommand(d, [c.id])!.command).doc;
    d = applyCommand(d, gearJointCommand(d, { circleA: a.id, circleB: b.id }).command).doc;
    const k = 0.05 / 0.052;
    d = applyCommand(d, resizeCommand(d, a.id, { radius: 0.01 })!).doc;
    expectValid(d);
    const g = d.model.joints.find((j) => j.kind === 'gear')!;
    if (g.kind !== 'gear') throw new Error();
    expect(g.radiusA).toBeCloseTo(0.01 * k, 12);
    expect(g.radiusB).toBeCloseTo(0.032 * k, 12);
  });

  it('of the stacked circles of one part, only the one the gear runs on counts', () => {
    const [a, hub, b] = [circle(0, 0.02), circle(0, 0.017), circle(0.05, 0.032)];
    let d = docWith([], [a, hub, b]);
    d = applyCommand(d, makePartCommand(d, [a.id, hub.id])!.command).doc;
    d = applyCommand(d, makePartCommand(d, [b.id])!.command).doc;
    d = applyCommand(d, gearJointCommand(d, { circleA: a.id, circleB: b.id }).command).doc;
    const gear = (x: typeof d) => x.model.joints.find((j) => j.kind === 'gear')!;
    const e = applyCommand(d, resizeCommand(d, hub.id, { radius: 0.005 })!).doc;
    expect(gear(e)).toEqual(gear(d));
    const f = applyCommand(d, resizeCommand(d, a.id, { radius: 0.03 })!).doc;
    expect(gear(f)).toMatchObject({ radiusA: expect.closeTo((0.03 * 0.05) / 0.052, 12) });
  });

  it('a rack’s pinion follows its circle', () => {
    const c = circle(0, 0.02);
    const rack = seg(-0.05, -0.02, 0.05, -0.02);
    let d = docWith([], [c, rack]);
    d = applyCommand(d, makePartCommand(d, [c.id])!.command).doc;
    d = applyCommand(d, makePartCommand(d, [rack.id])!.command).doc;
    d = applyCommand(d, rackJointCommand(d, { circle: c.id, rackLine: rack.id }).command).doc;
    d = applyCommand(d, resizeCommand(d, c.id, { radius: 0.03 })!).doc;
    const j = d.model.joints.find((x) => x.kind === 'rackPinion')!;
    expect(j).toMatchObject({ radius: expect.closeTo(0.03, 12) });
  });
});
