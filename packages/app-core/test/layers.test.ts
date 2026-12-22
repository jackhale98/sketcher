import { describe, expect, it } from 'vitest';
import { addToPartCommand, makePartCommand } from '../src/bodies.ts';
import { applyCommand, type Command } from '../src/commands.ts';
import {
  addLayerCommand,
  bodyLayer,
  deleteLayerCommand,
  layerOf,
  mechanismView,
  moveToLayerCommand,
  onLayer,
  parkedBodies,
  planeConflicts,
  planes,
  samePlane,
  suggestView,
  updateLayerCommand,
  useAlternativeCommand,
} from '../src/layers.ts';
import type { Measurement } from '@mechsketch/schema';
import { gearJointCommand, pinJointCommand } from '../src/joints.ts';
import { evaluateMeasurement } from '../src/measure.ts';
import { ulid } from '../src/ids.ts';
import { SceneIndex, hitTest } from '../src/spatial.ts';
import { docWith, expectValid, seg, stroke } from './helpers.ts';
import type { Primitive } from '@mechsketch/schema';

const circle = (x: number, y: number, r: number): Primitive => ({
  kind: 'circle',
  id: ulid(),
  center: { x, y },
  radius: r,
});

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

describe('planes: layers with depth', () => {
  it('stack bottom-up by thickness; options share one slot', () => {
    let d = docWith([], [seg(0, 0, 0.1, 0)]);
    d = run(d, addLayerCommand(d, 'Frame').command).doc; // Layer 1 + Frame
    d = run(d, addLayerCommand(d, 'Option A').command).doc;
    d = run(d, addLayerCommand(d, 'Option B').command).doc;
    const [l1, frame, a, b] = d.layers!;
    d = run(d, updateLayerCommand(d, frame!.id, { thickness: 0.006 })).doc;
    d = run(d, updateLayerCommand(d, a!.id, { alternative: true, thickness: 0.004 })).doc;
    d = run(d, updateLayerCommand(d, b!.id, { alternative: true })).doc;
    const z = planes(d);
    const mm = (id: string) => [z.get(id)!.z0 * 1000, z.get(id)!.z1 * 1000].map((v) => +v.toFixed(6));
    expect(mm(l1!.id)).toEqual([0, 3]);
    expect(mm(frame!.id)).toEqual([3, 9]);
    expect(mm(a!.id)).toEqual([9, 13]);
    expect(mm(b!.id)).toEqual([9, 12]);
  });

  it('parts on planes that do not meet: no clearance to keep, and gears refuse to mesh', () => {
    const g1 = circle(0, 0, 0.02);
    const g2 = circle(0.03, 0, 0.01);
    let d = docWith([], [g1, g2]);
    d = run(d, addLayerCommand(d).command).doc;
    const [, top] = d.layers!;
    d = run(d, moveToLayerCommand(d, [g2.id], top!.id)).doc;
    const A = makePartCommand(d, [g1.id])!;
    d = run(d, A.command).doc;
    const B = makePartCommand(d, [g2.id])!;
    d = run(d, B.command).doc;
    expect(samePlane(d, A.bodyId, B.bodyId)).toBe(false);
    expect(() => gearJointCommand(d, { circleA: g1.id, circleB: g2.id })).toThrow(/planes that don't meet/);
    const m: Measurement = {
      kind: 'clearance',
      id: ulid(),
      name: 'Gap',
      bodyA: A.bodyId,
      bodyB: B.bodyId,
      strokeTolerance: 1e-4,
    };
    const e = evaluateMeasurement(d, m);
    expect(e).toMatchObject({
      broken: false,
      scalar: null,
      reason: 'on different planes: they pass over each other',
    });
  });

  it('a gear welded on another gear’s shaft turns on its axle (no second axle): a compound gear train', () => {
    // Gear A (r 20) meshes B (r 10) on layer 1; C (r 20) on layer 2 shares B's shaft; C meshes D (r 10) on layer 2.
    const [ga, gb, gc, gd] = [
      circle(0, 0, 0.02),
      circle(0.03, 0, 0.01),
      circle(0.03, 0, 0.02),
      circle(0.06, 0, 0.01),
    ];
    let d = docWith([], [ga, gb, gc, gd]);
    d = run(d, addLayerCommand(d).command).doc;
    const [, top] = d.layers!;
    d = run(d, moveToLayerCommand(d, [gc.id, gd.id], top!.id)).doc;
    const ids: string[] = [];
    for (const g of [ga, gb, gc, gd]) {
      const P = makePartCommand(d, [g.id])!;
      d = run(d, P.command).doc;
      ids.push(P.bodyId);
    }
    d = run(d, gearJointCommand(d, { circleA: ga.id, circleB: gb.id }).command).doc;
    d = run(
      d,
      pinJointCommand(d, { kind: 'fixed', a: ids[1]!, b: ids[2]!, at: { x: 0.03, y: 0 } }).command,
    ).doc;
    d = run(d, gearJointCommand(d, { circleA: gc.id, circleB: gd.id }).command).doc;
    const axles = d.model.joints.filter((j) => j.kind === 'revolute');
    // A, B and D have axles; C turns with B (welded), so it gets none.
    expect(axles.map((j) => ids.indexOf(j.bodyB)).sort()).toEqual([0, 1, 3]);
    expect(planeConflicts(d)).toEqual([]);
  });
});

describe('a part is on one layer', () => {
  /** A gear drawn with the Circle tool on Layer 1 and loose ink on Layer 2. */
  const setup = () => {
    const gear = circle(0, 0, 0.02);
    const ink = stroke([
      [0, 0],
      [0.01, 0],
    ]);
    let d = docWith([ink], [gear]);
    const L = addLayerCommand(d);
    d = applyCommand(d, L.command).doc;
    d = applyCommand(d, moveToLayerCommand(d, [ink.id], L.id)!).doc;
    return { d, gear, ink, one: d.layers![0]!.id, two: L.id };
  };

  it('ink added from another layer comes to the part’s layer, not the part to its', () => {
    const s = setup();
    const P = makePartCommand(s.d, [s.gear.id])!;
    const d = applyCommand(s.d, P.command).doc;
    expect(bodyLayer(d, P.bodyId)!.id).toBe(s.one);
    const r = applyCommand(d, addToPartCommand(d, P.bodyId, [s.ink.id])!);
    expectValid(r.doc);
    expect(bodyLayer(r.doc, P.bodyId)!.id).toBe(s.one);
    expect(r.doc.sketch.strokes[0]).toMatchObject({ layerId: s.one, ownerBodyId: P.bodyId });
    expect(applyCommand(r.doc, r.inverse).doc.sketch).toEqual(d.sketch);
  });

  it('making a part of items on two layers puts them on one', () => {
    const s = setup();
    const P = makePartCommand(s.d, [s.gear.id, s.ink.id])!;
    const d = applyCommand(s.d, P.command).doc;
    const on = [...d.sketch.strokes, ...d.sketch.primitives].map((x) => x.layerId);
    expect(new Set(on)).toEqual(new Set([bodyLayer(d, P.bodyId)!.id]));
  });

  it('without layers nothing is given one', () => {
    const [a, b] = [circle(0, 0, 0.02), circle(0.1, 0, 0.02)];
    let d = docWith([], [a, b]);
    const P = makePartCommand(d, [a.id])!;
    d = applyCommand(d, P.command).doc;
    d = applyCommand(d, addToPartCommand(d, P.bodyId, [b.id])!).doc;
    for (const p of d.sketch.primitives) expect(p).not.toHaveProperty('layerId');
  });
});
