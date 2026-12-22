import { describe, expect, it } from 'vitest';
import type { Joint, Primitive, ProjectDocument } from '@mechsketch/schema';
import { bodyById, makePartCommand } from '../src/bodies.ts';
import { applyCommand } from '../src/commands.ts';
import { bodyPointToWorld, type Point } from '../src/coords.ts';
import { ulid } from '../src/ids.ts';
import {
  beltJointCommand,
  gearJointCommand,
  rackJointCommand,
  groundPartCommand,
  JointError,
  jointLabel,
  jointLabels,
  pinJointCommand,
  sliderJointCommand,
  slotJointCommand,
} from '../src/joints.ts';
import { buildSolverModel } from '../src/mechanism.ts';
import { JointTool, SelectTool } from '../src/tools.ts';
import { at, docWith, expectValid, fakeCtx, nextPointer, seg, stroke } from './helpers.ts';

const circle = (x: number, y: number, r: number): Primitive => ({
  kind: 'circle',
  id: ulid(),
  center: { x, y },
  radius: r,
});

/** Group each primitive into its own part; returns the doc and part ids in order. */
function parts(prims: Primitive[], loose: Primitive[] = []): { d: ProjectDocument; ids: string[] } {
  let d = docWith([], [...prims, ...loose]);
  const ids: string[] = [];
  for (const p of prims) {
    const P = makePartCommand(d, [p.id])!;
    d = applyCommand(d, P.command).doc;
    ids.push(P.bodyId);
  }
  return { d, ids };
}

const pt = (d: ProjectDocument, bodyId: string, pointId: string): Point => {
  const b = bodyById(d, bodyId)!;
  const r = b.referencePoints.find((x) => x.id === pointId)!;
  return bodyPointToWorld(b.pose, r.x, r.y);
};
const near = (a: Point, b: Point, tol = 1e-12) => expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(tol);
const added = (before: ProjectDocument, after: ProjectDocument): Joint[] =>
  after.model.joints.filter((j) => !before.model.joints.some((x) => x.id === j.id));

describe('pin and weld', () => {
  it('pins two links at their shared end; both points are the same world point (assembled)', () => {
    const { d, ids } = parts([seg(0, 0, 0.03, 0.01), seg(0.03, 0.01, 0.09, 0.03)]);
    const r = pinJointCommand(d, { kind: 'revolute', a: ids[0]!, b: ids[1]!, at: { x: 0.03, y: 0.01 } });
    const d2 = applyCommand(d, r.command).doc;
    expectValid(d2);
    const j = added(d, d2)[0]!;
    expect(j).toMatchObject({ kind: 'revolute', purpose: 'mechanism', id: r.jointId });
    if (j.kind !== 'revolute') throw new Error();
    near(pt(d2, j.bodyA, j.pointA), { x: 0.03, y: 0.01 });
    near(pt(d2, j.bodyB, j.pointB), { x: 0.03, y: 0.01 });
  });

  it('a weld keeps the current relative angle; fix to ground welds at the pivot and only once', () => {
    const { d: d0, ids } = parts([seg(0, 0, 0.03, 0), seg(0.03, 0, 0.05, 0.02)]);
    const b = bodyById(d0, ids[1]!)!;
    const d = applyCommand(d0, {
      type: 'replace',
      items: { bodies: [{ ...b, pose: { ...b.pose, theta: 0.4 } }] },
    }).doc;
    const w = applyCommand(
      d,
      pinJointCommand(d, { kind: 'fixed', a: ids[0]!, b: ids[1]!, at: { x: 0.03, y: 0 } }).command,
    ).doc;
    expect(added(d, w)[0]).toMatchObject({ kind: 'fixed', relativeAngle: 0.4 });
    const g = applyCommand(d, groundPartCommand(d, ids[0]!).command).doc;
    expectValid(g);
    expect(added(d, g)[0]).toMatchObject({ kind: 'fixed', bodyA: d.model.groundBodyId, bodyB: ids[0] });
    expect(() => groundPartCommand(g, ids[0]!)).toThrow(/already fixed/);
    expect(() =>
      pinJointCommand(d, { kind: 'revolute', a: ids[0]!, b: ids[0]!, at: { x: 0, y: 0 } }),
    ).toThrow(JointError);
  });
});

describe('slider and pin in slot', () => {
  it('slider: the joint point is the pivot projected onto the guide; axis along the guide', () => {
    const guide = seg(0, 0, 0.1, 0.05); // loose: ground
    const { d, ids } = parts([circle(0.04, 0.03, 0.005)], [guide]);
    const r = sliderJointCommand(d, { slider: ids[0]!, guideId: guide.id });
    const d2 = applyCommand(d, r.command).doc;
    expectValid(d2);
    const j = added(d, d2)[0]!;
    if (j.kind !== 'prismatic') throw new Error();
    expect(j.bodyA).toBe(d.model.groundBodyId);
    expect(j.axisAngle).toBeCloseTo(Math.atan2(0.05, 0.1), 15);
    const pa = pt(d2, j.bodyA, j.pointA);
    near(pa, pt(d2, j.bodyB, j.pointB));
    // On the guide line, at the foot of the perpendicular from the circle centre.
    expect(Math.abs(pa.y - pa.x * 0.5)).toBeLessThan(1e-15);
    expect((0.04 - pa.x) * 0.1 + (0.03 - pa.y) * 0.05).toBeCloseTo(0, 15);
  });

  it('pin in slot: the pin sits on the slot line; slot ends are reference points; off the ends is refused', () => {
    const slotLine = seg(0, 0.02, 0.06, 0.02);
    const { d, ids } = parts([seg(0.03, 0.021, 0.03, 0.05), slotLine]);
    const r = slotJointCommand(d, { pinBody: ids[0]!, at: { x: 0.03, y: 0.021 }, slotId: slotLine.id });
    const d2 = applyCommand(d, r.command).doc;
    expectValid(d2);
    const j = added(d, d2)[0]!;
    if (j.kind !== 'pinInSlot') throw new Error();
    expect(j.bodyA).toBe(ids[1]);
    near(pt(d2, j.bodyB, j.pin), { x: 0.03, y: 0.02 });
    near(pt(d2, j.bodyA, j.slotStart), { x: 0, y: 0.02 });
    near(pt(d2, j.bodyA, j.slotEnd), { x: 0.06, y: 0.02 });
    expect(() =>
      slotJointCommand(d, { pinBody: ids[0]!, at: { x: 0.08, y: 0.02 }, slotId: slotLine.id }),
    ).toThrow(/between its ends/);
    expect(() =>
      slotJointCommand(d, { pinBody: ids[1]!, at: { x: 0.03, y: 0.02 }, slotId: slotLine.id }),
    ).toThrow(JointError);
  });
});

describe('gears', () => {
  it('touching pitch circles mesh externally; unpinned gears are pinned to ground at their centres', () => {
    const { d, ids } = parts([circle(0, 0, 0.02), circle(0.05, 0, 0.03)]);
    const d2 = applyCommand(
      d,
      gearJointCommand(d, { circleA: d.sketch.primitives[0]!.id, circleB: d.sketch.primitives[1]!.id })
        .command,
    ).doc;
    expectValid(d2);
    const js = added(d, d2);
    expect(js.map((j) => j.kind)).toEqual(['revolute', 'revolute', 'gear']);
    expect(js[2]).toMatchObject({
      mesh: 'external',
      radiusA: 0.02,
      radiusB: 0.03,
      bodyA: ids[0],
      bodyB: ids[1],
    });
    const rev = js[1]!;
    if (rev.kind !== 'revolute') throw new Error();
    near(pt(d2, rev.bodyB, rev.pointB), { x: 0.05, y: 0 });
    // The solver model accepts it (gear bodies pinned to ground).
    expect(buildSolverModel(d2).issues).toEqual([]);
  });

  it('one circle inside the other meshes internally; circles that do not touch are refused with distances', () => {
    const { d } = parts([circle(0, 0, 0.05), circle(0.03, 0, 0.02)]);
    const [a, b] = d.sketch.primitives;
    expect(
      applyCommand(d, gearJointCommand(d, { circleA: a!.id, circleB: b!.id }).command).doc.model.joints.at(
        -1,
      ),
    ).toMatchObject({ mesh: 'internal' });
    const { d: far } = parts([circle(0, 0, 0.02), circle(0.08, 0, 0.03)]);
    expect(() =>
      gearJointCommand(far, { circleA: far.sketch.primitives[0]!.id, circleB: far.sketch.primitives[1]!.id }),
    ).toThrow(/do not touch \(centres 80\.0 mm apart; they need 50\.0 mm/);
    const loose = docWith([], [circle(0, 0, 0.02), circle(0.05, 0, 0.03)]);
    expect(() =>
      gearJointCommand(loose, {
        circleA: loose.sketch.primitives[0]!.id,
        circleB: loose.sketch.primitives[1]!.id,
      }),
    ).toThrow(/own part/);
  });
});

describe('Joint tool', () => {
  it('pin mode: one tap where two links meet pins them; a tap on one part pins it to ground', () => {
    const { d, ids } = parts([seg(0, 0, 0.03, 0.01), seg(0.03, 0.01, 0.09, 0.03)]);
    const ctx = fakeCtx(d);
    const t = new JointTool('pin');
    t.up(ctx, at(0.0301, 0.0101), 'up'); // snaps to the shared end
    nextPointer();
    t.up(ctx, at(0, 0), 'up');
    expect(ctx.commits.map((c) => c.label)).toEqual(['Add pin', 'Add pin']);
    const js = ctx.doc.model.joints;
    expect(new Set([js[0]!.bodyA, js[0]!.bodyB])).toEqual(new Set(ids));
    expect(js[1]).toMatchObject({ bodyA: d.model.groundBodyId, bodyB: ids[0] });
    expectValid(ctx.doc);
  });

  it('pin mode: a tap anywhere inside a closed part pins it there (a disc, a hand-drawn cam)', () => {
    // A hand-drawn closed loop (a cam), and a link whose end lies inside it, off centre.
    const loop = stroke(
      Array.from({ length: 33 }, (_, k): [number, number] => {
        const t = (2 * Math.PI * k) / 32;
        return [0.03 * Math.cos(t) + 0.005 * Math.cos(2 * t), 0.025 * Math.sin(t)];
      }),
    );
    let d = docWith([loop], [seg(0.01, 0.005, 0.08, 0.04)]);
    const cam = makePartCommand(d, [loop.id])!;
    d = applyCommand(d, cam.command).doc;
    const link = makePartCommand(d, [d.sketch.primitives[0]!.id])!;
    d = applyCommand(d, link.command).doc;
    const ctx = fakeCtx(d);
    const t = new JointTool('pin');
    t.up(ctx, at(-0.012, -0.006), 'up'); // inside the cam, nothing else there: to ground
    nextPointer();
    t.up(ctx, at(0.01, 0.005), 'up'); // the link's end, inside the cam: link to cam
    const js = ctx.doc.model.joints;
    expect(js[0]).toMatchObject({ bodyA: d.model.groundBodyId, bodyB: cam.bodyId });
    expect(new Set([js[1]!.bodyA, js[1]!.bodyB])).toEqual(new Set([link.bodyId, cam.bodyId]));
    const b = bodyById(ctx.doc, cam.bodyId)!;
    const p0 = b.referencePoints.find((r) => r.id === (js[0] as { pointB: string }).pointB)!;
    const w = bodyPointToWorld(b.pose, p0.x, p0.y);
    expect(w.x).toBeCloseTo(-0.012, 9);
    expect(w.y).toBeCloseTo(-0.006, 9);
    expectValid(ctx.doc);
  });

  it('slider mode: part then line; a wrong second tap explains and starts again', () => {
    const guide = seg(0, 0, 0.1, 0);
    const { d, ids } = parts([circle(0.04, 0.01, 0.005)], [guide]);
    const ctx = fakeCtx(d);
    const t = new JointTool('slider');
    t.up(ctx, at(0.045, 0.01), 'up');
    expect(t.prompt).toMatch(/straight line it slides along/);
    nextPointer();
    t.up(ctx, at(0.04, 0.0151), 'up'); // the circle itself, not a line
    expect(t.prompt).toMatch(/straight line/);
    expect(ctx.commits).toHaveLength(0);
    nextPointer();
    t.up(ctx, at(0.045, 0.01), 'up');
    nextPointer();
    t.up(ctx, at(0.07, 0), 'up');
    expect(ctx.commits.map((c) => c.label)).toEqual(['Add slider']);
    expect(ctx.doc.model.joints[0]).toMatchObject({ kind: 'prismatic', bodyB: ids[0] });
  });

  it('ground mode: a tap on a part fixes it to the ground; a second tap explains it already is', () => {
    const { d, ids } = parts([seg(0, 0, 0.1, 0), seg(0, 0, 0.03, 0.03)]);
    const ctx = fakeCtx(d);
    const t = new JointTool('ground');
    t.up(ctx, at(0.06, 0), 'up');
    expect(ctx.commits.map((c) => c.label)).toEqual(['Fix to ground']);
    expect(ctx.doc.model.joints[0]).toMatchObject({
      kind: 'fixed',
      bodyA: d.model.groundBodyId,
      bodyB: ids[0],
    });
    nextPointer();
    t.up(ctx, at(0.06, 0), 'up');
    expect(ctx.commits).toHaveLength(1);
    expect(t.prompt).toMatch(/already fixed/);
    expectValid(ctx.doc);
  });

  it('a four-bar whose base is a part but not grounded is reported as floating, until it is grounded', () => {
    // Base, crank, coupler, rocker: all parts, pinned in a loop, nothing on the ground.
    const { d, ids } = parts([
      seg(0, 0, 0.1, 0),
      seg(0, 0, 0.02, 0.04),
      seg(0.02, 0.04, 0.09, 0.05),
      seg(0.09, 0.05, 0.1, 0),
    ]);
    const ctx = fakeCtx(d);
    const t = new JointTool('pin');
    for (const [x, y] of [
      [0, 0],
      [0.02, 0.04],
      [0.09, 0.05],
      [0.1, 0],
    ]) {
      t.up(ctx, at(x!, y!), 'up');
      nextPointer();
    }
    expect(ctx.doc.model.joints.every((j) => j.bodyA !== d.model.groundBodyId)).toBe(true);
    expect(buildSolverModel(ctx.doc).issues.join(' ')).toMatch(
      /Nothing ties Part 1, Part 2, Part 3 and 1 more to the ground.*Joint → Ground/,
    );
    const g = new JointTool('ground');
    g.up(ctx, at(0.05, 0), 'up');
    expect(ctx.doc.model.joints.some((j) => j.kind === 'fixed' && j.bodyB === ids[0])).toBe(true);
    expect(buildSolverModel(ctx.doc).issues).toEqual([]);
  });

  it('a tap on loose ink makes no joint, and offers to make that ink a part', () => {
    const line = seg(0, 0, 0.1, 0);
    const d = docWith([], [line]);
    const ctx = fakeCtx(d);
    const t = new JointTool('pin');
    t.up(ctx, at(0.05, 0), 'up');
    expect(ctx.commits).toHaveLength(0);
    expect(t.prompt).toMatch(/isn’t a part yet/);
    expect(t.looseHere?.ids).toEqual([line.id]);
    // Away from any ink: the plain message, no offer.
    t.up(ctx, at(0.05, 0.08), 'up');
    expect(t.prompt).toMatch(/Tap on a part/);
    expect(t.looseHere).toBeNull();
  });
});

describe('what a joint tap touches', () => {
  it('a circle counts at its centre, so a rod end pinned at a wheel centre joins rod and wheel', () => {
    const rod = seg(0, 0, 0.05, 0);
    const wheel = circle(0.05, 0, 0.01);
    const { d, ids } = parts([rod, wheel]);
    const ctx = fakeCtx(d);
    const t = new JointTool('pin');
    t.up(ctx, at(0.05, 0), 'up');
    const j = ctx.doc.model.joints[0]!;
    expect(new Set([j.bodyA, j.bodyB])).toEqual(new Set(ids));
  });
});

describe('curved slot (path joint, free orientation)', () => {
  it('the pin is placed on the slot nearest the tap; the joint is free; a slot on the moving part is refused', async () => {
    const { curvedSlotJointCommand } = await import('../src/joints.ts');
    const { PathCurve, buildPath } = await import('../src/path.ts');
    const slot: Primitive = {
      kind: 'arc',
      id: ulid(),
      center: { x: 0, y: 0 },
      radius: 0.03,
      startAngle: 0,
      sweepAngle: Math.PI / 2,
    };
    const crank = seg(0.04, 0.0, 0.022, 0.022);
    const { d, ids } = parts([slot, crank]);
    const r = curvedSlotJointCommand(d, {
      pinBody: ids[1]!,
      at: { x: 0.022, y: 0.022 },
      path: { primitiveIds: [slot.id] },
    });
    const d2 = applyCommand(d, r.command).doc;
    expectValid(d2);
    const j = added(d, d2)[0]!;
    expect(j).toMatchObject({ kind: 'pinOnPath', orientation: 'free', bodyA: ids[0], bodyB: ids[1] });
    if (j.kind !== 'pinOnPath') throw new Error();
    const p = pt(d2, j.bodyB, j.pin);
    expect(Math.hypot(p.x, p.y)).toBeCloseTo(0.03, 12); // on the arc
    expect(Math.atan2(p.y, p.x)).toBeCloseTo(Math.PI / 4, 12); // nearest the tap
    const curve = new PathCurve(buildPath(d2, j.path, j.bodyA));
    expect(curve.total).toBeCloseTo(0.015 * Math.PI, 12);
    expect(() =>
      curvedSlotJointCommand(d, {
        pinBody: ids[0]!,
        at: { x: 0.03, y: 0 },
        path: { primitiveIds: [slot.id] },
      }),
    ).toThrow(JointError);
  });
});

describe('select tool with a mechanism', () => {
  it('drags of jointed parts go to the mechanism host (no rigid move); others move rigidly; Escape cancels', async () => {
    const { SelectTool } = await import('../src/tools.ts');
    const { d, ids } = parts([seg(0, 0, 0.03, 0), seg(0.05, 0, 0.08, 0)]);
    const d2 = applyCommand(
      d,
      pinJointCommand(d, { kind: 'revolute', a: d.model.groundBodyId, b: ids[0]!, at: { x: 0, y: 0 } })
        .command,
    ).doc;
    const ctx = fakeCtx(d2);
    const calls: string[] = [];
    ctx.mechanism = {
      isJointed: (id) => id === ids[0],
      begin: (id, a) => calls.push(`begin ${id === ids[0] ? 'crank' : id} ${a.x.toFixed(3)}`),
      move: (t) => calls.push(`move ${t.x.toFixed(3)}`),
      end: (c) => calls.push(`end ${c}`),
    };
    const t = new SelectTool();
    t.down(ctx, at(0.02, 0));
    t.move(ctx, [at(0.02, 0.01, { y: 400 - 0.01 / 0.00025 - 20 })]);
    t.up(ctx, at(0.02, 0.02), 'up');
    expect(calls).toEqual(['begin crank 0.020', 'move 0.020', 'move 0.020', 'end true']);
    expect(ctx.commits).toHaveLength(0);
    // The free part moves rigidly as before.
    nextPointer();
    t.down(ctx, at(0.06, 0));
    t.move(ctx, [at(0.07, 0.01)]);
    t.up(ctx, at(0.07, 0.01), 'up');
    expect(ctx.commits.map((c) => c.label)).toEqual(['Move part']);
    // Escape during a mechanism drag cancels it.
    calls.length = 0;
    nextPointer();
    t.down(ctx, at(0.02, 0));
    t.move(ctx, [at(0.02, 0.01, { y: 0 })]);
    t.escape(ctx);
    expect(calls.at(-1)).toBe('end false');
  });
});

describe('drivers and motion', () => {
  it('Drive a pinned crank: a mechanism driver and a motion study; the range can be edited in one step', async () => {
    const { createDriveCommand, isDrivable, motionRangeCommand } = await import('../src/mechanism.ts');
    const { d, ids } = parts([seg(0, 0, 0.03, 0.01)]);
    const pin = pinJointCommand(d, {
      kind: 'revolute',
      a: d.model.groundBodyId,
      b: ids[0]!,
      at: { x: 0, y: 0 },
    });
    const d1 = applyCommand(d, pin.command).doc;
    const j = d1.model.joints[0]!;
    expect(isDrivable(j)).toBe(true);
    const drive = createDriveCommand(d1, { jointId: j.id });
    if (typeof drive === 'string') throw new Error(drive);
    const d2 = applyCommand(d1, drive.command).doc;
    expectValid(d2);
    expect(d2.model.drivers[0]).toMatchObject({ jointId: j.id, coordinate: 'angle', purpose: 'mechanism' });
    expect(d2.studies[0]).toMatchObject({ kind: 'motion', steps: 72 });
    expect(createDriveCommand(d2, { jointId: j.id })).toMatch(/already driven/);
    const cmd = motionRangeCommand(d2, drive.studyId, { from: 0, to: Math.PI, steps: 18 });
    if (typeof cmd === 'string') throw new Error(cmd);
    const d3 = applyCommand(d2, cmd).doc;
    expect(d3.model.drivers[0]!.law).toEqual({ kind: 'linear', start: 0, end: Math.PI });
    expect(d3.studies[0]!.steps).toBe(18);
    expect(motionRangeCommand(d2, drive.studyId, { from: 1, to: 1, steps: 4 })).toMatch(/two different ends/);
    expect(isDrivable({ ...j, kind: 'fixed', relativeAngle: 0 } as Joint)).toBe(false);
  });
});

describe('what a study reads', () => {
  it('a motion reads every measurement (later ones too); a sweep reads the ones chosen', async () => {
    const { studyMeasurementIds } = await import('../src/study.ts');
    const d = docWith([], []);
    const m = {
      kind: 'position' as const,
      id: ulid(),
      name: 'P',
      point: { kind: 'world' as const, x: 0, y: 0 },
    };
    const withM = applyCommand(d, { type: 'add', measurements: [m] }).doc;
    const base = {
      id: ulid(),
      name: 'x',
      driverIds: [ulid()] as [string],
      range: [0, 1] as [number, number],
      steps: 4,
      onInvalid: 'continue' as const,
    };
    expect(studyMeasurementIds(withM, { ...base, kind: 'motion', measurementIds: [] })).toEqual([m.id]);
    expect(studyMeasurementIds(withM, { ...base, kind: 'sweep', measurementIds: [] })).toEqual([]);
  });
});

describe('pinning hand-drawn parts', () => {
  const ink = (pts: [number, number][]) => ({
    id: ulid(),
    sampleLayout: 'x,y,t,p' as const,
    samples: pts.flatMap(([x, y], i) => [x, y, i * 8, -1]),
    style: { color: '#1f1d1a', width: 0.0005 },
  });
  /** Two pen strokes as parts whose ends nearly meet: (0.02, 0) and (0.0215, 0.0002). */
  function sketched(loose: ReturnType<typeof ink>[] = []) {
    const s1 = ink([
      [0, 0],
      [0.01, 0.0004],
      [0.02, 0],
    ]);
    const s2 = ink([
      [0.0215, 0.0002],
      [0.03, 0.006],
      [0.04, 0.01],
    ]);
    let d = docWith([s1, s2, ...loose], []);
    const ids: string[] = [];
    for (const s of [s1, s2]) {
      const P = makePartCommand(d, [s.id])!;
      d = applyCommand(d, P.command).doc;
      ids.push(P.bodyId);
    }
    return { d, ids };
  }

  it('ends that nearly meet: the pin goes midway and joins exactly those two parts', () => {
    const { d, ids } = sketched();
    const ctx = fakeCtx(d);
    const t = new JointTool('pin');
    t.up(ctx, at(0.0225, 0.001), 'up'); // a little off both ends (within 12 px = 3 mm)
    const j = ctx.doc.model.joints[0]!;
    if (j.kind !== 'revolute') throw new Error();
    expect(new Set([j.bodyA, j.bodyB])).toEqual(new Set(ids));
    near(pt(ctx.doc, j.bodyA, j.pointA), { x: 0.02075, y: 0.0001 });
    near(pt(ctx.doc, j.bodyB, j.pointB), { x: 0.02075, y: 0.0001 });
  });

  it('a finger gets twice the reach; a mouse at the same distance does not reach', () => {
    const { d } = sketched();
    const finger = fakeCtx(d);
    new JointTool('pin').up(finger, at(0.0208, 0.0045, { kind: 'touch' }), 'up'); // ~4.4 mm away: 17.6 px
    expect(finger.doc.model.joints).toHaveLength(1);
    nextPointer();
    const mouse = fakeCtx(d);
    new JointTool('pin').up(mouse, at(0.0208, 0.0045), 'up');
    expect(mouse.doc.model.joints).toHaveLength(0);
  });

  it('a part end next to loose ink pins the part to the ground there', () => {
    const groundMark = ink([
      [-0.0006, -0.0004],
      [-0.01, -0.005],
    ]);
    const { d, ids } = sketched([groundMark]);
    const ctx = fakeCtx(d);
    new JointTool('pin').up(ctx, at(0, -0.0008), 'up');
    const j = ctx.doc.model.joints[0]!;
    expect(j).toMatchObject({ bodyA: d.model.groundBodyId, bodyB: ids[0] });
    if (j.kind !== 'revolute') throw new Error();
    near(pt(ctx.doc, j.bodyB, j.pointB), { x: -0.0003, y: -0.0002 });
  });
});

describe('joint range limits', () => {
  it('set, replace and clear limits in one step each; bad ranges are refused', async () => {
    const { jointLimitsCommand } = await import('../src/joints.ts');
    const { d, ids } = parts([seg(0, 0, 0.03, 0)]);
    const d1 = applyCommand(
      d,
      pinJointCommand(d, { kind: 'revolute', a: d.model.groundBodyId, b: ids[0]!, at: { x: 0, y: 0 } })
        .command,
    ).doc;
    const id = d1.model.joints[0]!.id;
    const d2 = applyCommand(d1, jointLimitsCommand(d1, id, { min: -0.5, max: 1 })).doc;
    expectValid(d2);
    expect(d2.model.joints[0]!.limits).toEqual({ min: -0.5, max: 1 });
    const d3 = applyCommand(d2, jointLimitsCommand(d2, id, { max: 2 })).doc;
    expect(d3.model.joints[0]!.limits).toEqual({ max: 2 });
    const d4 = applyCommand(d3, jointLimitsCommand(d3, id, null)).doc;
    expect(d4.model.joints[0]!.limits).toBeUndefined();
    expectValid(d4);
    expect(() => jointLimitsCommand(d1, id, { min: 1, max: 1 })).toThrow(/below the upper/);
    // Limits reach the solver model.
    expect(buildSolverModel(d2).model.joints[0]).toMatchObject({ limits: { min: -0.5, max: 1 } });
  });
});

describe('a joint range is its motion (owner feedback, G3)', () => {
  it('Drive sweeps over the range; changing the range of a driven joint changes its motion', async () => {
    const { jointLimitsCommand } = await import('../src/joints.ts');
    const { createDriveCommand } = await import('../src/mechanism.ts');
    const { d, ids } = parts([seg(0, 0, 0.03, 0)]);
    let doc = applyCommand(
      d,
      pinJointCommand(d, { kind: 'revolute', a: d.model.groundBodyId, b: ids[0]!, at: { x: 0, y: 0 } })
        .command,
    ).doc;
    const id = doc.model.joints[0]!.id;
    doc = applyCommand(doc, jointLimitsCommand(doc, id, { min: -0.5, max: 1 })).doc;
    const drive = createDriveCommand(doc, { jointId: id });
    if (typeof drive === 'string') throw new Error(drive);
    doc = applyCommand(doc, drive.command).doc;
    expect(doc.model.drivers[0]!.law).toEqual({ kind: 'linear', start: -0.5, end: 1 });
    doc = applyCommand(doc, jointLimitsCommand(doc, id, { min: 0, max: 2 })).doc;
    expect(doc.model.drivers[0]!.law).toEqual({ kind: 'linear', start: 0, end: 2 });
    expectValid(doc);
    // One end only: from where the joint is now to that end.
    const one = applyCommand(doc, jointLimitsCommand(doc, id, { max: 0.7 })).doc;
    const free = { ...one, model: { ...one.model, drivers: [] }, studies: [] };
    const d2 = createDriveCommand(free, { jointId: id });
    if (typeof d2 === 'string') throw new Error(d2);
    expect(applyCommand(free, d2.command).doc.model.drivers[0]!.law).toEqual({
      kind: 'linear',
      start: 0,
      end: 0.7,
    });
  });
});

describe('range dial', () => {
  it('angle: the arm points at the part; dial angles map to coordinates, unwrapped and snapped', async () => {
    const { rangeDialFor, coordinateAtDialAngle, dialAngle, dialTarget } =
      await import('../src/range-dial.ts');
    const { d, ids } = parts([seg(0, 0, 0, 0.04)]); // a link pointing up from its pin
    const doc = applyCommand(
      d,
      pinJointCommand(d, { kind: 'revolute', a: d.model.groundBodyId, b: ids[0]!, at: { x: 0, y: 0 } })
        .command,
    ).doc;
    const dial = rangeDialFor(doc, doc.model.joints[0]!.id);
    if (typeof dial === 'string') throw new Error(dial);
    expect(dial.kind).toBe('angle');
    expect(dial.ref).toBeCloseTo(Math.PI / 2, 9);
    expect(dial.current).toBeCloseTo(0, 12);
    expect(dialAngle(dial, 0.3)).toBeCloseTo(Math.PI / 2 + 0.3, 12);
    // Pointing right is a quarter turn clockwise: −90°, or +270° when the handle came from 200°.
    expect(coordinateAtDialAngle(dial, 0, 0)).toBeCloseTo(-Math.PI / 2, 12);
    expect(coordinateAtDialAngle(dial, 0, (200 * Math.PI) / 180)).toBeCloseTo((3 * Math.PI) / 2, 12);
    const step = (5 * Math.PI) / 180;
    expect(coordinateAtDialAngle(dial, Math.PI / 2 + 0.051, 0, step)).toBeCloseTo(step, 12); // 2.9° → 5°
    // Preview target: the grab point turned by the coordinate change about the pin.
    near(dialTarget(dial, Math.PI / 2), { x: -dial.grab.y, y: dial.grab.x }, 1e-12);
  });

  it('line: a slider dial runs along the guide; a path joint has none', async () => {
    const { rangeDialFor, dialTarget, lineTrack } = await import('../src/range-dial.ts');
    const { sliderJointCommand } = await import('../src/joints.ts');
    const guide = seg(0, 0, 0.1, 0.1);
    const { d, ids } = parts([circle(0.04, 0.04, 0.005)], [guide]);
    const doc = applyCommand(d, sliderJointCommand(d, { slider: ids[0]!, guideId: guide.id }).command).doc;
    const dial = rangeDialFor(doc, doc.model.joints.at(-1)!.id);
    if (typeof dial === 'string') throw new Error(dial);
    expect(dial.kind).toBe('line');
    expect(dial.ref).toBeCloseTo(Math.PI / 4, 9);
    const t = dialTarget(dial, dial.current + Math.SQRT2 * 0.01);
    near(t, { x: dial.grab.x + 0.01, y: dial.grab.y + 0.01 }, 1e-12);
    const tr = lineTrack(dial, [dial.current - 0.2, dial.current + 0.1]);
    expect(tr.lo).toBeLessThan(dial.current - 0.2);
    expect(tr.hi).toBeGreaterThan(dial.current + 0.1);
    expect(rangeDialFor(doc, 'nope')).toMatch(/no longer exists/);
  });
});

describe('pin in slot: which part is the pin', () => {
  it('a crank tip lying on the slotted lever is the crank, not the lever', () => {
    const lever = seg(0, 0, 0, 0.05);
    const crank = seg(0, 0.02, 0, 0.03); // its tip (0, 0.03) lies on the lever's line
    const { d, ids } = parts([lever, crank]);
    const ctx = fakeCtx(d);
    const t = new JointTool('slot');
    t.up(ctx, at(0, 0.03), 'up');
    nextPointer();
    t.up(ctx, at(0, 0.045), 'up'); // the lever as the slot
    expect(ctx.doc.model.joints[0]).toMatchObject({ kind: 'pinInSlot', bodyA: ids[0], bodyB: ids[1] });
  });
});

describe('select tool double tap', () => {
  it('a second tap on the same item opens its details and keeps it selected, even when adding', () => {
    const { d, ids } = parts([seg(0, 0, 0.1, 0)]);
    const ctx = fakeCtx(d);
    let shown = 0;
    ctx.showDetails = () => shown++;
    const t = new SelectTool();
    const tap = (ms: number, shift = false) => {
      const p = at(0.05, 0, { t: ms, shift });
      t.down(ctx, p);
      t.up(ctx, p, 'up');
      nextPointer();
    };
    tap(0);
    expect(shown).toBe(0);
    tap(250);
    expect(shown).toBe(1);
    expect(ctx.selected).toEqual(ids);
    tap(2000);
    tap(3000); // too slow: two single taps
    expect(shown).toBe(1);
    tap(5000, true);
    tap(5200, true); // Select more: the double tap does not toggle it back off
    expect(shown).toBe(2);
    expect([...ctx.selection]).toEqual(ids);
  });
});

describe('three links meeting at one point (owner feedback: hand-drawn six-bar)', () => {
  it('one pin tap joins all three; a neighbouring joint is not swept in', () => {
    const coupler = seg(0, 0, 0.04, 0.02);
    const rocker = seg(0.0401, 0.0202, 0.04, -0.02);
    const rod = seg(0.0399, 0.0198, 0.08, 0.02);
    const other = seg(0.06, 0.02, 0.08, 0.05); // its end is 20 mm away
    const { d, ids } = parts([coupler, rocker, rod, other]);
    const ctx = fakeCtx(d);
    new JointTool('pin').up(ctx, at(0.04, 0.02), 'up');
    expect(ctx.commits.map((c) => c.label)).toEqual(['Add pin (3 parts)']);
    const js = ctx.doc.model.joints;
    expect(js).toHaveLength(2);
    const joined = new Set(js.flatMap((j) => [j.bodyA, j.bodyB]));
    expect(joined).toEqual(new Set(ids.slice(0, 3)));
    expectValid(ctx.doc);
    // The real solver sees one compound pin: three links, two pin joints.
    expect(buildSolverModel(ctx.doc).model.joints).toHaveLength(2);
  });
});

describe('belts and racks (ADR-014)', () => {
  it('an open belt turns both pulleys the same way; crossed, opposite ways; unpinned pulleys get axles', () => {
    const { d, ids } = parts([circle(0, 0, 0.02), circle(0.1, 0, 0.01)]);
    const [a, b] = d.sketch.primitives;
    const open = applyCommand(
      d,
      beltJointCommand(d, { circleA: a!.id, circleB: b!.id, crossed: false }).command,
    ).doc;
    expectValid(open);
    const js = added(d, open);
    expect(js.map((j) => j.kind)).toEqual(['revolute', 'revolute', 'belt']);
    expect(js[2]).toMatchObject({
      radiusA: 0.02,
      radiusB: 0.01,
      crossed: false,
      bodyA: ids[0],
      bodyB: ids[1],
    });
    const m = buildSolverModel(open);
    expect(m.issues).toEqual([]);
    // Open belt: the internal-mesh (same direction) gear equation in the solver.
    expect(m.model.joints.at(-1)).toMatchObject({
      kind: 'gear',
      mesh: 'internal',
      radiusA: 0.02,
      radiusB: 0.01,
    });
    const crossed = applyCommand(
      d,
      beltJointCommand(d, { circleA: a!.id, circleB: b!.id, crossed: true, style: 'chain' }).command,
    ).doc;
    expect(buildSolverModel(crossed).model.joints.at(-1)).toMatchObject({ kind: 'gear', mesh: 'external' });
    expect(jointLabel(crossed, crossed.model.joints.at(-1)!, ids[0]!)).toBe('Chain to Part 2');
    // Overlapping pulleys cannot carry a crossed belt.
    const { d: close } = parts([circle(0, 0, 0.02), circle(0.03, 0, 0.02)]);
    expect(() =>
      beltJointCommand(close, {
        circleA: close.sketch.primitives[0]!.id,
        circleB: close.sketch.primitives[1]!.id,
        crossed: true,
      }),
    ).toThrow(/apart/);
  });

  it('rack and pinion: pinion pinned, rack set sliding along its line, the direction from the contact side', () => {
    // Pinion r = 20 mm at the origin; rack pitch line along y = −20 mm (below the pinion).
    const { d, ids } = parts([circle(0, 0, 0.02), seg(-0.06, -0.02, 0.06, -0.02)]);
    const [c, line] = d.sketch.primitives;
    const d2 = applyCommand(d, rackJointCommand(d, { circle: c!.id, rackLine: line!.id }).command).doc;
    expectValid(d2);
    const js = added(d, d2);
    expect(js.map((j) => j.kind)).toEqual(['revolute', 'prismatic', 'rackPinion']);
    const rp = js[2]!;
    if (rp.kind !== 'rackPinion') throw new Error();
    // Below the centre, a counter-clockwise turn moves the contact point (and the rack) +x.
    expect(rp.axisAngle).toBeCloseTo(0, 12);
    expect(rp.radius).toBeCloseTo(0.02, 12);
    expect(rp.bodyA).toBe(ids[0]);
    expect(rp.bodyB).toBe(ids[1]);
    expect(buildSolverModel(d2).issues).toEqual([]);
    expect(jointLabel(d2, rp, ids[0]!)).toBe('Pinion for rack Part 2');
    // Above the pinion the rack runs the other way.
    const { d: up } = parts([circle(0, 0, 0.02), seg(-0.06, 0.02, 0.06, 0.02)]);
    const r2 = added(
      up,
      applyCommand(
        up,
        rackJointCommand(up, { circle: up.sketch.primitives[0]!.id, rackLine: up.sketch.primitives[1]!.id })
          .command,
      ).doc,
    ).at(-1)!;
    if (r2.kind !== 'rackPinion') throw new Error();
    expect(Math.cos(r2.axisAngle)).toBeCloseTo(-1, 12);
    // A line drawn near the circle (as by hand) meshes where it is drawn: its distance is the pitch radius.
    const { d: near } = parts([circle(0, 0, 0.02), seg(-0.06, -0.022, 0.06, -0.022)]);
    const rn = applyCommand(
      near,
      rackJointCommand(near, {
        circle: near.sketch.primitives[0]!.id,
        rackLine: near.sketch.primitives[1]!.id,
      }).command,
    ).doc.model.joints.at(-1)!;
    expect(rn).toMatchObject({ kind: 'rackPinion' });
    expect((rn as { radius: number }).radius).toBeCloseTo(0.022, 12);
    // A line far from the pitch circle is refused with distances.
    const { d: off } = parts([circle(0, 0, 0.02), seg(-0.06, -0.045, 0.06, -0.045)]);
    expect(() =>
      rackJointCommand(off, { circle: off.sketch.primitives[0]!.id, rackLine: off.sketch.primitives[1]!.id }),
    ).toThrow(/45\.0 mm from the pinion's centre/);
  });

  it('owner case: a pen-drawn pinion with two opposing pen-drawn racks, joined in two taps each', () => {
    const ring = stroke(
      Array.from({ length: 41 }, (_, k): [number, number] => {
        const t = (2 * Math.PI * k) / 40;
        const r = 0.02 + 0.0003 * Math.sin(5 * t);
        return [r * Math.cos(t), r * Math.sin(t)];
      }),
    );
    // Racks drawn by hand, a little off the circle (21 and 19 mm from the centre).
    const low = stroke([
      [-0.08, -0.021],
      [0, -0.0212],
      [0.08, -0.021],
    ]);
    const high = stroke([
      [-0.08, 0.019],
      [0, 0.0188],
      [0.08, 0.019],
    ]);
    let d = docWith([ring, low, high], []);
    const ids: string[] = [];
    for (const st of [ring, low, high]) {
      const P = makePartCommand(d, [st.id])!;
      d = applyCommand(d, P.command).doc;
      ids.push(P.bodyId);
    }
    const ctx = fakeCtx(d);
    const t = new JointTool('rack');
    t.up(ctx, at(0.02, 0), 'up'); // the pinion's ink
    nextPointer();
    t.up(ctx, at(0.05, -0.021), 'up'); // the low rack's ink
    nextPointer();
    t.up(ctx, at(-0.02, 0), 'up');
    nextPointer();
    t.up(ctx, at(-0.05, 0.019), 'up');
    expect(ctx.commits.map((c) => c.label)).toEqual(['Add rack and pinion', 'Add rack and pinion']);
    const racks = ctx.doc.model.joints.filter((j) => j.kind === 'rackPinion');
    expect(racks.map((r) => (r as { radius: number }).radius * 1000).map((x) => Math.round(x))).toEqual([
      21, 19,
    ]);
    // One axle for the pinion, one guide per rack; the fitted circle is reused, and the ink is as drawn.
    expect(ctx.doc.model.joints.filter((j) => j.kind === 'revolute')).toHaveLength(1);
    expect(ctx.doc.model.joints.filter((j) => j.kind === 'prismatic')).toHaveLength(2);
    expect(ctx.doc.sketch.primitives.filter((x) => x.kind === 'circle')).toHaveLength(1);
    expect(buildSolverModel(ctx.doc).issues).toEqual([]);
    expectValid(ctx.doc);
  });

  it('gears drawn not quite touching mesh at the drawn ratio', () => {
    // Radii 20 and 10 mm, centres 34 mm apart (30 needed): within 25%, scaled to touch.
    const { d } = parts([circle(0, 0, 0.02), circle(0.034, 0, 0.01)]);
    const r = gearJointCommand(d, {
      circleA: d.sketch.primitives[0]!.id,
      circleB: d.sketch.primitives[1]!.id,
    });
    const g = applyCommand(d, r.command).doc.model.joints.find((j) => j.kind === 'gear')!;
    expect(g).toMatchObject({ mesh: 'external' });
    const { radiusA, radiusB } = g as { radiusA: number; radiusB: number };
    expect(radiusA / radiusB).toBeCloseTo(2, 12);
    expect(radiusA + radiusB).toBeCloseTo(0.034, 12);
  });

  it('the Joint tool builds a crossed belt and a rack in two taps each', () => {
    const { d } = parts([circle(0, 0, 0.02), circle(0.1, 0, 0.01)]);
    const ctx = fakeCtx(d);
    const belt = new JointTool('crossed');
    belt.up(ctx, at(0.02, 0), 'up');
    nextPointer();
    belt.up(ctx, at(0.11, 0), 'up');
    expect(ctx.commits.map((c) => c.label)).toEqual(['Add crossed belt']);
    expect(ctx.doc.model.joints.at(-1)).toMatchObject({ kind: 'belt', crossed: true });
    const { d: rd } = parts([circle(0, 0, 0.02), seg(-0.06, -0.02, 0.06, -0.02)]);
    const rctx = fakeCtx(rd);
    const rack = new JointTool('rack');
    rack.up(rctx, at(0, 0.02), 'up');
    nextPointer();
    rack.up(rctx, at(0.04, -0.02), 'up');
    expect(rctx.commits.map((c) => c.label)).toEqual(['Add rack and pinion']);
  });
});

describe('jointLabels', () => {
  it('numbers joints that read the same, in order, and leaves the others alone', () => {
    const { d, ids } = parts([seg(0, 0, 0.03, 0), seg(0.03, 0, 0.06, 0)]);
    const g = d.model.groundBodyId;
    const joint = (kind: 'revolute' | 'fixed', a: string, b: string): Joint =>
      ({ kind, id: ulid(), bodyA: a, bodyB: b, purpose: 'mechanism' }) as Joint;
    const js = [
      joint('revolute', g, ids[0]!),
      joint('revolute', ids[0]!, ids[1]!),
      joint('revolute', g, ids[0]!),
      joint('fixed', g, ids[0]!),
    ];
    expect([...jointLabels(d, js, ids[0]!).values()]).toEqual([
      'Pin to ground 1',
      'Pin to Part 2',
      'Pin to ground 2',
      'Weld to ground',
    ]);
  });

  it('never makes a number that another label already reads as', () => {
    const { d, ids } = parts([seg(0, 0, 0.03, 0), seg(0.03, 0, 0.06, 0), seg(0.06, 0, 0.09, 0)]);
    const named = {
      ...d,
      model: {
        ...d.model,
        bodies: d.model.bodies.map((b) => (b.id === ids[1] ? { ...b, name: 'ground 1' } : b)),
      },
    } as ProjectDocument;
    const pin = (b: string) =>
      ({ kind: 'revolute', id: ulid(), bodyA: ids[0]!, bodyB: b, purpose: 'mechanism' }) as Joint;
    const g = d.model.groundBodyId;
    const labels = [...jointLabels(named, [pin(g), pin(ids[1]!), pin(g)], ids[0]!).values()];
    expect(new Set(labels).size).toBe(3);
    expect(labels[1]).toBe('Pin to ground 1');
  });
});
