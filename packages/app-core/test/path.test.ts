import { describe, expect, it } from 'vitest';
import type { Primitive } from '@mechsketch/schema';
import { deletionClosure, makePartCommand } from '../src/bodies.ts';
import { applyCommand } from '../src/commands.ts';
import { ulid } from '../src/ids.ts';
import { buildSolverModel, jointCoordinate } from '../src/mechanism.ts';
import {
  buildPath,
  chainSegments,
  PathCurve,
  PathError,
  segEnd,
  segStart,
  strokePath,
  strokeSegments,
} from '../src/path.ts';
import { createSweepCommand, evaluateStudy, StudyError } from '../src/study.ts';
import { docWith, expectValid, seg, stroke } from './helpers.ts';

const arc = (cx: number, cy: number, r: number, start: number, sweep: number): Primitive => ({
  kind: 'arc',
  id: ulid(),
  center: { x: cx, y: cy },
  radius: r,
  startAngle: start,
  sweepAngle: sweep,
});

/** Ids as a non-empty list (PathRef requires at least one). */
const ids = (xs: { id: string }[]) => xs.map((x) => x.id) as [string, ...string[]];

const close = (a: number[], b: number[], tol = 1e-12) =>
  a.every((v, i) => Math.abs(v - b[i]!) <= tol) || expect(a).toEqual(b);

describe('primitive chains', () => {
  it('orients pieces end to end whichever way they were drawn', () => {
    // Drawn: second line backwards, arc reversed relative to travel.
    const l1 = seg(0, 0, 0.04, 0);
    const a = arc(0.04, 0.02, 0.02, -Math.PI / 2, Math.PI / 2); // (0.04,0) → (0.06,0.02)
    const l2 = seg(0.06, 0.05, 0.06, 0.02); // drawn top-down
    const { segments, closed } = chainSegments([l2, a, l1]);
    expect(closed).toBe(false);
    // Path order as listed: l2 first, oriented to end where the arc starts or ends.
    close(segStart(segments[0]!), [0.06, 0.05]);
    for (let i = 1; i < segments.length; i++) close(segStart(segments[i]!), segEnd(segments[i - 1]!), 1e-15);
    close(segEnd(segments[segments.length - 1]!), [0, 0]);
    const c = new PathCurve({ segments });
    expect(c.total).toBeCloseTo(0.03 + 0.01 * Math.PI + 0.04, 15);
  });

  it('a chain whose end meets its start is closed; a single circle is closed', () => {
    const sq = [seg(0, 0, 0.01, 0), seg(0.01, 0, 0.01, 0.01), seg(0.01, 0.01, 0, 0.01), seg(0, 0.01, 0, 0)];
    expect(chainSegments(sq).closed).toBe(true);
    const circle: Primitive = { kind: 'circle', id: ulid(), center: { x: 0, y: 0 }, radius: 0.01 };
    expect(chainSegments([circle]).closed).toBe(true);
    expect(() => chainSegments([circle, seg(0, 0, 1, 1)])).toThrow(PathError);
  });

  it('refuses pieces that do not join', () => {
    expect(() => chainSegments([seg(0, 0, 0.01, 0), seg(0.0102, 0, 0.02, 0)])).toThrow(/do not join/);
  });
});

describe('stroke paths', () => {
  it('a jittery freehand quarter circle becomes a smooth path close to the arc', () => {
    const r = 0.03;
    const pts: [number, number][] = [];
    for (let k = 0; k <= 90; k++) {
      const a = (k * Math.PI) / 180;
      const jitter = 0.00015 * Math.sin(k * 2.7); // ±0.15 mm hand wobble
      pts.push([(r + jitter) * Math.cos(a), (r + jitter) * Math.sin(a)]);
    }
    const segs = strokeSegments(stroke(pts));
    const c = new PathCurve({ segments: segs });
    expect(Math.abs(c.total - (r * Math.PI) / 2) / ((r * Math.PI) / 2)).toBeLessThan(0.01);
    // Every point within 0.2 mm of the true arc, and the direction turns smoothly by 90°.
    for (let k = 0; k <= 50; k++) {
      const p = c.at((c.total * k) / 50).c;
      expect(Math.abs(Math.hypot(p[0], p[1]) - r)).toBeLessThan(0.0002);
    }
    expect(c.at(c.total).phi - c.at(0).phi).toBeCloseTo(Math.PI / 2, 1);
    // Ends are the stroke's ends (the ink is not trimmed).
    close(segStart(segs[0]!), pts[0]!);
    close(segEnd(segs[segs.length - 1]!), pts[pts.length - 1]!);
  });

  // Hand-drawn loops (owner report): a cam drawn by hand must be a closed path.
  const ring = (from: number, sweepDeg: number, r = 0.02): [number, number][] =>
    Array.from({ length: Math.round(sweepDeg / 3) + 1 }, (_, k) => {
      const f = ((from + 3 * k) * Math.PI) / 180;
      return [r * Math.cos(f), r * Math.sin(f)] as [number, number];
    });
  it('a loop whose ends overshoot, just meet or leave a small gap is closed; the join is smooth', () => {
    for (const sweep of [372, 360, 348]) {
      const st = stroke(ring(40, sweep));
      const d = docWith([st]);
      const p = buildPath(d, { strokeId: st.id }, d.model.groundBodyId);
      expect(p.closed, `sweep ${sweep}`).toBe(true);
      // Close to the circle all the way round, and no corner at the join.
      expect(p.length).toBeGreaterThan(2 * Math.PI * 0.02 * 0.97);
      expect(p.length).toBeLessThan(2 * Math.PI * 0.02 * 1.01);
      expect(p.maxCorner).toBeLessThan(0.1);
    }
  });

  it('a wide-open arc, a hairpin and a short scribble stay open', () => {
    expect(strokePath(stroke(ring(0, 300))).closed).toBe(false);
    const hairpin: [number, number][] = [
      ...Array.from({ length: 20 }, (_, k) => [k * 0.002, 0] as [number, number]),
      ...Array.from({ length: 20 }, (_, k) => [0.038 - k * 0.002, 0.0005] as [number, number]),
    ];
    expect(strokePath(stroke(hairpin)).closed).toBe(false);
    expect(
      strokePath(
        stroke([
          [0, 0],
          [0.001, 0],
          [0.001, 0.001],
          [0, 0.0001],
        ]),
      ).closed,
    ).toBe(false);
  });

  it('a dot is not a path', () => {
    expect(() => strokeSegments(stroke([[0, 0]]))).toThrow(PathError);
  });
});

describe('path frames', () => {
  it('loose geometry is expressed in ground frame; owned geometry stays in its part frame', () => {
    const l = seg(0.01, 0.02, 0.05, 0.02);
    let d = docWith([], [l]);
    const g = d.model.groundBodyId;
    const ground = d.model.bodies[0]!;
    d = applyCommand(d, {
      type: 'replace',
      items: { bodies: [{ ...ground, pose: { x: 0.01, y: 0, theta: Math.PI / 2 } }] },
    }).doc;
    const p = buildPath(d, { primitiveIds: [l.id] }, g);
    // World (0.01, 0.02) in a frame at (0.01, 0) turned 90°: (0.02, 0).
    close(segStart(p.segments[0]!), [0.02, 0], 1e-15);
    close(segEnd(p.segments[0]!), [0.02, -0.04], 1e-15);
    const P = makePartCommand(d, [l.id])!;
    const d2 = applyCommand(d, P.command).doc;
    const own = buildPath(d2, { primitiveIds: [l.id] }, P.bodyId);
    expect(own.length).toBeCloseTo(0.04, 15);
    expect(() => buildPath(d2, { primitiveIds: [l.id] }, g)).toThrow(/same part|ground or on the part/);
  });
});

/** A 10 mm square part and an L-shaped / arc track on ground. */
function scene() {
  const sq = [
    seg(-0.005, -0.005, 0.005, -0.005),
    seg(0.005, -0.005, 0.005, 0.005),
    seg(0.005, 0.005, -0.005, 0.005),
    seg(-0.005, 0.005, -0.005, -0.005),
  ];
  const track = [seg(0, 0, 0.04, 0), arc(0.04, 0.02, 0.02, -Math.PI / 2, Math.PI / 2)];
  const corner = [seg(0, 0.05, 0.03, 0.05), seg(0.03, 0.05, 0.03, 0.08)];
  let d = docWith([], [...sq, ...track, ...corner]);
  const P = makePartCommand(
    d,
    sq.map((s) => s.id),
    'Block',
  )!;
  d = applyCommand(d, P.command).doc;
  return { d, part: P.bodyId, track, corner };
}

describe('sweeps along a path', () => {
  it('fixed orientation: the pin rides the path and the part keeps its angle', () => {
    const { d: d0, part, track } = scene();
    const L = 0.04 + 0.01 * Math.PI;
    const { command, studyId } = createSweepCommand(d0, {
      bodyId: part,
      kind: 'path',
      path: { primitiveIds: ids(track) },
      orientation: 'fixed',
      from: 0,
      to: L,
      steps: 20,
    });
    const d = applyCommand(d0, command).doc;
    expectValid(d);
    const j = d.model.joints.find((x) => x.kind === 'pinOnPath')!;
    expect(j).toMatchObject({
      purpose: 'sweep',
      orientation: 'fixed',
      relativeAngle: 0,
      bodyA: d.model.groundBodyId,
    });
    // The pivot (0,0) is on the path at its start.
    expect(jointCoordinate(d, j)).toBeCloseTo(0, 15);
    const r = evaluateStudy(d, studyId);
    expect(r.message).toBeUndefined();
    expect(r.coordinate).toBe('displacement');
    const last = r.frames[20]!.get(part)!;
    expect(last.x).toBeCloseTo(0.06, 12);
    expect(last.y).toBeCloseTo(0.02, 12);
    expect(last.theta).toBeCloseTo(0, 15);
  });

  it('tangent orientation turns the part with the path; a sharp corner is refused with a reason', () => {
    const { d: d0, part, track, corner } = scene();
    const L = 0.04 + 0.01 * Math.PI;
    const { command, studyId } = createSweepCommand(d0, {
      bodyId: part,
      kind: 'path',
      path: { primitiveIds: ids(track) },
      orientation: 'tangent',
      from: 0,
      to: L,
      steps: 20,
    });
    const d = applyCommand(d0, command).doc;
    const r = evaluateStudy(d, studyId);
    expect(r.frames[20]!.get(part)!.theta).toBeCloseTo(Math.PI / 2, 12);
    expect(() =>
      createSweepCommand(d0, {
        bodyId: part,
        kind: 'path',
        path: { primitiveIds: ids(corner) },
        orientation: 'tangent',
        from: 0,
        to: 0.06,
        steps: 10,
      }),
    ).toThrow(/sharp corner \(90°\)/);
    // Upright is fine on the same corner.
    expect(() =>
      createSweepCommand(d0, {
        bodyId: part,
        kind: 'path',
        path: { primitiveIds: ids(corner) },
        orientation: 'fixed',
        from: 0,
        to: 0.06,
        steps: 10,
      }),
    ).not.toThrow();
  });

  it('stores a plain copy of the path (the caller may pass a UI proxy); the document stays cloneable', () => {
    const { d: d0, part, track } = scene();
    const proxied = new Proxy({ primitiveIds: ids(track) }, {});
    const { command } = createSweepCommand(d0, {
      bodyId: part,
      kind: 'path',
      path: proxied,
      from: 0,
      to: 0.01,
      steps: 2,
    });
    const d = applyCommand(d0, command).doc;
    expect(() => structuredClone(d)).not.toThrow();
    expect(d.model.joints[0]!.kind === 'pinOnPath' && d.model.joints[0]!.path).toEqual({
      primitiveIds: ids(track),
    });
  });

  it('a path drawn on the part itself is refused', () => {
    const { d, part } = scene();
    const own = d.sketch.primitives.find((p) => p.ownerBodyId === part)!;
    expect(() =>
      createSweepCommand(d, {
        bodyId: part,
        kind: 'path',
        path: { primitiveIds: [own.id] },
        from: 0,
        to: 0.01,
        steps: 4,
      }),
    ).toThrow(StudyError);
  });

  it('erasing or grouping the path removes the sweep with it; calibration keeps it valid', () => {
    const { d: d0, part, track } = scene();
    const { command, studyId } = createSweepCommand(d0, {
      bodyId: part,
      kind: 'path',
      path: { primitiveIds: ids(track) },
      from: 0,
      to: 0.05,
      steps: 10,
    });
    const d = applyCommand(d0, command).doc;
    const gone = deletionClosure(d, [track[1]!.id]);
    expect(gone.has(studyId)).toBe(true);
    expect(gone.has(d.model.joints[0]!.id)).toBe(true);
    expectValid(applyCommand(d, { type: 'remove', ids: [...gone] }).doc);
    const P = makePartCommand(d, [track[0]!.id])!;
    const grouped = applyCommand(d, P.command).doc;
    expectValid(grouped);
    expect(grouped.studies).toHaveLength(0);
    // Calibrating to double size: still valid, and the sweep's end doubles.
    const cal = applyCommand(d, {
      type: 'calibrate',
      referenceId: track[0]!.id,
      realLength: 0.08,
      appliedAt: '2026-12-14T12:00:00.000Z',
    }).doc;
    expectValid(cal);
    expect(cal.model.drivers[0]!.law).toMatchObject({ start: 0, end: 0.1 });
    const b = buildSolverModel(cal, { studyId });
    expect(b.issues).toEqual([]);
    expect(b.model.joints[0]).toMatchObject({ kind: 'pinOnPath', orientation: 'fixed' });
  });
});

describe('picking a path', () => {
  it('a tap on one piece collects the connected chain, in order, and stops at a branch', async () => {
    const { connectedChain, pathRefFor } = await import('../src/path.ts');
    const a = seg(0, 0, 0.02, 0);
    const b = seg(0.03, 0.01, 0.02, 0); // drawn backwards, touches a's end
    const c = arc(0.03, 0.02, 0.01, -Math.PI / 2, Math.PI / 2); // starts at b's far end (0.03, 0.01)
    const spur1 = seg(0.04, 0.02, 0.05, 0.03);
    const spur2 = seg(0.04, 0.02, 0.05, 0.01); // two pieces at c's end: a branch
    const lone = seg(0.1, 0.1, 0.2, 0.1);
    const d = docWith([], [lone, c, spur1, a, spur2, b]);
    // Path order either way round (the direction follows how the tapped piece was drawn).
    const inOrder = (ids: string[]) =>
      [[a.id, b.id, c.id].join(), [c.id, b.id, a.id].join()].includes(ids.join());
    expect(inOrder(connectedChain(d, b.id))).toBe(true);
    expect(connectedChain(d, a.id)).toEqual([a.id, b.id, c.id]);
    expect(pathRefFor(d, lone.id)).toEqual({ primitiveIds: [lone.id] });
    const ref = pathRefFor(d, c.id) as { primitiveIds: [string, ...string[]] };
    expect(new Set(ref.primitiveIds)).toEqual(new Set([a.id, b.id, c.id]));
    // The chain builds into one joined path.
    expect(buildPath(d, ref, d.model.groundBodyId).length).toBeCloseTo(
      0.02 + Math.SQRT2 * 0.01 + 0.005 * Math.PI,
      12,
    );
  });

  it('a closed loop is collected whole; owned geometry stays within its part; points are refused', async () => {
    const { connectedChain, pathRefFor } = await import('../src/path.ts');
    const sq = [seg(0, 0, 0.01, 0), seg(0.01, 0, 0.01, 0.01), seg(0.01, 0.01, 0, 0.01), seg(0, 0.01, 0, 0)];
    let d = docWith([], sq);
    expect(connectedChain(d, sq[2]!.id)).toHaveLength(4);
    expect(
      chainSegments(connectedChain(d, sq[2]!.id).map((id) => d.sketch.primitives.find((p) => p.id === id)!))
        .closed,
    ).toBe(true);
    const P = makePartCommand(d, [sq[0]!.id])!;
    d = applyCommand(d, P.command).doc;
    // Geometry on a part is a path in that part's frame (only the chain on that part).
    expect(pathRefFor(d, sq[0]!.id)).toEqual({ primitiveIds: [sq[0]!.id] });
    const point: Primitive = { kind: 'point', id: ulid(), at: { x: 0, y: 0 } };
    expect(pathRefFor(applyCommand(d, { type: 'add', primitives: [point] }).doc, point.id)).toMatch(/point/);
  });
});

describe('solver model for a sweep along a path on another part', () => {
  it('holds that part in place unless a mechanism joint ties it to ground', () => {
    const { d: d0, part } = scene();
    const rail = seg(0.1, 0, 0.2, 0);
    let d = applyCommand(d0, { type: 'add', primitives: [rail] }).doc;
    const R = makePartCommand(d, [rail.id], 'Rail')!;
    d = applyCommand(d, R.command).doc;
    const S = createSweepCommand(d, {
      bodyId: part,
      kind: 'path',
      path: { primitiveIds: [rail.id] },
      from: 0,
      to: 0.05,
      steps: 4,
    });
    const swept = applyCommand(d, S.command).doc;
    const b = buildSolverModel(swept, { studyId: S.studyId });
    expect(b.held).toEqual([R.bodyId]);
    expect(b.model.joints.find((j) => j.id === `hold:${R.bodyId}`)).toMatchObject({
      kind: 'fixed',
      bodyB: R.bodyId,
    });
    // Pin the rail to ground with a revolute: now the mechanism decides, nothing is held.
    const g = swept.model.bodies.find((x) => x.id === swept.model.groundBodyId)!;
    const r = swept.model.bodies.find((x) => x.id === R.bodyId)!;
    const gp = { id: ulid(), x: r.pose.x, y: r.pose.y };
    const rp = { id: ulid(), x: 0, y: 0 };
    const pinned = applyCommand(swept, {
      type: 'batch',
      commands: [
        {
          type: 'replace',
          items: {
            bodies: [
              { ...g, referencePoints: [...g.referencePoints, gp] },
              { ...r, referencePoints: [...r.referencePoints, rp] },
            ],
          },
        },
        {
          type: 'add',
          joints: [
            {
              kind: 'revolute',
              id: ulid(),
              bodyA: g.id,
              bodyB: r.id,
              purpose: 'mechanism',
              pointA: gp.id,
              pointB: rp.id,
            },
          ],
        },
      ],
    }).doc;
    expectValid(pinned);
    expect(buildSolverModel(pinned, { studyId: S.studyId }).held).toEqual([]);
  });
});
