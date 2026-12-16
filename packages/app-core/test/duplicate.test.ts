import { describe, expect, it } from 'vitest';
import type { Primitive } from '@mechsketch/schema';
import { duplicatePartCommand, makePartCommand } from '../src/bodies.ts';
import { applyCommand } from '../src/commands.ts';
import { ulid } from '../src/ids.ts';
import { pinJointCommand } from '../src/joints.ts';
import { docWith, expectValid, stroke } from './helpers.ts';

describe('duplicate a part', () => {
  it('copies ink, shapes and fitted links with new ids, offset, without joints', () => {
    const st = stroke([
      [0, 0],
      [0.01, 0.005],
      [0.02, 0.01],
    ]);
    const seg: Primitive = {
      kind: 'segment',
      id: ulid(),
      start: { x: 0, y: 0 },
      end: { x: 0.02, y: 0.01 },
      sourceStrokeIds: [st.id],
    };
    let doc = docWith([st], [seg]);
    const made = makePartCommand(doc, [st.id, seg.id], 'Crank')!;
    doc = applyCommand(doc, made.command).doc;
    doc = applyCommand(
      doc,
      pinJointCommand(doc, {
        kind: 'revolute',
        a: doc.model.groundBodyId,
        b: made.bodyId,
        at: { x: 0, y: 0 },
      }).command,
    ).doc;
    const d = duplicatePartCommand(doc, made.bodyId, { x: 0.01, y: -0.005 })!;
    const after = applyCommand(doc, d.command).doc;
    expectValid(after);
    const a = after.model.bodies.find((b) => b.id === made.bodyId)!;
    const b = after.model.bodies.find((x) => x.id === d.bodyId)!;
    expect(b.name).toBe('Crank copy');
    expect(b.pose.x - a.pose.x).toBeCloseTo(0.01, 12);
    expect(b.pose.y - a.pose.y).toBeCloseTo(-0.005, 12);
    const own = (id: string) => [
      ...after.sketch.strokes.filter((s) => s.ownerBodyId === id),
      ...after.sketch.primitives.filter((p) => p.ownerBodyId === id),
    ];
    expect(own(d.bodyId)).toHaveLength(2);
    const copySeg = after.sketch.primitives.find((p) => p.ownerBodyId === d.bodyId)!;
    const copyStroke = after.sketch.strokes.find((s) => s.ownerBodyId === d.bodyId)!;
    expect(copySeg.sourceStrokeIds).toEqual([copyStroke.id]);
    expect(copyStroke.id).not.toBe(st.id);
    // The pin stays on the original only.
    expect(after.model.joints).toHaveLength(1);
    // A second copy gets a new name; the ground cannot be copied.
    const again = applyCommand(after, duplicatePartCommand(after, made.bodyId, { x: 0, y: 0 })!.command).doc;
    expect(again.model.bodies.map((x) => x.name)).toContain('Crank copy 2');
    expect(duplicatePartCommand(doc, doc.model.groundBodyId, { x: 0, y: 0 })).toBeNull();
  });
});
