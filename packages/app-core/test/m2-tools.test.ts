import { describe, expect, it } from 'vitest';
import { makePartCommand } from '../src/bodies.ts';
import { applyCommand } from '../src/commands.ts';
import { evaluateMeasurement } from '../src/measure.ts';
import { DEFAULT_SNAP } from '../src/snapping.ts';
import { MeasureTool, PickTool, createTool, partHandles } from '../src/tools.ts';
import { at, docWith, expectValid, fakeCtx, seg } from './helpers.ts';

function withPart() {
  const a = seg(0, 0, 0.04, 0);
  const b = seg(0, 0.03, 0.04, 0.03);
  const d0 = docWith([], [a, b]);
  const mk = makePartCommand(d0, [a.id])!;
  return { d: applyCommand(d0, mk.command).doc, a, b, part: mk.bodyId };
}

describe('select tool with parts', () => {
  it('tap on part geometry selects the part; drag moves it as one undo step', () => {
    const { d, part } = withPart();
    const ctx = fakeCtx(d);
    const t = createTool('select');
    t.down(ctx, at(0.02, 0.0002));
    t.up(ctx, at(0.02, 0.0002), 'up');
    expect(ctx.selected).toEqual([part]);
    t.down(ctx, at(0.02, 0.0002, { x: 580 }));
    t.move(ctx, [at(0.025, 0.0102, { x: 600, y: 359 })]);
    expect(t.posePreview?.bodyId).toBe(part);
    expect(t.readout).toMatchObject({
      kind: 'move',
      dx: expect.closeTo(0.005, 12),
      dy: expect.closeTo(0.01, 12),
    });
    t.up(ctx, at(0.025, 0.0102), 'up');
    expect(ctx.commits.map((c) => c.label)).toEqual(['Move part']);
    const body = ctx.doc.model.bodies.find((x) => x.id === part)!;
    expect(body.pose.x).toBeCloseTo(0.025, 12);
    expectValid(ctx.doc);
  });

  it('rotate handle rotates about the pivot with angle snapping', () => {
    const { d, part } = withPart();
    const ctx = fakeCtx(d);
    ctx.select([part], 'replace');
    const h = partHandles(ctx, part)!;
    const t = createTool('select');
    t.down(ctx, at(h.rotate.x, h.rotate.y));
    // Drag to the left of the pivot at roughly 92° → snaps to 90°
    const r = Math.hypot(h.rotate.x - h.pivot.x, h.rotate.y - h.pivot.y);
    const a = Math.atan2(h.rotate.y - h.pivot.y, h.rotate.x - h.pivot.x) + (92 * Math.PI) / 180;
    t.move(ctx, [at(h.pivot.x + r * Math.cos(a), h.pivot.y + r * Math.sin(a), { x: 0, y: 0 })]);
    t.up(ctx, null, 'up');
    expect(ctx.commits[0]!.label).toBe('Rotate part');
    expect(ctx.doc.model.bodies.find((x) => x.id === part)!.pose.theta).toBeCloseTo(Math.PI / 2, 12);
  });

  it('box selection selects whole parts', () => {
    const { d, part, b } = withPart();
    const ctx = fakeCtx(d);
    const t = createTool('select');
    t.down(ctx, at(-0.01, -0.01));
    t.move(ctx, [at(0.05, 0.05, { x: 900, y: 100 })]);
    t.up(ctx, at(0.05, 0.05), 'up');
    expect(new Set(ctx.selected)).toEqual(new Set([part, b.id]));
  });
});

describe('measure tool', () => {
  it('distance between snapped endpoints; follows the part when it moves', () => {
    const { d, a, b, part } = withPart();
    const ctx = fakeCtx(d);
    const t = new MeasureTool('distance');
    expect(t.prompt).toBe('Tap the first point');
    t.up(ctx, at(0.0401, 0.0001), 'up');
    expect(t.prompt).toBe('Tap the second point, or a line');
    t.up(ctx, at(0.0401, 0.0301), 'up');
    expect(ctx.doc.measurements).toHaveLength(1);
    const m = ctx.doc.measurements[0]!;
    expect(m).toMatchObject({
      kind: 'distance',
      name: 'Distance 1',
      from: { kind: 'primitivePoint', primitiveId: a.id, role: 'end' },
      to: { kind: 'primitivePoint', primitiveId: b.id, role: 'end' },
    });
    expect(evaluateMeasurement(ctx.doc, m).scalar).toBeCloseTo(0.03, 12);
    expect(ctx.selected).toEqual([m.id]);
    const body = ctx.doc.model.bodies.find((x) => x.id === part)!;
    ctx.commit(
      { type: 'replace', items: { bodies: [{ ...body, pose: { ...body.pose, y: body.pose.y - 0.01 } }] } },
      'Move',
    );
    expect(evaluateMeasurement(ctx.doc, m).scalar).toBeCloseTo(0.04, 12);
    expectValid(ctx.doc);
  });

  it('a tap on a part away from key points pins a new reference point on the part', () => {
    const { d, part } = withPart();
    const ctx = fakeCtx(d, { ...DEFAULT_SNAP, radiusPx: 4 });
    const t = new MeasureTool('position');
    t.up(ctx, at(0.013, 0.0001), 'up');
    const m = ctx.doc.measurements[0]!;
    expect(m).toMatchObject({ kind: 'position', point: { kind: 'bodyPoint', bodyId: part } });
    expect(ctx.doc.model.bodies.find((x) => x.id === part)!.referencePoints).toHaveLength(1);
    expectValid(ctx.doc);
  });

  it('angle between two lines; clearance between parts; non-part taps are refused', () => {
    const { d, a, b } = withPart();
    const ctx = fakeCtx(d);
    const ang = new MeasureTool('angle');
    ang.up(ctx, at(0.02, 0.0002), 'up');
    ang.up(ctx, at(0.02, 0.0302), 'up');
    expect(ctx.doc.measurements[0]).toMatchObject({
      kind: 'angle',
      between: { lineA: { primitiveId: a.id }, lineB: { primitiveId: b.id } },
    });
    const cl = new MeasureTool('clearance');
    cl.up(ctx, at(0.02, 0.0302), 'up'); // b is loose geometry
    expect(cl.prompt).toMatch(/part/);
    const mk = makePartCommand(ctx.doc, [b.id])!;
    ctx.commit(mk.command, 'Make part');
    cl.up(ctx, at(0.02, 0.0002), 'up');
    cl.up(ctx, at(0.02, 0.0302), 'up');
    const m = ctx.doc.measurements[1]!;
    expect(m.kind).toBe('clearance');
    expect(evaluateMeasurement(ctx.doc, m).scalar).toBeCloseTo(0.03, 12);
    expectValid(ctx.doc);
  });

  it('reattach replaces the references and keeps name and target', () => {
    const { d, b } = withPart();
    const ctx = fakeCtx(d);
    new MeasureTool('position').up(ctx, at(0.0401, 0.0001), 'up');
    const m0 = ctx.doc.measurements[0]!;
    ctx.commit(
      { type: 'replace', items: { measurements: [{ ...m0, name: 'Hole', target: { op: '>=', value: 0 } }] } },
      'Edit',
    );
    const t = new MeasureTool('position', m0.id);
    t.up(ctx, at(0.0001, 0.0301), 'up');
    expect(ctx.doc.measurements).toHaveLength(1);
    expect(ctx.doc.measurements[0]).toMatchObject({
      id: m0.id,
      name: 'Hole',
      target: { op: '>=' },
      point: { primitiveId: b.id, role: 'start' },
    });
  });
});

describe('pick tool', () => {
  it('collects snapped points and calls back', () => {
    const { d } = withPart();
    const ctx = fakeCtx(d);
    let got: unknown = null;
    const t = new PickTool(['First', 'Second'], (pts) => (got = pts));
    t.up(ctx, at(0.0401, 0.0001), 'up');
    expect(t.prompt).toBe('Second');
    t.up(ctx, at(0.1, 0.1), 'up');
    expect(got).toEqual([
      { x: 0.04, y: 0 },
      { x: 0.1, y: 0.1 },
    ]);
  });
});
