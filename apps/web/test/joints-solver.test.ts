/**
 * Joints made by the authoring commands are assembled at creation: the real solver converges
 * at the stored poses without moving anything, for every joint kind together.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, expect, it } from 'vitest';
import type { Primitive, ProjectDocument } from '@mechsketch/schema';
import {
  applyCommand,
  buildSolverModel,
  createDocument,
  createDriveCommand,
  evaluateStudyWithSolver,
  groundPartCommand,
  createSolverClient,
  gearJointCommand,
  makePartCommand,
  pinJointCommand,
  sliderJointCommand,
  slotJointCommand,
  ulid,
  type PortLike,
  type SolverApi,
  type SolverRequest,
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

const seg = (x1: number, y1: number, x2: number, y2: number): Primitive => ({
  kind: 'segment',
  id: ulid(),
  start: { x: x1, y: y1 },
  end: { x: x2, y: y2 },
});
const circle = (x: number, y: number, r: number): Primitive => ({
  kind: 'circle',
  id: ulid(),
  center: { x, y },
  radius: r,
});

it('every joint kind is created assembled: the solver converges without moving anything', async () => {
  const crank = seg(0, 0, 0.02, 0.01);
  const rod = seg(0.02, 0.01, 0.08, 0);
  const block = circle(0.08, 0, 0.004);
  const guide = seg(0.04, -0.01, 0.12, 0.01); // loose: ground
  const follower = seg(0.1, 0.05, 0.1, 0.08);
  const slot = seg(0.08, 0.05, 0.14, 0.05);
  const g1 = circle(-0.05, 0, 0.02);
  const g2 = circle(-0.1, 0, 0.03);
  let d: ProjectDocument = createDocument({ now: new Date('2026-12-14T12:00:00Z') });
  d = applyCommand(d, { type: 'add', primitives: [crank, rod, block, guide, follower, slot, g1, g2] }).doc;
  const part: Record<string, string> = {};
  for (const [name, p] of Object.entries({ crank, rod, block, follower, slot, g1, g2 })) {
    const P = makePartCommand(d, [p.id])!;
    d = applyCommand(d, P.command).doc;
    part[name] = P.bodyId;
  }
  const g = d.model.groundBodyId;
  const steps = [pinJointCommand(d, { kind: 'revolute', a: g, b: part.crank!, at: { x: 0, y: 0 } })];
  d = applyCommand(d, steps[0]!.command).doc;
  for (const make of [
    (x: ProjectDocument) =>
      pinJointCommand(x, { kind: 'revolute', a: part.crank!, b: part.rod!, at: { x: 0.02, y: 0.01 } }),
    (x: ProjectDocument) =>
      pinJointCommand(x, { kind: 'revolute', a: part.rod!, b: part.block!, at: { x: 0.08, y: 0 } }),
    (x: ProjectDocument) => sliderJointCommand(x, { slider: part.block!, guideId: guide.id }),
    (x: ProjectDocument) =>
      slotJointCommand(x, { pinBody: part.follower!, at: { x: 0.1, y: 0.05 }, slotId: slot.id }),
    (x: ProjectDocument) =>
      pinJointCommand(x, { kind: 'fixed', a: g, b: part.slot!, at: { x: 0.11, y: 0.05 } }),
    (x: ProjectDocument) => gearJointCommand(x, { circleA: g1.id, circleB: g2.id }),
  ])
    d = applyCommand(d, make(d).command).doc;

  const build = buildSolverModel(d);
  expect(build.issues).toEqual([]);
  expect(build.model.joints.map((j) => j.kind).sort()).toEqual(
    [
      'fixed',
      'gear',
      'pinInSlot',
      'prismatic',
      'revolute',
      'revolute',
      'revolute',
      'revolute',
      'revolute',
    ].sort(),
  );
  const info = await solver.loadModel(build.model);
  const r = await solver.solvePose(info.handle, new Float64Array(0), info.initialPose);
  expect(r.status.converged, r.status.message).toBe(true);
  const moved = Math.max(...Array.from(r.q, (v, i) => Math.abs(v - info.initialPose[i]!)));
  expect(moved).toBeLessThan(1e-12);
});

it('a crank pin in a curved slot drives the slotted lever; the pin stays on the slot all the way', async () => {
  const { createDriveCommand, evaluateStudyWithSolver, curvedSlotJointCommand } =
    await import('@mechsketch/app-core');
  // Lever pivoted at the origin with an arc slot (centre (30, 50) mm, r 30 mm); crank pivoted at (60, 0) mm.
  const c0 = { x: 0.03, y: 0.05 };
  const rho = 0.03;
  const slot: Primitive = {
    kind: 'arc',
    id: ulid(),
    center: c0,
    radius: rho,
    startAngle: -3.8,
    sweepAngle: 3.6,
  };
  const leverBar = seg(0, 0, 0.03, 0.05);
  const P = { x: 0.06, y: 0 };
  const thc = 2.2;
  const tip = { x: P.x + 0.02 * Math.cos(thc), y: P.y + 0.02 * Math.sin(thc) };
  const crank = seg(P.x, P.y, tip.x, tip.y);
  let d: ProjectDocument = createDocument({ now: new Date('2026-12-14T12:00:00Z') });
  d = applyCommand(d, { type: 'add', primitives: [slot, leverBar, crank] }).doc;
  const L = makePartCommand(d, [slot.id, leverBar.id], 'Lever')!;
  d = applyCommand(d, L.command).doc;
  const C = makePartCommand(d, [crank.id], 'Crank')!;
  d = applyCommand(d, C.command).doc;
  const g = d.model.groundBodyId;
  d = applyCommand(
    d,
    pinJointCommand(d, { kind: 'revolute', a: g, b: L.bodyId, at: { x: 0, y: 0 } }).command,
  ).doc;
  const cr = pinJointCommand(d, { kind: 'revolute', a: g, b: C.bodyId, at: P });
  d = applyCommand(d, cr.command).doc;
  // The tip must start on the slot: the lever is turned so the slot passes through it.
  const slotJoint = curvedSlotJointCommand(d, {
    pinBody: C.bodyId,
    at: tip,
    path: { primitiveIds: [slot.id] },
  });
  d = applyCommand(d, slotJoint.command).doc;
  const drive = createDriveCommand(d, { jointId: cr.jointId, travel: -0.8, steps: 40 });
  if (typeof drive === 'string') throw new Error(drive);
  d = applyCommand(d, drive.command).doc;
  const r = await evaluateStudyWithSolver(solver, d, drive.studyId);
  expect(r.message, r.message).toBeUndefined();
  expect(r.stop, r.solverMessage).toBeUndefined();
  expect(
    r.codes.every((c) => c === 0),
    r.codes.join(''),
  ).toBe(true);
  // Closure: the joint's pin (a point on the crank) lies on the lever's slot circle at every sample.
  const joint = d.model.joints.find((x) => x.kind === 'pinOnPath')!;
  if (joint.kind !== 'pinOnPath') throw new Error();
  const pinRef = d.model.bodies
    .find((b) => b.id === C.bodyId)!
    .referencePoints.find((x) => x.id === joint.pin)!;
  const leverRef = d.model.bodies.find((b) => b.id === L.bodyId)!;
  const toLocal = (pose: { x: number; y: number; theta: number }, w: { x: number; y: number }) => {
    const dx = w.x - pose.x;
    const dy = w.y - pose.y;
    return {
      x: Math.cos(pose.theta) * dx + Math.sin(pose.theta) * dy,
      y: -Math.sin(pose.theta) * dx + Math.cos(pose.theta) * dy,
    };
  };
  const toWorld = (pose: { x: number; y: number; theta: number }, l: { x: number; y: number }) => ({
    x: pose.x + Math.cos(pose.theta) * l.x - Math.sin(pose.theta) * l.y,
    y: pose.y + Math.sin(pose.theta) * l.x + Math.cos(pose.theta) * l.y,
  });
  const cLocal = toLocal(leverRef.pose, c0);
  let worst = 0;
  for (const f of r.frames) {
    const centre = toWorld(f!.get(L.bodyId)!, cLocal);
    const pin = toWorld(f!.get(C.bodyId)!, pinRef);
    worst = Math.max(worst, Math.abs(Math.hypot(pin.x - centre.x, pin.y - centre.y) - rho));
  }
  // The lever really turns (the slot drives it).
  const th = r.frames.map((f) => f!.get(L.bodyId)!.theta);
  expect(Math.max(...th) - Math.min(...th)).toBeGreaterThan(0.05);
  expect(worst).toBeLessThan(1e-9);
});

it('a triangle of links is locked: driving it explains why instead of only failing (owner feedback)', async () => {
  // Base, crank and a top link closing the triangle: three links, three pins, base grounded.
  const base = seg(0, 0, 0.1, 0);
  const crank = seg(0, 0, 0.03, 0.04);
  const top = seg(0.03, 0.04, 0.1, 0);
  let doc: ProjectDocument = createDocument();
  doc = { ...doc, sketch: { ...doc.sketch, primitives: [base, crank, top] } };
  const ids: string[] = [];
  for (const p of [base, crank, top]) {
    const m = makePartCommand(doc, [p.id])!;
    doc = applyCommand(doc, m.command).doc;
    ids.push(m.bodyId);
  }
  const [b, c, t] = ids as [string, string, string];
  doc = applyCommand(doc, groundPartCommand(doc, b).command).doc;
  const pin = (a: string, bb: string, x: number, y: number) =>
    (doc = applyCommand(doc, pinJointCommand(doc, { kind: 'revolute', a, b: bb, at: { x, y } }).command).doc);
  pin(b, c, 0, 0);
  pin(c, t, 0.03, 0.04);
  pin(t, b, 0.1, 0);
  const crankPin = doc.model.joints.find((j) => j.kind === 'revolute' && j.bodyB === c)!;
  const drive = createDriveCommand(doc, { jointId: crankPin.id });
  if (typeof drive === 'string') throw new Error(drive);
  doc = applyCommand(doc, drive.command).doc;
  const r = await evaluateStudyWithSolver(solver, doc, drive.studyId);
  expect(r.stop?.index).toBeLessThanOrEqual(1);
  expect(r.stop?.text).toBe('Locked: nothing in this mechanism can move.');
  expect(r.stop?.detail).toMatch(/Nothing here can move.*0 degrees of freedom.*needs four/);
});
