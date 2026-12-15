import { describe, expect, it } from 'vitest';
import { makePartCommand } from '../src/bodies.ts';
import { applyCommand, type Command } from '../src/commands.ts';
import {
  addLayerCommand,
  deleteLayerCommand,
  layerOf,
  mechanismView,
  moveToLayerCommand,
  onLayer,
  parkedBodies,
  suggestView,
  updateLayerCommand,
  useAlternativeCommand,
} from '../src/layers.ts';
import { pinJointCommand } from '../src/joints.ts';
import { SceneIndex, hitTest } from '../src/spatial.ts';
import { docWith, expectValid, seg, stroke } from './helpers.ts';

const run = (d: ReturnType<typeof docWith>, c: Command | null) => {
  if (!c) throw new Error('no command');
  const r = applyCommand(d, c);
  expectValid(r.doc);
  return r;
};

describe('drawing layers (M6)', () => {
  it('the first new layer makes everything explicit on Layer 1, in one undo step', () => {
    const d0 = docWith(
      [
        stroke([
          [0, 0],
          [0.01, 0],
        ]),
      ],
      [seg(0, 0.01, 0.02, 0.01)],
    );
    const { command, id } = addLayerCommand(d0);
    const r = run(d0, command);
    expect(r.doc.layers!.map((l) => l.name)).toEqual(['Layer 1', 'Layer 2']);
    const base = r.doc.layers![0]!.id;
    expect(r.doc.sketch.strokes[0]!.layerId).toBe(base);
    expect(r.doc.sketch.primitives[0]!.layerId).toBe(base);
    expect(r.doc.layers![1]!.color).toMatch(/^#/);
    expect(id).toBe(r.doc.layers![1]!.id);
    // Undo: no layers at all, as before.
    expect(applyCommand(r.doc, r.inverse).doc).toEqual({ ...d0, modifiedAt: expect.any(String) });
  });

  it('new items go on the active layer; moving a part moves its geometry', () => {
    let d = docWith([], [seg(0, 0, 0.1, 0)]);
    d = run(d, addLayerCommand(d).command).doc;
    const [l1, l2] = d.layers!;
    const line = seg(0, 0.02, 0.1, 0.02);
    d = run(d, onLayer({ type: 'add', primitives: [line] }, l2!.id)).doc;
    expect(layerOf(d, d.sketch.primitives[1]!)!.id).toBe(l2!.id);
    const P = makePartCommand(d, [d.sketch.primitives[0]!.id])!;
    d = run(d, P.command).doc;
    d = run(d, moveToLayerCommand(d, [P.bodyId], l2!.id)).doc;
    expect(d.sketch.primitives.every((p) => p.layerId === l2!.id)).toBe(true);
    void l1;
  });

  it('only one alternative is in the mechanism; parked parts leave the solver model', () => {
    const crank = seg(0, 0, 0, 0.03);
    const alt = seg(0.05, 0, 0.05, 0.03);
    let d = docWith([], [crank, alt]);
    d = run(d, addLayerCommand(d, 'Option A').command).doc;
    d = run(d, addLayerCommand(d, 'Option B').command).doc;
    const [, a, b] = d.layers!;
    d = run(d, moveToLayerCommand(d, [crank.id], a!.id)).doc;
    d = run(d, moveToLayerCommand(d, [alt.id], b!.id)).doc;
    const P = makePartCommand(d, [crank.id])!;
    d = run(d, P.command).doc;
    const Q = makePartCommand(d, [alt.id])!;
    d = run(d, Q.command).doc;
    const g = d.model.groundBodyId;
    d = run(d, pinJointCommand(d, { kind: 'revolute', a: g, b: P.bodyId, at: { x: 0, y: 0 } }).command).doc;
    d = run(
      d,
      pinJointCommand(d, { kind: 'revolute', a: g, b: Q.bodyId, at: { x: 0.05, y: 0 } }).command,
    ).doc;
    d = run(d, useAlternativeCommand(d, a!.id)).doc;
    d = run(d, useAlternativeCommand(d, b!.id)).doc;
    expect(d.layers!.map((l) => [l.name, l.inMechanism])).toEqual([
      ['Layer 1', true],
      ['Option A', false],
      ['Option B', true],
    ]);
    expect([...parkedBodies(d)]).toEqual([P.bodyId]);
    const m = mechanismView(d);
    expect(m.model.joints.map((j) => j.bodyB)).toEqual([Q.bodyId]);
  });

  it('deleting a layer deletes what is on it (with its parts and joints); the last layer stays', () => {
    let d = docWith([], [seg(0, 0, 0.1, 0), seg(0, 0.02, 0.1, 0.02)]);
    d = run(d, addLayerCommand(d).command).doc;
    const [l1, l2] = d.layers!;
    d = run(d, moveToLayerCommand(d, [d.sketch.primitives[1]!.id], l2!.id)).doc;
    const r = run(d, deleteLayerCommand(d, l2!.id));
    expect(r.doc.layers!.map((l) => l.id)).toEqual([l1!.id]);
    expect(r.doc.sketch.primitives).toHaveLength(1);
    expect(deleteLayerCommand(r.doc, l1!.id)).toBeNull();
    expect(applyCommand(r.doc, r.inverse).doc.sketch.primitives).toHaveLength(2);
  });

  it('hidden layers are not drawn or hit; locked layers are drawn but not hit', () => {
    let d = docWith([], [seg(0, 0, 0.1, 0)]);
    d = run(d, addLayerCommand(d).command).doc;
    const l1 = d.layers![0]!;
    const index = new SceneIndex();
    const box = { minX: -0.01, minY: -0.01, maxX: 0.11, maxY: 0.01 };
    const at = { x: 0.05, y: 0 };
    index.sync(d);
    expect(hitTest(index, at, 0.001)).not.toBeNull();
    const locked = run(d, updateLayerCommand(d, l1.id, { locked: true })).doc;
    index.sync(locked);
    expect(hitTest(index, at, 0.001)).toBeNull();
    expect(index.visible(box)).toHaveLength(1);
    const hidden = run(d, updateLayerCommand(d, l1.id, { visible: false })).doc;
    index.sync(hidden);
    expect(index.visible(box)).toHaveLength(0);
  });

  it('Suggest reads loose ink on the active layer only', () => {
    let d = docWith(
      [
        stroke([
          [0, 0],
          [0.01, 0],
        ]),
        stroke([
          [0, 0.01],
          [0.01, 0.01],
        ]),
      ],
      [],
    );
    d = run(d, addLayerCommand(d).command).doc;
    const [l1, l2] = d.layers!;
    d = run(d, moveToLayerCommand(d, [d.sketch.strokes[1]!.id], l2!.id)).doc;
    expect(suggestView(d, l2!.id).sketch.strokes.map((s) => s.id)).toEqual([d.sketch.strokes[1]!.id]);
    expect(suggestView(d, l1!.id).sketch.strokes.map((s) => s.id)).toEqual([d.sketch.strokes[0]!.id]);
  });
});
