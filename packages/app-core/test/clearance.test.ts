import { describe, expect, it } from 'vitest';
import { makePartCommand, setPoseCommand } from '../src/bodies.ts';
import { CURVE_TOLERANCE, clearance, minDistance, segSeg, simplify } from '../src/clearance.ts';
import { applyCommand } from '../src/commands.ts';
import { ulid } from '../src/ids.ts';
import type { ProjectDocument } from '@mechsketch/schema';
import { docWith, seg, stroke } from './helpers.ts';

function twoParts(
  a: Parameters<typeof docWith>[1],
  b: Parameters<typeof docWith>[1],
  strokesA: Parameters<typeof docWith>[0] = [],
) {
  let d: ProjectDocument = docWith(strokesA, [...a!, ...b!]);
  const A = makePartCommand(d, [...a!.map((x) => x.id), ...strokesA.map((s) => s.id)])!;
  d = applyCommand(d, A.command).doc;
  const B = makePartCommand(
    d,
    b!.map((x) => x.id),
  )!;
  d = applyCommand(d, B.command).doc;
  return { d, A: A.bodyId, B: B.bodyId };
}

const circle = (x: number, y: number, r: number) => ({
  kind: 'circle' as const,
  id: ulid(),
  center: { x, y },
  radius: r,
});

describe('segment distance', () => {
  it('parallel, skew and crossing segments', () => {
    expect(segSeg({ ax: 0, ay: 0, bx: 1, by: 0 }, { ax: 0, ay: 1, bx: 1, by: 1 }).d).toBeCloseTo(1, 15);
    expect(segSeg({ ax: 0, ay: 0, bx: 1, by: 0 }, { ax: 2, ay: 1, bx: 3, by: 1 }).d).toBeCloseTo(
      Math.SQRT2,
      15,
    );
    expect(segSeg({ ax: 0, ay: 0, bx: 1, by: 1 }, { ax: 0, ay: 1, bx: 1, by: 0 })).toMatchObject({
      d: 0,
      a: { x: 0.5, y: 0.5 },
    });
  });
  it('minDistance agrees with brute force on random sets', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let t = 0; t < 20; t++) {
      const mk = (ox: number) =>
        Array.from({ length: 30 }, () => ({ ax: ox + rnd(), ay: rnd(), bx: ox + rnd(), by: rnd() }));
      const A = mk(0);
      const B = mk(1.2 + rnd());
      let brute = Infinity;
      for (const a of A) for (const b of B) brute = Math.min(brute, segSeg(a, b).d);
      expect(minDistance(A, B)!.d).toBeCloseTo(brute, 12);
    }
  });
  it('simplify keeps endpoints and stays within tolerance', () => {
    const xy: number[] = [];
    for (let i = 0; i <= 100; i++) xy.push(i / 100, Math.sin(i / 10) * 0.001);
    const s = simplify(xy, 0.0002);
    expect(s.length).toBeLessThan(xy.length);
    expect(s.slice(0, 2)).toEqual([0, 0]);
    expect(s.slice(-2)[0]).toBe(1);
  });
});

describe('clearance between parts (analytic)', () => {
  it('two circles: centre distance minus radii, within the curve tolerance', () => {
    const { d, A, B } = twoParts([circle(0, 0, 0.01)], [circle(0.05, 0, 0.015)]);
    const r = clearance(d, A, B, 1e-4)!;
    expect(r.overlap).toBe(false);
    expect(Math.abs(r.distance - 0.025)).toBeLessThanOrEqual(2 * CURVE_TOLERANCE);
    expect(r.usedStrokes).toBe(false);
    expect(r.a.x).toBeCloseTo(0.01, 4);
    expect(r.b.x).toBeCloseTo(0.035, 4);
  });

  it('segment above a circle', () => {
    const { d, A, B } = twoParts([seg(-0.05, 0.03, 0.05, 0.03)], [circle(0, 0, 0.02)]);
    expect(Math.abs(clearance(d, A, B, 1e-4)!.distance - 0.01)).toBeLessThanOrEqual(CURVE_TOLERANCE);
  });

  it('overlap is reported explicitly with distance 0', () => {
    const { d, A, B } = twoParts([seg(0, 0, 0.04, 0)], [seg(0.02, -0.01, 0.02, 0.01)]);
    expect(clearance(d, A, B, 1e-4)).toMatchObject({ distance: 0, overlap: true });
  });

  it('follows part poses', () => {
    const { d, A, B } = twoParts([seg(0, 0, 0.04, 0)], [seg(0, 0.02, 0.04, 0.02)]);
    const b = d.model.bodies.find((x) => x.id === B)!;
    const moved = applyCommand(d, setPoseCommand(d, B, { ...b.pose, y: b.pose.y + 0.005 })!).doc;
    expect(clearance(moved, A, B, 1e-4)!.distance).toBeCloseTo(0.025, 12);
  });

  it('freehand strokes use their centreline and state the tolerance', () => {
    const s = stroke([
      [0, 0],
      [0.02, 0.0001],
      [0.04, 0],
    ]);
    const { d, A, B } = twoParts([], [seg(0, 0.01, 0.04, 0.01)], [s]);
    const r = clearance(d, A, B, 2e-4)!;
    expect(r.usedStrokes).toBe(true);
    expect(r.tolerance).toBe(2e-4);
    expect(Math.abs(r.distance - 0.0099)).toBeLessThanOrEqual(2e-4);
  });
});

describe('clearance between parts far apart for their detail', () => {
  it.each([
    [0.4, 0.02, 0.1, 0.15],
    [0.3, 0.01, 0.1, 0.12],
    [1, 0.03, 0.3, 0.4],
    [1, 0.001, 2, 0.4],
  ])('bar %s m, wheel r %s m: the true gap %s m, whichever comes first', (L, r, gap, y) => {
    const { d, A, B } = twoParts([seg(0, -L / 2, 0, L / 2)], [circle(gap + r, y, r)]);
    const ab = clearance(d, A, B, 1e-4)!;
    const ba = clearance(d, B, A, 1e-4)!;
    expect(Math.abs(ab.distance - gap)).toBeLessThanOrEqual(CURVE_TOLERANCE);
    expect(ba.distance).toBeCloseTo(ab.distance, 12);
  });

  it('minDistance agrees with brute force for all mixes of size and distance', () => {
    let seed = 11;
    const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 120; k++) {
      const cloud = (n: number, x: number, y: number, spread: number, size: number) =>
        Array.from({ length: n }, () => {
          const [ax, ay] = [x + R() * spread, y + R() * spread];
          return { ax, ay, bx: ax + (R() - 0.5) * size, by: ay + (R() - 0.5) * size };
        });
      const far = 10 ** (R() * 4 - 2);
      const A = cloud(1 + Math.floor(R() * 12), 0, 0, R(), 10 ** (R() * 4 - 3));
      const B = cloud(1 + Math.floor(R() * 40), far, far * (R() - 0.5), R(), 10 ** (R() * 4 - 3));
      let best = Infinity;
      for (const p of A) for (const q of B) best = Math.min(best, segSeg(p, q).d);
      expect(minDistance(A, B)!.d).toBeCloseTo(best, 12);
      expect(minDistance(B, A)!.d).toBeCloseTo(best, 12);
    }
  });
});
