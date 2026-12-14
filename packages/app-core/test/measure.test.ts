import { describe, expect, it } from 'vitest';
import type { Measurement } from '@mechsketch/schema';
import { makePartCommand, setPoseCommand } from '../src/bodies.ts';
import { applyCommand } from '../src/commands.ts';
import { ulid } from '../src/ids.ts';
import { evaluateMeasurement, targetStatus } from '../src/measure.ts';
import { docWith, expectValid, seg } from './helpers.ts';

describe('measurements', () => {
  const a = seg(0, 0, 0.03, 0.04);
  const b = seg(0.1, 0, 0.1, 0.05);
  const base = docWith([], [a, b]);

  it('distance between primitive points, and to a line', () => {
    const m: Measurement = {
      kind: 'distance',
      id: ulid(),
      name: 'D',
      from: { kind: 'primitivePoint', primitiveId: a.id, role: 'start' },
      to: { kind: 'primitivePoint', primitiveId: a.id, role: 'end' },
    };
    expect(evaluateMeasurement(base, m).scalar).toBeCloseTo(0.05, 15);
    const toLine: Measurement = { ...m, id: ulid(), to: { kind: 'segment', primitiveId: b.id } };
    expect(evaluateMeasurement(base, toLine).scalar).toBeCloseTo(0.1, 15);
    expectValid(applyCommand(base, { type: 'add', measurements: [m, toLine] }).doc);
  });

  it('delta, position and both kinds of angle', () => {
    const d: Measurement = {
      kind: 'delta',
      id: ulid(),
      name: 'Δ',
      from: { kind: 'primitivePoint', primitiveId: a.id, role: 'start' },
      to: { kind: 'world', x: 0.02, y: -0.01 },
    };
    expect(evaluateMeasurement(base, d).value).toMatchObject({ dx: 0.02, dy: -0.01 });
    const p: Measurement = {
      kind: 'position',
      id: ulid(),
      name: 'P',
      point: { kind: 'primitivePoint', primitiveId: b.id, role: 'mid' },
    };
    expect(evaluateMeasurement(base, p).value).toMatchObject({ x: 0.1, y: 0.025 });
    const lines: Measurement = {
      kind: 'angle',
      id: ulid(),
      name: 'A',
      between: {
        kind: 'lines',
        lineA: { kind: 'segment', primitiveId: a.id },
        lineB: { kind: 'segment', primitiveId: b.id },
      },
    };
    // a is at atan2(4,3) = 53.13° from x; b is vertical → 36.87° acute
    expect((evaluateMeasurement(base, lines).scalar! * 180) / Math.PI).toBeCloseTo(36.8699, 3);
    const three: Measurement = {
      kind: 'angle',
      id: ulid(),
      name: 'A3',
      between: {
        kind: 'points',
        vertex: { kind: 'world', x: 0, y: 0 },
        armA: { kind: 'world', x: 1, y: 0 },
        armB: { kind: 'world', x: -1, y: 0.0001 },
      },
    };
    expect((evaluateMeasurement(base, three).scalar! * 180) / Math.PI).toBeCloseTo(180, 1);
  });

  it('references to part geometry follow the part', () => {
    const mk = makePartCommand(base, [b.id])!;
    let d = applyCommand(base, mk.command).doc;
    const m: Measurement = {
      kind: 'distance',
      id: ulid(),
      name: 'D',
      from: { kind: 'primitivePoint', primitiveId: a.id, role: 'start' },
      to: { kind: 'primitivePoint', primitiveId: b.id, role: 'start' },
    };
    expect(evaluateMeasurement(d, m).scalar).toBeCloseTo(0.1, 12);
    const body = d.model.bodies.find((x) => x.id === mk.bodyId)!;
    d = applyCommand(d, setPoseCommand(d, mk.bodyId, { ...body.pose, x: body.pose.x + 0.02 })!).doc;
    expect(evaluateMeasurement(d, m).scalar).toBeCloseTo(0.12, 12);
  });

  it('deleted references make the measurement broken, not an error', () => {
    const m: Measurement = {
      kind: 'distance',
      id: ulid(),
      name: 'D',
      from: { kind: 'primitivePoint', primitiveId: a.id, role: 'start' },
      to: { kind: 'segment', primitiveId: b.id },
    };
    const d = applyCommand(base, { type: 'remove', ids: [b.id] }).doc;
    expect(evaluateMeasurement(d, m)).toMatchObject({
      broken: true,
      reason: 'its line was deleted',
      scalar: null,
    });
  });

  it('targets with tolerance', () => {
    const m = { target: { op: '>=' as const, value: 0.002, tolerance: 0.0001 } } as Measurement;
    expect(targetStatus(m, 0.0019)).toBe('pass');
    expect(targetStatus(m, 0.00189)).toBe('fail');
    expect(targetStatus({ target: { op: '==', value: 1 } } as Measurement, 1)).toBe('pass');
    expect(targetStatus({ target: { op: '<=', value: 1 } } as Measurement, 1.1)).toBe('fail');
    expect(targetStatus({} as Measurement, 1)).toBeNull();
  });
});
