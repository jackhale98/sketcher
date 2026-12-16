/**
 * Brown's 507 Mechanical Movements (1868) as a test bench (owner request, G3): a spread of the
 * planar movements built with the app's own authoring commands, driven through the real solver
 * (WASM), and checked against closed-form kinematics. Numbers are Brown's movement numbers.
 * Movements the app cannot model yet are listed in docs/testing/brown-507.md, not here.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Primitive, ProjectDocument, Stroke } from '@mechsketch/schema';
import {
  applyCommand,
  bodyById,
  bodyPointToWorld,
  createDocument,
  createDriveCommand,
  createSolverClient,
  curvedSlotJointCommand,
  evaluateStudyWithSolver,
  beltJointCommand,
  gearJointCommand,
  rackJointCommand,
  groundPartCommand,
  makePartCommand,
  motionRangeCommand,
  pinJointCommand,
  sliderJointCommand,
  slotJointCommand,
  studySeries,
  ulid,
  worldToLocal,
  addLayerCommand,
  moveToLayerCommand,
  freeRopeBodies,
  freeFollower,
  guideFollowerCommand,
  guideAlongRopeCommand,
  ropeCommand,
  sideFromTap,
  type RopeStopSpec,
  type Command,
  type Point,
  type PortLike,
  type SolverApi,
  type SolverRequest,
  type StudyResult,
} from '@mechsketch/app-core';
import { createHandler } from '../src/lib/solver/handler.ts';
import * as wasm from '../src/lib/solver/generated/kinematics.js';

let solver: SolverApi;
beforeAll(() => {
  wasm.initSync({
    module: readFileSync(join(import.meta.dirname, '../src/lib/solver/generated/kinematics_bg.wasm')),
  });
  const handle = createHandler(wasm);
  const listeners: ((ev: { data: unknown }) => void)[] = [];
  solver = createSolverClient({
    postMessage: (msg: unknown) =>
      queueMicrotask(() => {
        const out = handle(msg as SolverRequest);
        for (const l of listeners) l({ data: out.response });
      }),
    addEventListener: (_t: 'message', l: (ev: { data: unknown }) => void) => listeners.push(l),
    removeEventListener: () => undefined,
  } as unknown as PortLike);
});

/** Millimetres to metres. */
const mm = (v: number) => v / 1000;
const P = (x: number, y: number): Point => ({ x: mm(x), y: mm(y) });
const deg = (d: number) => (d * Math.PI) / 180;

const seg = (a: [number, number], b: [number, number]): Primitive => ({
  kind: 'segment',
  id: ulid(),
  start: P(...a),
  end: P(...b),
});
const circle = (c: [number, number], r: number): Primitive => ({
  kind: 'circle',
  id: ulid(),
  center: P(...c),
  radius: mm(r),
});
const strokeOf = (pts: [number, number][]): Stroke => ({
  id: ulid(),
  sampleLayout: 'x,y,t,p',
  samples: pts.flatMap(([x, y], i) => [mm(x), mm(y), i * 8, -1]),
  style: { color: '#1f1d1a', width: 0.0005 },
});

/** A mechanism built the way the app builds one: loose ink, Make part, then joint commands. */
class Bench {
  doc: ProjectDocument = createDocument();
  run(cmd: Command) {
    this.doc = applyCommand(this.doc, cmd).doc;
  }
  /** Loose geometry: it belongs to the ground. */
  loose(...prims: Primitive[]) {
    this.run({ type: 'add', primitives: prims });
    return prims;
  }
  /** A part made from new geometry. */
  part(prims: Primitive[], strokes: Stroke[] = []): string {
    this.run({ type: 'add', primitives: prims, strokes });
    const m = makePartCommand(this.doc, [...prims.map((p) => p.id), ...strokes.map((s) => s.id)])!;
    this.run(m.command);
    return m.bodyId;
  }
  get ground() {
    return this.doc.model.groundBodyId;
  }
  pin(a: string, b: string, at: [number, number]) {
    const r = pinJointCommand(this.doc, { kind: 'revolute', a, b, at: P(...at) });
    this.run(r.command);
    return r.jointId;
  }
  fix(body: string) {
    this.run(groundPartCommand(this.doc, body).command);
  }
  slider(body: string, guide: Primitive) {
    const r = sliderJointCommand(this.doc, { slider: body, guideId: guide.id });
    this.run(r.command);
    return r.jointId;
  }
  slot(pinBody: string, at: [number, number], slot: Primitive) {
    const r = slotJointCommand(this.doc, { pinBody, at: P(...at), slotId: slot.id });
    this.run(r.command);
    return r.jointId;
  }
  curvedSlot(pinBody: string, at: [number, number], stroke: Stroke) {
    const r = curvedSlotJointCommand(this.doc, { pinBody, at: P(...at), path: { strokeId: stroke.id } });
    this.run(r.command);
    return r.jointId;
  }
  gears(a: Primitive, b: Primitive) {
    this.run(gearJointCommand(this.doc, { circleA: a.id, circleB: b.id }).command);
  }
  belt(a: Primitive, b: Primitive, crossed: boolean) {
    this.run(beltJointCommand(this.doc, { circleA: a.id, circleB: b.id, crossed }).command);
  }
  rack(pinion: Primitive, line: Primitive) {
    this.run(rackJointCommand(this.doc, { circle: pinion.id, rackLine: line.id }).command);
  }
  /** The slider joining a part to the ground. */
  groundSlider(body: string) {
    return this.doc.model.joints.find(
      (j) => j.kind === 'prismatic' && j.bodyA === this.ground && j.bodyB === body,
    )!.id;
  }
  /** The pin joining a part to the ground (made by gears, or by pin()). */
  groundPin(body: string) {
    return this.doc.model.joints.find(
      (j) => j.kind === 'revolute' && j.bodyA === this.ground && j.bodyB === body,
    )!.id;
  }
  /** Drive a joint from..to (rad or m, as its coordinate reads now) and sample the motion. */
  async drive(jointId: string, from: number, to: number, steps: number): Promise<StudyResult> {
    const d = createDriveCommand(this.doc, { jointId });
    if (typeof d === 'string') throw new Error(d);
    this.run(d.command);
    const m = motionRangeCommand(this.doc, d.studyId, { from, to, steps });
    if (typeof m === 'string') throw new Error(m);
    this.run(m);
    return evaluateStudyWithSolver(solver, this.doc, d.studyId);
  }
  /** Where a point drawn at `at` on a part is at sample i (mm). */
  track(r: StudyResult, body: string, at: [number, number]): (i: number) => Point {
    const local = worldToLocal(bodyById(this.doc, body)!.pose, P(...at));
    return (i) => {
      const pose = r.frames[i]?.get(body);
      if (!pose) throw new Error(`sample ${i} not solved: ${r.stop?.detail ?? r.message ?? ''}`);
      const w = bodyPointToWorld(pose, local.x, local.y);
      return { x: w.x * 1000, y: w.y * 1000 };
    };
  }
  angle(r: StudyResult, body: string): (i: number) => number {
    const t0 = bodyById(this.doc, body)!.pose.theta;
    return (i) => r.frames[i]!.get(body)!.theta - t0;
  }
}

const allSolved = (r: StudyResult) => {
  expect(r.message, r.message).toBeUndefined();
  expect(r.stop, r.stop?.text).toBeUndefined();
  expect(r.codes.every((c) => c === 0)).toBe(true);
};
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

describe("Brown's 507: cranks, yokes and slotted levers", () => {
  it('92 crank and connecting rod: the slider follows r·cosθ + √(L² − r²·sin²θ) over a full turn', async () => {
    const b = new Bench();
    const guide = b.loose(seg([-20, 0], [140, 0]))[0]!;
    const crank = b.part([seg([0, 0], [20, 0])]);
    const rod = b.part([seg([20, 0], [80, 0])]);
    const block = b.part([circle([80, 0], 6)]);
    const drive = b.pin(b.ground, crank, [0, 0]);
    b.pin(crank, rod, [20, 0]);
    b.pin(rod, block, [80, 0]);
    b.slider(block, guide);
    const r = await b.drive(drive, 0, 2 * Math.PI, 72);
    allSolved(r);
    const x = b.track(r, block, [80, 0]);
    for (const i of range(73)) {
      const t = r.coords[i]!;
      expect(x(i).x).toBeCloseTo(20 * Math.cos(t) + Math.sqrt(60 ** 2 - (20 * Math.sin(t)) ** 2), 4);
      expect(x(i).y).toBeCloseTo(0, 6);
    }
  });

  it('93 crank with slotted yoke (Scotch yoke): the yoke moves exactly r·cosθ', async () => {
    const b = new Bench();
    const guide = b.loose(seg([0, -40], [140, -40]))[0]!;
    const crank = b.part([seg([0, 0], [20, 0])]);
    const slot = seg([20, -30], [20, 30]);
    const yoke = b.part([slot, seg([20, -40], [90, -40])]);
    const drive = b.pin(b.ground, crank, [0, 0]);
    b.slider(yoke, guide);
    b.slot(crank, [20, 0], slot);
    const r = await b.drive(drive, 0, 2 * Math.PI, 72);
    allSolved(r);
    const y = b.track(r, yoke, [90, -40]);
    for (const i of range(73)) expect(y(i).x - 90).toBeCloseTo(20 * Math.cos(r.coords[i]!) - 20, 4);
  });

  it('100 quick-return crank: the lever swings ±30° and returns twice as fast as it cuts', async () => {
    // Lever pivot O (0,0), slot along the lever; crank centre 50 mm above O, crank 25 mm.
    const b = new Bench();
    const slot = seg([0, 0], [0, 100]);
    const lever = b.part([slot]);
    const crank = b.part([seg([0, 50], [0, 75])]);
    b.pin(b.ground, lever, [0, 0]);
    const drive = b.pin(b.ground, crank, [0, 50]);
    b.slot(crank, [0, 75], slot);
    const r = await b.drive(drive, 0, 2 * Math.PI, 360);
    allSolved(r);
    const phi = b.angle(r, lever);
    const swings = range(361).map(phi);
    expect(Math.max(...swings)).toBeCloseTo(deg(30), 3);
    expect(Math.min(...swings)).toBeCloseTo(-deg(30), 3);
    // Steps from one extreme to the other, each way: 240° of crank turn against 120°.
    const iMax = swings.indexOf(Math.max(...swings));
    const iMin = swings.indexOf(Math.min(...swings));
    const oneWay = (iMin - iMax + 360) % 360;
    expect(Math.max(oneWay, 360 - oneWay) / Math.min(oneWay, 360 - oneWay)).toBeCloseTo(2, 1);
  });

  it('231 drag link: a double-crank four-bar turns the follower a full turn for each crank turn', async () => {
    // Ground 20, crank 50, coupler 60, follower 55 (Grashof, shortest link fixed).
    const A: [number, number] = [0, 50];
    const O2: [number, number] = [20, 0];
    // B: 60 from A and 55 from O2 (the upper intersection).
    const d = Math.hypot(O2[0] - A[0], O2[1] - A[1]);
    const a = (60 ** 2 - 55 ** 2 + d * d) / (2 * d);
    const h = Math.sqrt(60 ** 2 - a * a);
    const ux = (O2[0] - A[0]) / d;
    const uy = (O2[1] - A[1]) / d;
    const B: [number, number] = [A[0] + a * ux - h * uy, A[1] + a * uy + h * ux];
    const b = new Bench();
    const crank = b.part([seg([0, 0], A)]);
    const coupler = b.part([seg(A, B)]);
    const follower = b.part([seg(O2, B)]);
    const drive = b.pin(b.ground, crank, [0, 0]);
    b.pin(crank, coupler, A);
    b.pin(coupler, follower, B);
    b.pin(b.ground, follower, O2);
    const r = await b.drive(drive, 0, 2 * Math.PI, 144);
    allSolved(r);
    const psi = b.angle(r, follower);
    let total = 0;
    for (const i of range(144)) {
      const dpsi = psi(i + 1) - psi(i);
      total += Math.atan2(Math.sin(dpsi), Math.cos(dpsi));
    }
    expect(total).toBeCloseTo(2 * Math.PI, 3);
  });

  it('344 oscillating engine: the trunnioned cylinder always points at the crank pin', async () => {
    const b = new Bench();
    const crank = b.part([seg([0, 0], [20, 0])]);
    const rod = b.part([seg([20, 0], [60, 0])]);
    const bore = seg([50, 0], [100, 0]);
    const cylinder = b.part([bore]);
    const drive = b.pin(b.ground, crank, [0, 0]);
    b.pin(crank, rod, [20, 0]);
    b.pin(b.ground, cylinder, [100, 0]);
    b.slider(rod, bore);
    const r = await b.drive(drive, 0, 2 * Math.PI, 72);
    allSolved(r);
    const phi = b.angle(r, cylinder);
    for (const i of range(73)) {
      const t = r.coords[i]!;
      const want = Math.atan2(20 * Math.sin(t), 20 * Math.cos(t) - 100) - Math.PI;
      const err = Math.atan2(Math.sin(phi(i) - want), Math.cos(phi(i) - want));
      expect(err).toBeCloseTo(0, 6);
    }
  });
});

describe("Brown's 507: straight-line motions and drawing instruments", () => {
  it("335 Watt's parallel motion: the coupler's middle stays within 0.5% of its travel of a straight line", async () => {
    const b = new Bench();
    const left = b.part([seg([-50, 0], [0, 0])]);
    const link = b.part([seg([0, 0], [0, 20])]);
    const right = b.part([seg([0, 20], [50, 20])]);
    const drive = b.pin(b.ground, left, [-50, 0]);
    b.pin(left, link, [0, 0]);
    b.pin(link, right, [0, 20]);
    b.pin(b.ground, right, [50, 20]);
    const r = await b.drive(drive, -deg(10), deg(10), 40);
    allSolved(r);
    const p = b.track(r, link, [0, 10]);
    const xs = range(41).map((i) => p(i).x);
    const ys = range(41).map((i) => p(i).y);
    const travel = Math.max(...ys) - Math.min(...ys);
    expect(travel).toBeGreaterThan(15);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(0.005 * travel);
  });

  it('339 Scott Russell straight line: the bar end moves on an exact straight line', async () => {
    const s = Math.sqrt(3);
    const b = new Bench();
    const slot = b.loose(seg([-70, 0], [70, 0]))[0]!;
    const radius = b.part([seg([0, 0], [15, 15 * s])]);
    const bar = b.part([seg([30, 0], [0, 30 * s])]);
    const drive = b.pin(b.ground, radius, [0, 0]);
    b.pin(radius, bar, [15, 15 * s]);
    b.slot(bar, [30, 0], slot);
    const r = await b.drive(drive, -deg(40), deg(20), 60);
    allSolved(r);
    const c = b.track(r, bar, [0, 30 * s]);
    for (const i of range(61)) expect(c(i).x).toBeCloseTo(0, 5);
    expect(c(0).y).toBeCloseTo(60 * Math.sin(deg(20)), 4);
  });

  it('152 ellipsograph: the pencil on the bar draws an exact ellipse', async () => {
    // Studs A (30,0) and B (0,40) in crossed grooves; pencil P = A + 1.4·(B − A).
    const b = new Bench();
    const gx = b.loose(seg([-60, 0], [60, 0]))[0]!;
    const gy = b.loose(seg([0, -60], [0, 60]))[0]!;
    const bar = b.part([seg([30, 0], [-12, 56])]);
    const drive = b.slot(bar, [30, 0], gx);
    b.slot(bar, [0, 40], gy);
    // A's coordinate is its distance from the groove's start (−60): 90 mm now; drive to 70.
    const r = await b.drive(drive, mm(90), mm(65), 50);
    allSolved(r);
    const p = b.track(r, bar, [-12, 56]);
    for (const i of range(51)) {
      const { x, y } = p(i);
      expect((x / 20) ** 2 + (y / 70) ** 2).toBeCloseTo(1, 5);
    }
  });

  it('246 pantograph: with the tracer led along a line, the pencil follows at exactly twice the scale', async () => {
    const s = 30 * Math.sqrt(3);
    const b = new Bench();
    const guide = b.loose(seg([10, -20], [50, 20]))[0]!;
    const ob = b.part([seg([0, 0], [30, s])]);
    const bp = b.part([seg([30, s], [60, 0])]);
    const dt = b.part([seg([15, s / 2], [30, 0])]);
    const te = b.part([seg([30, 0], [45, s / 2])]);
    b.pin(b.ground, ob, [0, 0]);
    b.pin(ob, bp, [30, s]);
    b.pin(ob, dt, [15, s / 2]);
    b.pin(bp, te, [45, s / 2]);
    b.pin(dt, te, [30, 0]);
    const drive = b.slot(dt, [30, 0], guide);
    const now = Math.hypot(20, 20); // T from the guide's start
    const r = await b.drive(drive, mm(now - 15), mm(now + 15), 30);
    allSolved(r);
    const t = b.track(r, dt, [30, 0]);
    const pen = b.track(r, bp, [60, 0]);
    for (const i of range(31)) {
      expect(pen(i).x).toBeCloseTo(2 * t(i).x, 4);
      expect(pen(i).y).toBeCloseTo(2 * t(i).y, 4);
    }
  });

  it('144 lazy tongs: three crossed pairs multiply the handle travel by the tongs’ geometry', async () => {
    // Units of half-width w = 10 and half-height h = 10: bars at 45°, each 2·√200 long.
    const b = new Bench();
    const handle = b.loose(seg([0, -5], [0, 40]))[0]!;
    const up: string[] = [];
    const down: string[] = [];
    for (let k = 0; k < 3; k++) {
      up.push(b.part([seg([20 * k, -10], [20 * k + 20, 10])]));
      down.push(b.part([seg([20 * k, 10], [20 * k + 20, -10])]));
      b.pin(up[k]!, down[k]!, [20 * k + 10, 0]);
      if (k > 0) {
        b.pin(up[k - 1]!, down[k]!, [20 * k, 10]);
        b.pin(down[k - 1]!, up[k]!, [20 * k, -10]);
      }
    }
    b.pin(b.ground, up[0]!, [0, -10]);
    const drive = b.slot(down[0]!, [0, 10], handle);
    // The top stud is 15 mm up the handle groove now; close the tongs to 8 mm, open to 25 mm.
    const r = await b.drive(drive, mm(10), mm(22), 40);
    allSolved(r);
    const tip = b.track(r, up[2]!, [60, 10]);
    const half = Math.sqrt(200);
    for (const i of range(41)) {
      const gap = r.coords[i]! * 1000 - 5 + 10; // stud height above the fixed foot
      const w = Math.sqrt(half ** 2 - (gap / 2) ** 2);
      expect(tip(i).x).toBeCloseTo(6 * w, 3);
    }
  });
});

describe("Brown's 507: belts and racks (ADR-014)", () => {
  it('1 and 2 open and crossed belts: speeds in inverse ratio to the pulleys, same or opposite way', async () => {
    for (const crossed of [false, true]) {
      const b = new Bench();
      const big = circle([0, 0], 40);
      const small = circle([150, 0], 16);
      const driver = b.part([big]);
      const driven = b.part([small]);
      b.belt(big, small, crossed);
      const r = await b.drive(b.groundPin(driver), 0, deg(180), 18);
      allSolved(r);
      const a = b.angle(r, driven);
      for (const i of range(19)) expect(a(i)).toBeCloseTo((crossed ? -1 : 1) * 2.5 * r.coords[i]!, 6);
    }
  });

  it('113 rack and pinion: the rack moves r·θ; driving the rack turns the pinion', async () => {
    const b = new Bench();
    const pitch = circle([0, 0], 25);
    const rackLine = seg([-120, -25], [120, -25]);
    const pinion = b.part([pitch]);
    const rack = b.part([rackLine, seg([-120, -35], [120, -35])]);
    b.rack(pitch, rackLine);
    const r = await b.drive(b.groundPin(pinion), 0, deg(270), 27);
    allSolved(r);
    const x = b.track(r, rack, [0, -35]);
    for (const i of range(28)) {
      expect(x(i).x).toBeCloseTo(25 * r.coords[i]!, 4);
      expect(x(i).y).toBeCloseTo(-35, 6);
    }
    // The other way round: drive the rack's slider, the pinion follows.
    const b2 = new Bench();
    const pitch2 = circle([0, 0], 25);
    const line2 = seg([-120, -25], [120, -25]);
    const pinion2 = b2.part([pitch2]);
    const rack2 = b2.part([line2]);
    b2.rack(pitch2, line2);
    const r2 = await b2.drive(b2.groundSlider(rack2), 0, mm(60), 12);
    allSolved(r2);
    const t = b2.angle(r2, pinion2);
    for (const i of range(13)) expect(t(i)).toBeCloseTo(r2.coords[i]! / mm(25), 6);
  });
});

describe("Brown's 507: gears and cams", () => {
  it('34 internal gear and pinion: the pinion turns the same way, three times as fast', async () => {
    const b = new Bench();
    const ringRim = circle([0, 0], 60);
    const pinionRim = circle([40, 0], 20);
    const ring = b.part([ringRim]);
    const pinion = b.part([pinionRim]);
    b.gears(ringRim, pinionRim);
    const r = await b.drive(b.groundPin(ring), 0, deg(120), 24);
    allSolved(r);
    const a = b.angle(r, pinion);
    for (const i of range(25)) expect(a(i)).toBeCloseTo(3 * r.coords[i]!, 6);
  });

  it('97 grooved heart cam: a hand-drawn heart groove gives near-uniform traverse', async () => {
    // Groove radius r(φ) = 15 + (20/π)·|φ| mm, φ from the follower's direction: 20 mm per half turn.
    const pts: [number, number][] = [];
    for (let k = -180; k <= 180; k++) {
      const f = deg(k);
      const rr = 15 + (20 / Math.PI) * Math.abs(f);
      pts.push([rr * Math.sin(f), rr * Math.cos(f)]);
    }
    const groove = strokeOf(pts);
    const b = new Bench();
    const guide = b.loose(seg([0, 10], [0, 80]))[0]!;
    const cam = b.part([circle([0, 0], 42)], [groove]);
    const follower = b.part([seg([0, 15], [0, 70])]);
    const drive = b.pin(b.ground, cam, [0, 0]);
    b.slider(follower, guide);
    b.curvedSlot(follower, [0, 15], groove);
    const r = await b.drive(drive, 0, Math.PI, 90);
    allSolved(r);
    const y = b.track(r, follower, [0, 15]);
    // Uniform traverse away from the heart's two points, which the ink smoothing rounds off (the
    // follower starts 0.55 mm high on the rounded inner point): slope 20/π mm per radian.
    const ref = 10;
    for (const i of range(91).filter((i) => i >= ref && i <= 80))
      expect(Math.abs(y(i).y - y(ref).y - (20 / Math.PI) * (r.coords[i]! - r.coords[ref]!))).toBeLessThan(
        0.1,
      );
  });
});

describe('M5 probes: velocity and acceleration from the solver', () => {
  it('slider-crank: the block velocity and acceleration match the closed form, per radian and per second', async () => {
    const b = new Bench();
    const guide = b.loose(seg([-20, 0], [140, 0]))[0]!;
    const crank = b.part([seg([0, 0], [20, 0])]);
    const rod = b.part([seg([20, 0], [80, 0])]);
    const rim = circle([80, 0], 6);
    const block = b.part([rim]);
    const drive = b.pin(b.ground, crank, [0, 0]);
    b.pin(crank, rod, [20, 0]);
    b.pin(rod, block, [80, 0]);
    b.slider(block, guide);
    // A point measurement on the block (its circle's centre).
    b.doc = applyCommand(b.doc, {
      type: 'add',
      measurements: [
        {
          kind: 'position',
          id: ulid(),
          name: 'Block',
          point: { kind: 'primitivePoint', primitiveId: rim.id, role: 'center' },
        },
      ],
    }).doc;
    const r = await b.drive(drive, 0, 2 * Math.PI, 72);
    allSolved(r);
    const study = b.doc.studies.at(-1)!;
    const m = b.doc.measurements[0]!.id;
    const [rr, L] = [mm(20), mm(60)];
    const S = (t: number) => Math.sqrt(L * L - (rr * Math.sin(t)) ** 2);
    const v = (t: number) => -rr * Math.sin(t) - (rr * rr * Math.sin(t) * Math.cos(t)) / S(t);
    const a = (t: number) =>
      -rr * Math.cos(t) -
      (rr * rr * Math.cos(2 * t)) / S(t) -
      (rr * rr * Math.sin(t) * Math.cos(t)) ** 2 / S(t) ** 3;
    for (const speed of [undefined, 10]) {
      const k = speed ?? 1;
      const series = new Map(studySeries(b.doc, study, r, { speed }).map((x) => [x.id, x]));
      const vx = series.get(`${m}:vx`)!.values;
      const vy = series.get(`${m}:vy`)!.values;
      const ax = series.get(`${m}:ax`)!.values;
      const w = series.get(`part:${crank}:w`)!.values;
      for (const i of range(73)) {
        const t = r.coords[i]!;
        expect(vx[i]!).toBeCloseTo(v(t) * k, 9);
        expect(vy[i]!).toBeCloseTo(0, 9);
        expect(ax[i]!).toBeCloseTo(a(t) * k * k, 7);
        expect(w[i]!).toBeCloseTo(k, 9);
      }
    }
  });
});

describe('owner case: two opposing racks on one pinion, each pushing a link', () => {
  it('the racks move opposite ways by r·θ, and their links follow', async () => {
    const b = new Bench();
    const pitch = circle([0, 0], 25);
    const low = seg([-120, -25], [120, -25]);
    const high = seg([-120, 25], [120, 25]);
    const pinion = b.part([pitch]);
    const rackLow = b.part([low]);
    const rackHigh = b.part([high]);
    b.rack(pitch, low);
    b.rack(pitch, high);
    // A link from each rack's end to a rocker on the ground (two four-bar-like chains).
    const l1 = b.part([seg([120, -25], [170, -60])]);
    const r1 = b.part([seg([170, -60], [170, -110])]);
    b.pin(rackLow, l1, [120, -25]);
    b.pin(l1, r1, [170, -60]);
    b.pin(b.ground, r1, [170, -110]);
    const l2 = b.part([seg([-120, 25], [-170, 60])]);
    const r2 = b.part([seg([-170, 60], [-170, 110])]);
    b.pin(rackHigh, l2, [-120, 25]);
    b.pin(l2, r2, [-170, 60]);
    b.pin(b.ground, r2, [-170, 110]);
    const r = await b.drive(b.groundPin(pinion), 0, deg(40), 8);
    allSolved(r);
    const lo = b.track(r, rackLow, [0, -25]);
    const hi = b.track(r, rackHigh, [0, 25]);
    for (const i of range(9)) {
      expect(lo(i).x).toBeCloseTo(25 * r.coords[i]!, 4);
      expect(hi(i).x).toBeCloseTo(-25 * r.coords[i]!, 4);
    }
  });
});

describe('planes: a compound gear train across two layers (owner request)', () => {
  it('A→B on layer 1, C on B’s shaft on layer 2, C→D: D turns 4× A, same way', async () => {
    const b = new Bench();
    const [ra, rb, rc, rd] = [
      circle([0, 0], 40),
      circle([60, 0], 20),
      circle([60, 0], 40),
      circle([120, 0], 20),
    ];
    b.run({ type: 'add', primitives: [ra, rb, rc, rd] });
    b.run(addLayerCommand(b.doc).command);
    const top = b.doc.layers![1]!.id;
    b.run(moveToLayerCommand(b.doc, [rc.id, rd.id], top)!);
    const ids = [ra, rb, rc, rd].map((p) => {
      const P = makePartCommand(b.doc, [p.id])!;
      b.run(P.command);
      return P.bodyId;
    });
    b.run(gearJointCommand(b.doc, { circleA: ra.id, circleB: rb.id }).command);
    b.run(pinJointCommand(b.doc, { kind: 'fixed', a: ids[1]!, b: ids[2]!, at: P(60, 0) }).command);
    b.run(gearJointCommand(b.doc, { circleA: rc.id, circleB: rd.id }).command);
    const r = await b.drive(b.groundPin(ids[0]!), 0, deg(90), 9);
    allSolved(r);
    const a = b.angle(r, ids[0]!);
    const dd = b.angle(r, ids[3]!);
    for (const i of range(10)) expect(dd(i)).toBeCloseTo(4 * a(i), 6);
  });
});

describe('ropes and pulleys (owner request): always taut, frictionless, no gravity', () => {
  /**
   * A tackle: a rope from a ceiling anchor at x = 0 hangs under each block pulley and over each
   * ceiling pulley in turn (all r = 10, runs vertical), ending at `end`. The block's pulleys
   * are one part; it is guided with "Guide along the rope".
   */
  function tackle(b: Bench, sheaves: 1 | 2, end: 'hand' | 'drum') {
    const blockCircles = range(sheaves).map((i) => circle([10 + 40 * i, 40], 10));
    const block = b.part([...blockCircles, seg([10, 40], [10 + 40 * (sheaves - 1), 40])]);
    const ceiling = b.loose(...range(sheaves).map((i) => circle([30 + 40 * i, 100], 10)));
    const x = 40 * sheaves; // the last run comes down here
    const stops: RopeStopSpec[] = [{ body: b.ground, centre: P(0, 100), radius: 0, side: 'ccw' }];
    let prev = P(0, 100);
    for (let i = 0; i < sheaves; i++) {
      for (const [body, c, tap] of [
        [block, blockCircles[i]!, P(40 * i, 40)],
        [b.ground, ceiling[i]!, P(20 + 40 * i, 100)],
      ] as const) {
        if (c.kind !== 'circle') throw new Error('circle');
        const centre = { x: c.center.x, y: c.center.y };
        stops.push({
          body,
          centre,
          radius: c.radius,
          side: sideFromTap(prev, centre, tap),
          primitiveId: c.id,
        });
        prev = centre;
      }
    }
    let driven: string;
    if (end === 'hand') {
      const guide = b.loose(seg([x, -40], [x, 20]))[0]!;
      const hand = b.part([seg([x, 0], [x, -10])]);
      driven = b.slider(hand, guide);
      stops.push({ body: hand, centre: P(x, 0), radius: 0, side: 'ccw' });
    } else {
      const drum = circle([x + 10, 0], 10);
      const part = b.part([drum]);
      driven = b.pin(b.ground, part, [x + 10, 0]);
      const centre = P(x + 10, 0);
      stops.push({
        body: part,
        centre,
        radius: mm(10),
        side: sideFromTap(prev, centre, P(x, 0)),
        primitiveId: drum.id,
        drum: true,
      });
    }
    const rope = ropeCommand(b.doc, stops);
    b.run(rope.command);
    expect(freeRopeBodies(b.doc, rope.jointId)).toEqual([block]);
    b.run(guideAlongRopeCommand(b.doc, rope.jointId, block).command);
    expect(freeRopeBodies(b.doc, rope.jointId)).toEqual([]);
    return { block, driven, stops };
  }

  it('the side comes from where each pulley is tapped: under the block, over the ceiling', () => {
    const b = new Bench();
    const { stops } = tackle(b, 1, 'hand');
    expect(stops.map((s) => s.side)).toEqual(['ccw', 'ccw', 'cw', 'ccw']);
    const rope = b.doc.model.joints.find((j) => j.kind === 'rope')!;
    if (rope.kind !== 'rope') throw new Error('rope');
    // Runs 60 + 60 + 100 mm and two half turns of r = 10.
    expect(rope.length * 1000).toBeCloseTo(220 + 20 * Math.PI, 9);
  });

  it('2:1 tackle: pulling the free end down 20 mm raises the block 10 mm', async () => {
    const b = new Bench();
    const { block, driven } = tackle(b, 1, 'hand');
    const r = await b.drive(driven, 0, mm(-20), 10);
    allSolved(r);
    const y = b.track(r, block, [10, 40]);
    for (const i of range(11)) expect(y(i).y - 40).toBeCloseTo((-r.coords[i]! * 1000) / 2, 6);
  });

  it('4:1 tackle: two pulleys on each block, four runs carry the block: it moves a quarter as far', async () => {
    const b = new Bench();
    const { block, driven } = tackle(b, 2, 'hand');
    const r = await b.drive(driven, 0, mm(-40), 10);
    allSolved(r);
    const y = b.track(r, block, [10, 40]);
    for (const i of range(11)) expect(y(i).y - 40).toBeCloseTo((-r.coords[i]! * 1000) / 4, 6);
  });

  it('cable drive: a drum winding the rope in lifts a 4:1 block by r·θ/4 over two turns', async () => {
    const b = new Bench();
    const { block, driven } = tackle(b, 2, 'drum');
    const r = await b.drive(driven, 0, 4 * Math.PI, 24);
    allSolved(r);
    const y = b.track(r, block, [10, 40]);
    for (const i of range(25)) expect(y(i).y - 40).toBeCloseTo((10 * r.coords[i]!) / 4, 6);
  });
});

describe('hand-drawn cams (owner report): a full turn wherever the loop was started', () => {
  /** An eccentric round cam drawn by hand: centre (0, e), radius R, pivot at the origin. */
  function drawnCam(startDeg: number, dir: 1 | -1, endDeg: number): Stroke {
    const pts: [number, number][] = [];
    for (let k = 0; k <= endDeg; k += 3) {
      const f = deg(startDeg + dir * k);
      pts.push([25 * Math.sin(f), 8 + 25 * Math.cos(f)]);
    }
    return strokeOf(pts);
  }
  /** Cam pinned at its pivot, knife-edge follower sliding on the vertical through the pivot. */
  async function turn(cam: Stroke, to = 2 * Math.PI) {
    const b = new Bench();
    const guide = b.loose(seg([0, 20], [0, 90]))[0]!;
    const camPart = b.part([], [cam]);
    const follower = b.part(
      [],
      [
        strokeOf([
          [0, 33],
          [0, 45],
          [0, 60],
        ]),
      ],
    );
    const drive = b.pin(b.ground, camPart, [0, 0]);
    b.slider(follower, guide);
    b.curvedSlot(follower, [0, 33], cam);
    return { b, follower, r: await b.drive(drive, 0, to, 72) };
  }
  // Knife edge on the vertical through the pivot of an eccentric round cam (e = 8, R = 25).
  const tip = (t: number) => 8 * Math.cos(t) + Math.sqrt(25 ** 2 - (8 * Math.sin(t)) ** 2);

  it('Cam mode: the offered guide (toward the pivot) gives the same motion as a drawn guide', async () => {
    const b = new Bench();
    const cam = drawnCam(0, 1, 363);
    const camPart = b.part([], [cam]);
    const follower = b.part(
      [],
      [
        strokeOf([
          [0, 33],
          [0, 45],
          [0, 60],
        ]),
      ],
    );
    const drive = b.pin(b.ground, camPart, [0, 0]);
    const jointId = b.curvedSlot(follower, [0, 33], cam);
    expect(freeFollower(b.doc, jointId)).toBe(follower);
    b.run(guideFollowerCommand(b.doc, jointId).command);
    expect(freeFollower(b.doc, jointId)).toBeNull();
    const r = await b.drive(drive, 0, 2 * Math.PI, 72);
    allSolved(r);
    const y = b.track(r, follower, [0, 33]);
    for (const i of range(73)) expect(Math.abs(y(i).y - tip(r.coords[i]!))).toBeLessThan(0.25);
  });

  for (const [startDeg, dir, end, what] of [
    [0, 1, 363, 'from under the follower, overshooting'],
    [180, 1, 363, 'from the far side, overshooting'],
    [90, -1, 360, 'clockwise, ends just meeting'],
    [250, 1, 348, 'with a 12° gap left open'],
  ] as const) {
    it(`drawn ${what}: the follower tracks e·cosθ + √(R² − e²sin²θ) for a whole turn`, async () => {
      const { b, follower, r } = await turn(drawnCam(startDeg, dir, end));
      allSolved(r);
      const y = b.track(r, follower, [0, 33]);
      // The ink is lightly smoothed and resampled: within 0.25 mm of the true profile.
      for (const i of range(73)) expect(Math.abs(y(i).y - tip(r.coords[i]!))).toBeLessThan(0.25);
    });
  }
});
