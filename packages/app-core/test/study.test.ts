import { describe, expect, it } from 'vitest';
import type { Measurement } from '@mechsketch/schema';
import { makePartCommand } from '../src/bodies.ts';
import { applyCommand } from '../src/commands.ts';
import { CURVE_TOLERANCE } from '../src/clearance.ts';
import { ulid } from '../src/ids.ts';
import { createSweepCommand, evaluateStudy } from '../src/study.ts';
import { docWith, expectValid, seg } from './helpers.ts';

/** A fixed bar along y = 0.02 and a circle part of radius 5 mm at the origin. */
function fixture() {
  const bar = seg(-0.05, 0.02, 0.05, 0.02);
  const c = { kind: 'circle' as const, id: ulid(), center: { x: 0, y: 0 }, radius: 0.005 };
  let d = docWith([], [bar, c]);
  const P = makePartCommand(d, [bar.id], 'Bar')!;
  d = applyCommand(d, P.command).doc;
  const Q = makePartCommand(d, [c.id], 'Pin')!;
  d = applyCommand(d, Q.command).doc;
  const m: Measurement = {
    kind: 'clearance',
    id: ulid(),
    name: 'Pin to bar',
    bodyA: Q.bodyId,
    bodyB: P.bodyId,
    strokeTolerance: 1e-4,
    target: { op: '>=', value: 0.004 },
  };
  d = applyCommand(d, { type: 'add', measurements: [m] }).doc;
  return { d, bar: P.bodyId, pin: Q.bodyId, m };
}

describe('sweep studies', () => {
  it('slide sweep: clearance falls linearly; minimum and failures match the analytic answer', () => {
    const { d: d0, pin, m } = fixture();
    const { command, studyId } = createSweepCommand(d0, {
      bodyId: pin,
      kind: 'slide',
      axisAngle: Math.PI / 2,
      from: 0,
      to: 0.012,
      steps: 12,
    });
    const d = applyCommand(d0, command).doc;
    expectValid(d);
    expect(d.model.joints[0]).toMatchObject({ kind: 'prismatic', purpose: 'sweep' });
    const r = evaluateStudy(d, studyId);
    expect(r.message).toBeUndefined();
    expect(r.params).toHaveLength(13);
    const values = r.probes.get(m.id)!.map((e) => e.scalar!);
    // Pin top at 5 mm + travel; bar at 20 mm → clearance = 15 mm − travel
    values.forEach((v, i) => expect(Math.abs(v - (0.015 - i * 0.001))).toBeLessThanOrEqual(CURVE_TOLERANCE));
    expect(r.minClearance).toMatchObject({ index: 12, overlap: false });
    expect(Math.abs(r.minClearance!.value - 0.003)).toBeLessThanOrEqual(CURVE_TOLERANCE);
    // Target ≥ 4 mm fails at travel 12 mm (3 mm) only... and 11 mm gives exactly 4 mm (passes)
    expect(r.failures).toEqual([{ measurementId: m.id, indices: [12] }]);
  });

  it('slide past the bar reports overlap', () => {
    const { d: d0, pin } = fixture();
    const { command, studyId } = createSweepCommand(d0, {
      bodyId: pin,
      kind: 'slide',
      axisAngle: Math.PI / 2,
      from: 0,
      to: 0.03,
      steps: 6,
    });
    const r = evaluateStudy(applyCommand(d0, command).doc, studyId);
    expect(r.minClearance).toMatchObject({ value: 0, overlap: true });
  });

  it('rotate sweep about a centre moves the part on a circle', () => {
    const { d: d0, pin } = fixture();
    const { command, studyId } = createSweepCommand(d0, {
      bodyId: pin,
      kind: 'rotate',
      centre: { x: 0, y: -0.01 },
      from: 0,
      to: Math.PI,
      steps: 2,
    });
    const r = evaluateStudy(applyCommand(d0, command).doc, studyId);
    const mid = r.frames[1]!.get(pin)!;
    // Pin centre (0,0) rotated 90° about (0,−0.01) → (−0.01, −0.01)
    expect(mid.x).toBeCloseTo(-0.01, 12);
    expect(mid.y).toBeCloseTo(-0.01, 12);
    expect(mid.theta).toBeCloseTo(Math.PI / 2, 12);
    expect(r.frames[2]!.get(pin)!.y).toBeCloseTo(-0.02, 12);
  });

  it('refuses bad specs', () => {
    const { d, pin } = fixture();
    expect(() =>
      createSweepCommand(d, { bodyId: d.model.groundBodyId, kind: 'slide', from: 0, to: 1, steps: 2 }),
    ).toThrow(/part/);
    expect(() => createSweepCommand(d, { bodyId: pin, kind: 'slide', from: 1, to: 1, steps: 2 })).toThrow(
      /range/,
    );
    expect(() => createSweepCommand(d, { bodyId: pin, kind: 'slide', from: 0, to: 1, steps: 0 })).toThrow(
      /Steps/,
    );
  });
});

describe('calibration with parts', () => {
  it('scales parts, their sweeps and world measurement points consistently', () => {
    const { d: d0, pin, m } = fixture();
    const { command } = createSweepCommand(d0, {
      bodyId: pin,
      kind: 'slide',
      axisAngle: Math.PI / 2,
      from: 0,
      to: 0.012,
      steps: 12,
    });
    let d = applyCommand(d0, command).doc;
    const ref = seg(0, -0.03, 0.05, -0.03);
    d = applyCommand(d, { type: 'add', primitives: [ref] }).doc;
    const before = evaluateStudy(d, d.studies[0]!.id)
      .probes.get(m.id)!
      .map((e) => e.scalar!);
    d = applyCommand(d, {
      type: 'calibrate',
      referenceId: ref.id,
      realLength: 0.1,
      appliedAt: d.createdAt,
    }).doc;
    expectValid(d);
    const after = evaluateStudy(d, d.studies[0]!.id)
      .probes.get(m.id)!
      .map((e) => e.scalar!);
    after.forEach((v, i) => expect(Math.abs(v - 2 * before[i]!)).toBeLessThanOrEqual(3 * CURVE_TOLERANCE));
  });
});
