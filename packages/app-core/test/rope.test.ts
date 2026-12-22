import { describe, expect, it } from 'vitest';
import type { Primitive, ProjectDocument } from '@mechsketch/schema';
import { deletionClosure, makePartCommand } from '../src/bodies.ts';
import { calibrationParts } from '../src/calibration.ts';
import { applyCommand, type Command } from '../src/commands.ts';
import { drawingShapes } from '../src/export-drawing.ts';
import { ulid } from '../src/ids.ts';
import { sliderJointCommand } from '../src/joints.ts';
import { addLayerCommand, mechanismView, moveToLayerCommand, updateLayerCommand } from '../src/layers.ts';
import { buildSolverModel } from '../src/mechanism.ts';
import {
  freeRopeBodies,
  guideAlongRopeCommand,
  ropeCommand,
  ropeLengthNow,
  ropePull,
  ropeShape,
  sideFromTap,
  startDrumSide,
} from '../src/rope.ts';
import { setOriginCommand } from '../src/sheet.ts';
import { JointTool } from '../src/tools.ts';
import { at, docWith, expectValid, fakeCtx, stroke } from './helpers.ts';

/** A 2:1 tackle (mm → m): ceiling anchor (0,100), block pulley (10,40), ceiling pulley (30,100), hand (40,0). */
function tackle(): { doc: ProjectDocument; block: string; hand: string; jointId: string; circle: string } {
  const m = (v: number) => v / 1000;
  const blockC: Primitive = { kind: 'circle', id: ulid(), center: { x: m(10), y: m(40) }, radius: m(10) };
  const ceilC: Primitive = { kind: 'circle', id: ulid(), center: { x: m(30), y: m(100) }, radius: m(10) };
  const handL: Primitive = {
    kind: 'segment',
    id: ulid(),
    start: { x: m(40), y: 0 },
    end: { x: m(40), y: m(-10) },
  };
  const guide: Primitive = {
    kind: 'segment',
    id: ulid(),
    start: { x: m(40), y: m(-40) },
    end: { x: m(40), y: m(20) },
  };
  let doc = docWith([], [blockC, ceilC, handL, guide]);
  const run = (c: Command) => (doc = applyCommand(doc, c).doc);
  const B = makePartCommand(doc, [blockC.id])!;
  run(B.command);
  const H = makePartCommand(doc, [handL.id])!;
  run(H.command);
  run(sliderJointCommand(doc, { slider: H.bodyId, guideId: guide.id }).command);
  const g = doc.model.groundBodyId;
  const r = ropeCommand(doc, [
    { body: g, centre: { x: 0, y: m(100) }, radius: 0, side: 'ccw' },
    { body: B.bodyId, centre: { x: m(10), y: m(40) }, radius: m(10), side: 'ccw', primitiveId: blockC.id },
    { body: g, centre: { x: m(30), y: m(100) }, radius: m(10), side: 'cw', primitiveId: ceilC.id },
    { body: H.bodyId, centre: { x: m(40), y: 0 }, radius: 0, side: 'ccw' },
  ]);
  run(r.command);
  return { doc, block: B.bodyId, hand: H.bodyId, jointId: r.jointId, circle: blockC.id };
}

describe('rope geometry', () => {
  it('runs are tangent to the pulleys; length = runs + r·wrap', () => {
    const s = ropeShape([
      { centre: { x: 0, y: 0.1 }, radius: 0, sigma: 1, drum: false },
      { centre: { x: 0.01, y: 0.04 }, radius: 0.01, sigma: 1, drum: false },
      { centre: { x: 0.03, y: 0.1 }, radius: 0.01, sigma: -1, drum: false },
      { centre: { x: 0.04, y: 0 }, radius: 0, sigma: 1, drum: false },
    ])!;
    expect(s.length).toBeCloseTo(0.22 + 0.02 * Math.PI, 12);
    expect(s.runs[0]!.to.x).toBeCloseTo(0, 12); // down the block's left side
    expect(s.runs[1]!.from.x).toBeCloseTo(0.02, 12); // up its right side
    expect(s.runs[2]!.from.x).toBeCloseTo(0.04, 12); // down from the ceiling pulley's right
    expect(s.arcs.map((a) => a.sweep)).toEqual([expect.closeTo(Math.PI, 12), expect.closeTo(-Math.PI, 12)]);
    expect(
      ropeShape([
        { centre: { x: 0, y: 0 }, radius: 0, sigma: 1, drum: false },
        { centre: { x: 0.005, y: 0 }, radius: 0.01, sigma: 1, drum: false },
      ]),
    ).toBeNull();
  });

  it('the side is the one tapped; a start drum is left on the tapped side', () => {
    const above = { x: 0, y: 0.1 };
    const c = { x: 0.01, y: 0.04 };
    expect(sideFromTap(above, c, { x: 0, y: 0.04 })).toBe('ccw'); // down its left: under it, centre on the rope's left
    expect(sideFromTap(above, c, { x: 0.02, y: 0.04 })).toBe('cw');
    expect(startDrumSide({ x: 0, y: 0 }, { x: 0, y: 0.1 }, { x: 0.01, y: 0 })).toBe('ccw');
    expect(startDrumSide({ x: 0, y: 0 }, { x: 0, y: 0.1 }, { x: -0.01, y: 0 })).toBe('cw');
  });
});

describe('rope joints', () => {
  it('is stored valid with its drawn length, and solves as one rope equation over every part', () => {
    const t = tackle();
    expectValid(t.doc);
    const j = t.doc.model.joints.find((x) => x.id === t.jointId)!;
    expect(j.kind === 'rope' && j.length).toBeCloseTo(0.22 + 0.02 * Math.PI, 12);
    expect(ropeLengthNow(t.doc, j as Extract<typeof j, { kind: 'rope' }>)).toBeCloseTo(
      0.22 + 0.02 * Math.PI,
      12,
    );
    const b = buildSolverModel(t.doc);
    expect(b.issues).toEqual([]);
    expect(b.bodyIds.sort()).toEqual([t.block, t.hand].sort());
    expect(b.model.joints.find((x) => x.kind === 'rope')).toMatchObject({
      length: j.kind === 'rope' && j.length,
    });
  });

  it('refuses ropes that cannot be', () => {
    const t = tackle();
    const g = t.doc.model.groundBodyId;
    const at = (x: number, y: number) => ({ x, y });
    expect(() => ropeCommand(t.doc, [{ body: g, centre: at(0, 0), radius: 0, side: 'ccw' }])).toThrow(
      /start and an end/,
    );
    expect(() =>
      ropeCommand(t.doc, [
        { body: g, centre: at(0, 0), radius: 0, side: 'ccw' },
        { body: g, centre: at(0.1, 0), radius: 0, side: 'ccw' },
      ]),
    ).toThrow(/move nothing/);
    expect(() =>
      ropeCommand(t.doc, [
        { body: g, centre: at(0, 0), radius: 0, side: 'ccw' },
        { body: t.block, centre: at(0.05, 0), radius: 0.01, side: 'ccw', drum: true },
        { body: g, centre: at(0.1, 0), radius: 0, side: 'ccw' },
      ]),
    ).toThrow(/Only an end/);
  });

  it('a block only the rope holds is offered a guide along the pull; one undo step', () => {
    const t = tackle();
    expect(freeRopeBodies(t.doc, t.jointId)).toEqual([t.block]);
    const pull = ropePull(t.doc, t.jointId, t.block)!;
    expect(pull.dir.x).toBeCloseTo(0, 12);
    expect(pull.dir.y).toBeCloseTo(1, 12); // both runs pull it up
    const r = applyCommand(t.doc, guideAlongRopeCommand(t.doc, t.jointId, t.block).command);
    expectValid(r.doc);
    expect(freeRopeBodies(r.doc, t.jointId)).toEqual([]);
    expect(applyCommand(r.doc, r.inverse).doc.model.joints).toHaveLength(t.doc.model.joints.length);
  });

  it('goes with a pulley circle or a part it uses; a parked layer takes it out of the mechanism', () => {
    const t = tackle();
    expect(deletionClosure(t.doc, [t.circle]).has(t.jointId)).toBe(true);
    expect(deletionClosure(t.doc, [t.hand]).has(t.jointId)).toBe(true);
    let d = applyCommand(t.doc, addLayerCommand(t.doc).command).doc;
    const top = d.layers![1]!;
    d = applyCommand(d, moveToLayerCommand(d, [t.circle], top.id)!).doc;
    d = applyCommand(d, updateLayerCommand(d, top.id, { inMechanism: false })!).doc;
    expect(mechanismView(d).model.joints.some((j) => j.id === t.jointId)).toBe(false);
  });

  it('calibration scales it; the export draws its runs and wraps', () => {
    const t = tackle();
    const seg = t.doc.sketch.primitives.find((p) => p.kind === 'segment')!;
    const { parts } = calibrationParts(t.doc, seg.id, 0.02, '2026-12-15T00:00:00.000Z');
    const scaled = { ...t.doc, ...parts } as ProjectDocument;
    const j = scaled.model.joints.find((x) => x.id === t.jointId)!;
    expect(j.kind === 'rope' && j.length).toBeCloseTo(2 * (0.22 + 0.02 * Math.PI), 9);
    expect(ropeLengthNow(scaled, j as Extract<typeof j, { kind: 'rope' }>)).toBeCloseTo(
      2 * (0.22 + 0.02 * Math.PI),
      9,
    );
    const shapes = drawingShapes(t.doc);
    expect(
      shapes.filter((s) => s.kind === 'arc' && Math.abs(s.r - 0.01) < 1e-12).length,
    ).toBeGreaterThanOrEqual(2);
  });
});

describe('after Set origin', () => {
  it('the guide along the rope runs through the pulley it guides', () => {
    const t = tackle();
    const doc = applyCommand(t.doc, setOriginCommand(t.doc, { x: -0.1, y: 0.03 })!).doc;
    const line = (d: ProjectDocument) => {
      const r = applyCommand(d, guideAlongRopeCommand(d, t.jointId, t.block).command).doc;
      expectValid(r);
      const p = r.sketch.primitives.at(-1)!;
      if (p.kind !== 'segment') throw new Error();
      return p;
    };
    const [a, b] = [line(doc), line(t.doc)];
    for (const end of ['start', 'end'] as const) {
      expect(a[end].x - 0.1).toBeCloseTo(b[end].x, 12);
      expect(a[end].y + 0.03).toBeCloseTo(b[end].y, 12);
    }
  });

  it('a pulley taken from ink on the ground is where the ink is', () => {
    const ring = stroke(
      Array.from({ length: 61 }, (_, i): [number, number] => [
        0.05 + 0.02 * Math.cos((2 * Math.PI * i) / 60),
        0.02 * Math.sin((2 * Math.PI * i) / 60),
      ]),
    );
    let d = docWith([ring]);
    d = applyCommand(d, setOriginCommand(d, { x: 0.01, y: 0.03 })!).doc;
    const ctx = fakeCtx(d);
    const tool = new JointTool('rope');
    tool.up(ctx, at(0.06, -0.03), 'up');
    const stop = tool.ropeStops[0]!;
    expect(stop.centre.x).toBeCloseTo(0.04, 4);
    expect(stop.centre.y).toBeCloseTo(-0.03, 4);
  });
});
