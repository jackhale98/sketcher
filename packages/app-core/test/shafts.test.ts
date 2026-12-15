import { describe, expect, it } from 'vitest';
import { makePartCommand } from '../src/bodies.ts';
import { applyCommand } from '../src/commands.ts';
import { ulid } from '../src/ids.ts';
import { gearJointCommand } from '../src/joints.ts';
import { addLayerCommand, moveToLayerCommand } from '../src/layers.ts';
import { joinShaftCommand, sharedShafts } from '../src/shafts.ts';
import { docWith, expectValid } from './helpers.ts';

const circle = (x: number, y: number, r: number) => ({
  kind: 'circle' as const,
  id: ulid(),
  center: { x, y },
  radius: r,
});

/** Two gear pairs, the second on layer 2 with its big gear over the first pair's small one. */
function train() {
  const [ga, gb, gc, gd] = [
    circle(0, 0, 0.02),
    circle(0.03, 0, 0.01),
    circle(0.03, 0, 0.02),
    circle(0.06, 0, 0.01),
  ];
  let d = docWith([], [ga, gb, gc, gd]);
  d = applyCommand(d, addLayerCommand(d).command).doc;
  d = applyCommand(d, moveToLayerCommand(d, [gc.id, gd.id], d.layers![1]!.id)!).doc;
  const ids: string[] = [];
  for (const g of [ga, gb, gc, gd]) {
    const P = makePartCommand(d, [g.id])!;
    d = applyCommand(d, P.command).doc;
    ids.push(P.bodyId);
  }
  d = applyCommand(d, gearJointCommand(d, { circleA: ga.id, circleB: gb.id }).command).doc;
  d = applyCommand(d, gearJointCommand(d, { circleA: gc.id, circleB: gd.id }).command).doc;
  return { d, ids };
}

describe('shared shafts across layers (owner request)', () => {
  it('finds the stacked gear on the other layer, and only that one', () => {
    const { d, ids } = train();
    expect(sharedShafts(d, ids[1]!)).toEqual([{ other: ids[2], at: { x: 0.03, y: 0 }, joined: null }]);
    expect(sharedShafts(d, ids[0]!)).toEqual([]);
    expect(sharedShafts(d, ids[3]!)).toEqual([]);
  });

  it('welding them keeps one axle on the shaft; pinning keeps both', () => {
    const { d, ids } = train();
    const axles = (x: typeof d) => x.model.joints.filter((j) => j.kind === 'revolute').length;
    expect(axles(d)).toBe(4);
    const welded = applyCommand(d, joinShaftCommand(d, ids[1]!, ids[2]!, { x: 0.03, y: 0 }, 'fixed'));
    expectValid(welded.doc);
    expect(axles(welded.doc)).toBe(3);
    expect(welded.doc.model.joints.filter((j) => j.kind === 'fixed')).toHaveLength(1);
    expect(sharedShafts(welded.doc, ids[1]!)[0]!.joined).toBe('fixed');
    expect(applyCommand(welded.doc, welded.inverse).doc.model.joints).toHaveLength(d.model.joints.length);
    const pinned = applyCommand(d, joinShaftCommand(d, ids[1]!, ids[2]!, { x: 0.03, y: 0 }, 'revolute')).doc;
    expect(axles(pinned)).toBe(5);
  });
});
