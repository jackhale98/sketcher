import { describe, expect, it } from 'vitest';
import { calibrationParts, calibrationReference } from '../src/calibration.ts';
import { applyCommand } from '../src/commands.ts';
import { scaleView, screenToWorld, worldToScreen } from '../src/coords.ts';
import { History } from '../src/history.ts';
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
