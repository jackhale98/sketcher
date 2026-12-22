import { describe, expect, it } from 'vitest';
import { loadDocument, type Measurement, type ProjectDocument } from '@mechsketch/schema';
import { deletionClosure, dissolvePartCommand, makePartCommand } from '../src/bodies.ts';
import { applyCommand, type Command } from '../src/commands.ts';
import { History } from '../src/history.ts';
import { ulid } from '../src/ids.ts';
import { pinJointCommand } from '../src/joints.ts';
import { addLayerCommand, deleteLayerCommand, moveToLayerCommand } from '../src/layers.ts';
import { createDriveCommand } from '../src/mechanism.ts';
import { EraseTool } from '../src/tools.ts';
import { at, docWith, expectValid, fakeCtx, seg, stroke, sweepFixture, T0 } from './helpers.ts';

/** Run a command, check the result opens again, and that undo gives back exactly what was there. */
function run(d: ProjectDocument, cmd: Command): ProjectDocument {
  const h = new History(d);
  const after = h.execute(cmd, 'x', T0).doc;
  expectValid(after);
  expect(loadDocument(JSON.parse(JSON.stringify(after)))).toMatchObject({ ok: true });
  expect({ ...h.undo()!.doc, modifiedAt: '' }).toEqual({ ...d, modifiedAt: '' });
  expect({ ...h.redo()!.doc, modifiedAt: '' }).toEqual({ ...after, modifiedAt: '' });
  h.undo();
  h.redo();
  expect({ ...h.undo()!.doc, modifiedAt: '' }).toEqual({ ...d, modifiedAt: '' });
  return after;
}
const remove = (d: ProjectDocument, ...ids: string[]): Command => ({
  type: 'remove',
  ids: [...deletionClosure(d, ids)],
});

describe('deleting something that other things list', () => {
  it('a measurement a sweep probes: it comes off the list', () => {
    const { d, study, m, p } = sweepFixture();
    expect(study.measurementIds).toEqual([m.id, p.id]);
    const after = run(d, remove(d, m.id));
    expect(after.studies[0]!.measurementIds).toEqual([p.id]);
    // The caller need not have asked for the closure.
    expect(run(d, { type: 'remove', ids: [m.id, p.id] }).studies[0]!.measurementIds).toEqual([]);
  });

  it('a measurement a driven joint lists, and then the drive itself', () => {
    const a = seg(0, 0, 0.03, 0);
    let d = docWith([], [a]);
    const P = makePartCommand(d, [a.id])!;
    d = applyCommand(d, P.command).doc;
    const m: Measurement = {
      kind: 'position',
      id: ulid(),
      name: 'Tip',
      point: { kind: 'primitivePoint', primitiveId: a.id, role: 'end' },
    };
    d = applyCommand(d, { type: 'add', measurements: [m] }).doc;
    const J = pinJointCommand(d, {
      kind: 'revolute',
      a: d.model.groundBodyId,
      b: P.bodyId,
      at: { x: 0, y: 0 },
    });
    d = applyCommand(d, J.command).doc;
    const r = createDriveCommand(d, { jointId: J.jointId });
    if (typeof r === 'string') throw new Error(r);
    d = applyCommand(d, r.command).doc;
    expect(d.studies[0]!.measurementIds).toEqual([m.id]);
    d = run(d, remove(d, m.id));
    // Undrive, with and without the closure: no study is left without a drive.
    const driver = d.model.drivers[0]!.id;
    expect(run(d, remove(d, driver)).studies).toEqual([]);
    expect(run(d, { type: 'remove', ids: [driver] }).studies).toEqual([]);
  });

  it('ink a shape was fitted to: erased, deleted, or gone with its layer', () => {
    const ink = stroke([
      [0, 0],
      [0.05, 0],
      [0.1, 0],
    ]);
    const other = stroke([
      [0, 0.05],
      [0.1, 0.05],
    ]);
    const line = seg(0, 0.02, 0.1, 0.02, { sourceStrokeIds: [ink.id, other.id] });
    const d = docWith([ink, other], [line]);
    const one = run(d, remove(d, ink.id));
    expect(one.sketch.primitives[0]!.sourceStrokeIds).toEqual([other.id]);
    const none = run(d, remove(d, ink.id, other.id));
    expect(none.sketch.primitives[0]).not.toHaveProperty('sourceStrokeIds');

    const ctx = fakeCtx(d);
    const tool = new EraseTool();
    tool.down(ctx, at(0.05, 0));
    tool.up(ctx, at(0.05, 0));
    expect(ctx.doc.sketch.strokes.map((s) => s.id)).toEqual([other.id]);
    expectValid(ctx.doc);

    const L = addLayerCommand(d);
    let layered = applyCommand(d, L.command).doc;
    layered = applyCommand(layered, moveToLayerCommand(layered, [ink.id], L.id)!).doc;
    const gone = run(layered, deleteLayerCommand(layered, L.id)!);
    expect(gone.sketch.primitives[0]!.sourceStrokeIds).toEqual([other.id]);
  });

  it('a layer on its own: what was on it falls to the first layer', () => {
    const d0 = docWith(
      [
        stroke([
          [0, 0],
          [0.1, 0],
        ]),
      ],
      [seg(0, 0, 0.1, 0)],
    );
    const L = addLayerCommand(d0);
    let d = applyCommand(d0, L.command).doc;
    d = applyCommand(
      d,
      moveToLayerCommand(d, [d.sketch.strokes[0]!.id, d.sketch.primitives[0]!.id], L.id)!,
    ).doc;
    const after = run(d, { type: 'remove', ids: [L.id] });
    expect(after.sketch.strokes[0]).not.toHaveProperty('layerId');
    expect(after.sketch.primitives[0]).not.toHaveProperty('layerId');
  });

  it('ungrouping a swept part leaves nothing dangling', () => {
    const { d, study } = sweepFixture();
    const bodyId = d.model.joints.find((j) => j.id === d.model.drivers[0]!.jointId)!.bodyB;
    const after = run(d, dissolvePartCommand(d, bodyId)!);
    expect(after.studies.some((s) => s.id === study.id)).toBe(false);
  });
});
