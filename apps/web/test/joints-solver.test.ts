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
