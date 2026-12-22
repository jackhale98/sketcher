import { describe, expect, it } from 'vitest';
import type { Primitive, ProjectDocument } from '@mechsketch/schema';
import { makePartCommand } from '../src/bodies.ts';
import { calibrationParts, calibrationReference } from '../src/calibration.ts';
import { applyCommand } from '../src/commands.ts';
import { bodyPointToWorld, scaleView, screenToWorld, worldToScreen } from '../src/coords.ts';
import { History } from '../src/history.ts';
import { ulid } from '../src/ids.ts';
import { curvedSlotJointCommand, pinJointCommand, slotJointCommand } from '../src/joints.ts';
import { buildPath } from '../src/path.ts';
import { setOriginCommand } from '../src/sheet.ts';
import { docWith, expectValid, seg, stroke, VIEW } from './helpers.ts';

describe('calibration', () => {
  it('scales all content so the reference has the real length, about its start', () => {
    const ref = seg(0.01, 0.02, 0.07, 0.02); // 60 mm nominal
    const other = seg(0.01, 0.02, 0.01, 0.05); // 30 mm nominal, starts at the origin
    const s = stroke([
      [0.02, 0.02],
      [0.04, 0.03],
    ]);
    const d0 = docWith([s], [ref, other]);
    const r = applyCommand(d0, {
      type: 'calibrate',
      referenceId: ref.id,
      realLength: 0.03,
      appliedAt: d0.createdAt,
    });
    expectValid(r.doc);
    const k = 0.5;
    const [r1, o1] = r.doc.sketch.primitives as [typeof ref & { start: { x: number } }, typeof other];
    expect(calibrationReference(r.doc, ref.id)!.length).toBeCloseTo(0.03, 12);
    expect(r1).toMatchObject({ start: { x: 0.01, y: 0.02 } });
    expect((o1 as { end: { y: number } }).end.y).toBeCloseTo(0.02 + 0.03 * k, 12);
    expect(r.doc.sketch.strokes[0]!.samples[0]).toBeCloseTo(0.01 + 0.01 * k, 12);
    expect(r.doc.sketch.strokes[0]!.style.width).toBeCloseTo(s.style.width * k, 15);
    expect(r.doc.scale).toMatchObject({
      status: 'calibrated',
      calibration: { referenceIds: [ref.id], realLength: 0.03 },
    });
    expect(r.doc.scale.nominalMetresPerCssPx).toBeCloseTo(d0.scale.nominalMetresPerCssPx * k, 15);
    expect(r.viewHint).toEqual({ origin: { x: 0.01, y: 0.02 }, factor: expect.closeTo(k, 12) });
  });

  it('preserves typed lengths (direction kept, start scaled)', () => {
    const ref = seg(0, 0, 0.06, 0);
    const typed = seg(0.02, 0.01, 0.02, 0.05, { typedLength: 0.04 } as never);
    const d = applyCommand(docWith([], [ref, typed]), {
      type: 'calibrate',
      referenceId: ref.id,
      realLength: 0.12,
      appliedAt: '2026-12-14T00:00:00.000Z',
    }).doc;
    const t = d.sketch.primitives[1] as { start: { x: number; y: number }; end: { x: number; y: number } };
    expect(t.start).toEqual({ x: 0.04, y: 0.02 });
    expect(Math.hypot(t.end.x - t.start.x, t.end.y - t.start.y)).toBeCloseTo(0.04, 12);
    expect(t.end.x).toBeCloseTo(0.04, 12);
  });

  it('accepts a freehand stroke chord as the reference', () => {
    const s = stroke([
      [0, 0],
      [0.01, 0.004],
      [0.04, 0],
    ]);
    const d = applyCommand(docWith([s]), {
      type: 'calibrate',
      referenceId: s.id,
      realLength: 0.02,
      appliedAt: '2026-12-14T00:00:00.000Z',
    }).doc;
    expect(calibrationReference(d, s.id)!.length).toBeCloseTo(0.02, 12);
  });

  it('rejects unusable references and lengths', () => {
    const d = docWith(
      [stroke([[0, 0]])],
      [{ kind: 'circle', id: '01JFM8Q7ZX0000000000000001', center: { x: 0, y: 0 }, radius: 1 }],
    );
    expect(() => calibrationParts(d, d.sketch.strokes[0]!.id, 0.01, '')).toThrow(/reference/);
    expect(() => calibrationParts(d, '01JFM8Q7ZX0000000000000001', 0.01, '')).toThrow(/reference/);
    const ref = seg(0, 0, 1, 0);
    expect(() => calibrationParts(docWith([], [ref]), ref.id, 0, '')).toThrow(/positive/);
    expect(() => calibrationParts(docWith([], [ref]), ref.id, Number.NaN, '')).toThrow(/positive/);
  });

  it('undo restores content and scale exactly; the view hint keeps screen positions', () => {
    const ref = seg(0.01, 0.02, 0.07, 0.02);
    const d0 = docWith([], [ref]);
    const h = new History(d0);
    const fwd = h.execute(
      { type: 'calibrate', referenceId: ref.id, realLength: 0.015, appliedAt: d0.createdAt },
      'Set scale',
    );
    const view = { ...VIEW, metresPerCssPx: d0.scale.nominalMetresPerCssPx };
    const before = worldToScreen(view, 0.07, 0.02);
    const v1 = scaleView(view, fwd.viewHint!.origin, fwd.viewHint!.factor);
    const p = fwd.doc.sketch.primitives[0] as { end: { x: number; y: number } };
    const after = worldToScreen(v1, p.end.x, p.end.y);
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
    expect(v1.metresPerCssPx).toBeCloseTo(fwd.doc.scale.nominalMetresPerCssPx, 15);
    const back = h.undo()!;
    expect(back.doc.sketch).toEqual(d0.sketch);
    expect(back.doc.scale).toEqual(d0.scale);
    const v2 = scaleView(v1, back.viewHint!.origin, back.viewHint!.factor);
    const w = screenToWorld(v2, before.x, before.y);
    expect(w.x).toBeCloseTo(0.07, 12);
  });
});

describe('what is attached to a line with a typed length', () => {
  const cal = (d: ProjectDocument, id: string, realLength: number) => {
    const r = applyCommand(d, { type: 'calibrate', referenceId: id, realLength, appliedAt: d.createdAt });
    expectValid(r.doc);
    expect(applyCommand(r.doc, r.inverse).doc).toEqual({ ...d, modifiedAt: expect.any(String) });
    return r.doc;
  };
  const line = (d: ProjectDocument, id: string) => {
    const p = d.sketch.primitives.find((x) => x.id === id)!;
    if (p.kind !== 'segment') throw new Error();
    return p;
  };

  it.each([2, 0.5])('pins at its ends and along it stay on it (scale × %s)', (k) => {
    const ref = seg(0, 0.1, 0.06, 0.1);
    const arm = seg(0, 0, 0.03, 0, { typedLength: 0.03 } as never);
    let d = docWith([], [ref, arm]);
    const P = makePartCommand(d, [arm.id])!;
    d = applyCommand(d, P.command).doc;
    const g = d.model.groundBodyId;
    for (const x of [0, 0.015, 0.03])
      d = applyCommand(
        d,
        pinJointCommand(d, { kind: 'revolute', a: g, b: P.bodyId, at: { x, y: 0 } }).command,
      ).doc;
    d = cal(d, ref.id, 0.06 * k);
    const a = line(d, arm.id);
    expect(Math.hypot(a.end.x - a.start.x, a.end.y - a.start.y)).toBeCloseTo(0.03, 12);
    const body = d.model.bodies.find((b) => b.id === P.bodyId)!;
    [0, 0.5, 1].forEach((t, i) => {
      expect(body.referencePoints[i]!.x).toBeCloseTo(a.start.x + t * (a.end.x - a.start.x), 12);
      expect(body.referencePoints[i]!.y).toBeCloseTo(a.start.y, 12);
    });
  });

  it('a slot on the ground keeps its ends on its line, also after Set origin', () => {
    const ref = seg(0, 0.1, 0.06, 0.1);
    const slot = seg(0.02, 0, 0.07, 0, { typedLength: 0.05 } as never);
    const rod = seg(0.04, 0, 0.04, 0.05);
    let d = docWith([], [ref, slot, rod]);
    d = applyCommand(d, setOriginCommand(d, { x: 0.3, y: -0.2 })!).doc;
    const P = makePartCommand(d, [rod.id])!;
    d = applyCommand(d, P.command).doc;
    d = applyCommand(
      d,
      slotJointCommand(d, { pinBody: P.bodyId, at: { x: -0.26, y: 0.2 }, slotId: slot.id } as never).command,
    ).doc;
    d = cal(d, ref.id, 0.18);
    const j = d.model.joints.at(-1)!;
    if (j.kind !== 'pinInSlot') throw new Error();
    const ground = d.model.bodies.find((b) => b.id === d.model.groundBodyId)!;
    const at = (id: string) => {
      const r = ground.referencePoints.find((x) => x.id === id)!;
      return bodyPointToWorld(ground.pose, r.x, r.y);
    };
    const s = line(d, slot.id);
    for (const [id, end] of [
      [j.slotStart, s.start],
      [j.slotEnd, s.end],
    ] as const) {
      expect(at(id).x).toBeCloseTo(end.x, 12);
      expect(at(id).y).toBeCloseTo(end.y, 12);
    }
  });

  /** A rod whose tip rides the given ground path. */
  const onPath = (path: Primitive[], tip: { x: number; y: number }) => {
    const ref = seg(0, 0.5, 0.06, 0.5);
    const rod = seg(tip.x, tip.y, tip.x, tip.y - 0.05);
    let d = docWith([], [ref, ...path, rod]);
    const P = makePartCommand(d, [rod.id])!;
    d = applyCommand(d, P.command).doc;
    const j = curvedSlotJointCommand(d, {
      pinBody: P.bodyId,
      at: tip,
      path: { primitiveIds: path.map((p) => p.id) as [string, ...string[]] },
    });
    d = applyCommand(d, j.command).doc;
    const built = (x: ProjectDocument) => {
      const joint = x.model.joints.find((q) => q.id === j.jointId)!;
      if (joint.kind !== 'pinOnPath') throw new Error();
      return buildPath(x, joint.path, joint.bodyA);
    };
    return { d, ref, built };
  };
  const arc = (x: number, y: number, r: number, startAngle: number, sweepAngle: number): Primitive => ({
    kind: 'arc',
    id: ulid(),
    center: { x, y },
    radius: r,
    startAngle,
    sweepAngle,
  });

  it.each([2, 0.5, 3.7])('an open path stays joined and as smooth as it was (scale × %s)', (k) => {
    const path = [
      seg(0, 0, 0.03, 0, { typedLength: 0.03 } as never),
      arc(0.03, 0.01, 0.01, -Math.PI / 2, Math.PI / 2),
      seg(0.04, 0.05, 0.04, 0.01, { typedLength: 0.04 } as never), // drawn the other way
      seg(0.04, 0.05, 0.08, 0.09),
    ];
    const { d, ref, built } = onPath(path, { x: 0.01, y: 0 });
    const before = built(d);
    const after = built(cal(d, ref.id, 0.06 * k));
    expect(after.closed).toBe(false);
    expect(after.maxCorner).toBeCloseTo(before.maxCorner, 9);
    // Typed 30 + 40 mm as typed; the arc and the last line scaled.
    const free = before.length - 0.07;
    expect(after.length).toBeCloseTo(0.07 + free * k, 9);
  });

  it('a slot-shaped loop closes by itself; a triangle by its untyped side', () => {
    const typed = { typedLength: 0.04 } as never;
    const loop = [
      seg(0, 0, 0.04, 0, typed),
      arc(0.04, 0.01, 0.01, -Math.PI / 2, Math.PI),
      seg(0.04, 0.02, 0, 0.02, typed),
      arc(0, 0.01, 0.01, Math.PI / 2, Math.PI),
    ];
    const A = onPath(loop, { x: 0.01, y: 0 });
    const a = A.built(cal(A.d, A.ref.id, 0.12));
    expect(a.closed).toBe(true);
    expect(a.maxCorner).toBeCloseTo(0, 6);
    expect(a.length).toBeCloseTo(0.08 + 2 * Math.PI * 0.02, 9);

    const tri = [seg(0, 0, 0.04, 0, typed), seg(0.04, 0, 0, 0.03), seg(0, 0.03, 0, 0)];
    const B = onPath(tri, { x: 0.01, y: 0 });
    const doc = cal(B.d, B.ref.id, 0.12);
    expect(B.built(doc).closed).toBe(true);
    const t = line(doc, tri[0]!.id);
    expect(t.end.x - t.start.x).toBeCloseTo(0.04, 12);
  });
});
