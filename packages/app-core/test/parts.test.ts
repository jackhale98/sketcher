import { describe, expect, it } from 'vitest';
import {
  addToPartCommand,
  deletionClosure,
  partsLeftEmpty,
  dissolvePartCommand,
  makePartCommand,
  partBox,
  rotatePoseAbout,
  setPoseCommand,
  worldEntity,
} from '../src/bodies.ts';
import { applyCommand } from '../src/commands.ts';
import { History } from '../src/history.ts';
import { SceneIndex, hitTest } from '../src/spatial.ts';
import { createSweepCommand } from '../src/study.ts';
import { docWith, expectValid, seg, stroke } from './helpers.ts';

describe('parts', () => {
  it('groups loose geometry into a part with local coordinates; world positions are unchanged', () => {
    const a = seg(0.01, 0.01, 0.05, 0.01);
    const s = stroke([
      [0.02, 0.03],
      [0.04, 0.03],
    ]);
    const d0 = docWith([s], [a]);
    const mk = makePartCommand(d0, [a.id, s.id])!;
    const d1 = applyCommand(d0, mk.command).doc;
    expectValid(d1);
    const body = d1.model.bodies.find((b) => b.id === mk.bodyId)!;
    expect(body.name).toBe('Part 1');
    expect(body.pose).toEqual({ x: expect.closeTo(0.03, 12), y: expect.closeTo(0.020125, 12), theta: 0 }); // box includes half the 0.5 mm ink width
    const a1 = d1.sketch.primitives[0]!;
    expect(a1.ownerBodyId).toBe(mk.bodyId);
    const w = worldEntity(d1, { kind: 'primitive', value: a1 }).value as typeof a;
    expect((w as { start: { x: number } }).start.x).toBeCloseTo(0.01, 12);
  });

  it('adds loose ink to an existing part, in place, as one undoable step', () => {
    const a = seg(0, 0, 0.04, 0);
    const s = stroke([
      [0.01, 0.02],
      [0.03, 0.02],
    ]);
    const d0 = docWith([s], [a]);
    const mk = makePartCommand(d0, [a.id])!;
    let d = applyCommand(d0, mk.command).doc;
    d = applyCommand(d, setPoseCommand(d, mk.bodyId, { x: 0.05, y: 0.01, theta: Math.PI / 2 })!).doc;
    const add = addToPartCommand(d, mk.bodyId, [s.id, a.id])!;
    const h = new History(d);
    h.execute(add, 'Add to part');
    const d1 = h.doc;
    expectValid(d1);
    const s1 = d1.sketch.strokes[0]!;
    expect(s1.ownerBodyId).toBe(mk.bodyId);
    const w = worldEntity(d1, { kind: 'stroke', value: s1 }).value as typeof s;
    expect(w.samples[0]).toBeCloseTo(0.01, 12);
    expect(w.samples[1]).toBeCloseTo(0.02, 12);
    expect(d1.model.bodies).toHaveLength(2);
    h.undo();
    expect(h.doc.sketch.strokes[0]!.ownerBodyId).toBeUndefined();
    expect(addToPartCommand(d1, mk.bodyId, [s.id])).toBeNull();
    expect(addToPartCommand(d, d.model.groundBodyId, [s.id])).toBeNull();
  });

  it('moving a part is one pose change; index and hit testing follow', () => {
    const a = seg(0, 0, 0.04, 0);
    const d0 = docWith([], [a]);
    const mk = makePartCommand(d0, [a.id])!;
    const d1 = applyCommand(d0, mk.command).doc;
    const body = d1.model.bodies.find((b) => b.id === mk.bodyId)!;
    const d2 = applyCommand(
      d1,
      setPoseCommand(d1, mk.bodyId, rotatePoseAbout(body.pose, { x: 0.02, y: 0 }, Math.PI / 2))!,
    ).doc;
    const box = partBox(d2, mk.bodyId);
    expect(box.minX).toBeCloseTo(0.02, 12);
    expect(box.minY).toBeCloseTo(-0.02, 12);
    expect(box.maxY).toBeCloseTo(0.02, 12);
    const idx = new SceneIndex();
    idx.sync(d1);
    idx.sync(d2);
    expect(hitTest(idx, { x: 0.0201, y: 0.015 }, 0.001)).toBe(a.id);
    expect(idx.owner(a.id)).toBe(mk.bodyId);
    expectValid(d2);
  });

  it('dissolving a part returns geometry to world coordinates and removes its sweeps', () => {
    const a = seg(0, 0, 0.04, 0);
    const d0 = docWith([], [a]);
    const mk = makePartCommand(d0, [a.id])!;
    let d = applyCommand(d0, mk.command).doc;
    d = applyCommand(d, setPoseCommand(d, mk.bodyId, { x: 0.12, y: 0.0, theta: 0 })!).doc;
    d = applyCommand(
      d,
      createSweepCommand(d, { bodyId: mk.bodyId, kind: 'slide', from: 0, to: 0.01, steps: 4 }).command,
    ).doc;
    const dis = applyCommand(d, dissolvePartCommand(d, mk.bodyId)!).doc;
    expectValid(dis);
    const p = dis.sketch.primitives[0] as { start: { x: number }; ownerBodyId?: string };
    expect(p.ownerBodyId).toBeUndefined();
    expect(p.start.x).toBeCloseTo(0.1, 12);
    expect(dis.model.bodies).toHaveLength(1);
    expect(dis.model.joints).toHaveLength(0);
    expect(dis.model.drivers).toHaveLength(0);
    expect(dis.studies).toHaveLength(0);
  });

  it('deleting a part takes its geometry, joints, drivers and studies; undo restores all', () => {
    const a = seg(0, 0, 0.04, 0);
    const keep = seg(0, 0.1, 0.04, 0.1);
    const d0 = docWith([], [a, keep]);
    const h = new History(d0);
    const mk = makePartCommand(d0, [a.id])!;
    h.execute(mk.command, 'Make part');
    h.execute(
      createSweepCommand(h.doc, { bodyId: mk.bodyId, kind: 'rotate', from: 0, to: 1, steps: 4 }).command,
      'Sweep',
    );
    const before = h.doc;
    const ids = deletionClosure(h.doc, [mk.bodyId]);
    expect(ids.has(a.id)).toBe(true);
    expect(ids.has(keep.id)).toBe(false);
    h.execute({ type: 'remove', ids: [...ids] }, 'Delete part');
    expect(h.doc.model.joints).toHaveLength(0);
    expect(h.doc.studies).toHaveLength(0);
    expectValid(h.doc);
    expect(h.undo()!.doc).toEqual({ ...before, modifiedAt: expect.any(String) });
  });

  it('never removes the ground body', () => {
    const d = docWith();
    expect(() => applyCommand(d, { type: 'remove', ids: [d.model.groundBodyId] })).toThrow(/ground/);
    expect(deletionClosure(d, [d.model.groundBodyId]).size).toBe(0);
  });

  it('owned strokes transform to world for the index', () => {
    const s = stroke([
      [0.1, 0.1],
      [0.11, 0.1],
    ]);
    const d0 = docWith([s]);
    const mk = makePartCommand(d0, [s.id])!;
    const d1 = applyCommand(d0, mk.command).doc;
    const idx = new SceneIndex();
    idx.sync(d1);
    expect(hitTest(idx, { x: 0.105, y: 0.1 }, 0.001)).toBe(s.id);
  });
});

describe('erasing a part’s last ink (owner feedback, G3)', () => {
  it('takes the part and its joints with it; partly erased parts stay; undo restores all', () => {
    const a = seg(0, 0, 0.05, 0);
    const b = seg(0.05, 0, 0.05, 0.03);
    const c = seg(0.05, 0.03, 0.05, 0.06);
    let d = docWith([], [a, b, c]);
    const pa = makePartCommand(d, [a.id])!;
    d = applyCommand(d, pa.command).doc;
    const pb = makePartCommand(d, [b.id, c.id])!;
    d = applyCommand(d, pb.command).doc;
    const j = {
      kind: 'revolute' as const,
      id: 'J1',
      bodyA: pa.bodyId,
      bodyB: pb.bodyId,
      purpose: 'mechanism' as const,
      pointA: 'pA',
      pointB: 'pB',
    };
    d = {
      ...d,
      model: {
        ...d.model,
        bodies: d.model.bodies.map((x) =>
          x.id === pa.bodyId
            ? { ...x, referencePoints: [{ id: 'pA', x: 0.025, y: 0 }] }
            : x.id === pb.bodyId
              ? { ...x, referencePoints: [{ id: 'pB', x: 0, y: -0.03 }] }
              : x,
        ) as typeof d.model.bodies,
        joints: [j],
      },
    };
    expect(deletionClosure(d, [b.id]).has(pb.bodyId)).toBe(false); // c is still drawn
    const all = deletionClosure(d, [b.id, c.id]);
    expect(all.has(pb.bodyId)).toBe(true);
    expect(all.has('J1')).toBe(true);
    expect(deletionClosure(d, [a.id])).toEqual(new Set([a.id, pa.bodyId, 'J1']));
    expect(partsLeftEmpty(d)).toEqual([]);
    const h = new History(d);
    h.execute({ type: 'remove', ids: [...all] }, 'Erase');
    expect(h.doc.model.bodies.some((x) => x.id === pb.bodyId)).toBe(false);
    h.undo();
    expect(h.doc.model.joints).toHaveLength(1);
  });
});
