/**
 * Path sweeps (ADR-013) end to end: document → mapping → real WASM solver, against app-core's
 * own direct path evaluation (an independent implementation of the same path semantics).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Primitive, ProjectDocument, Stroke } from '@mechsketch/schema';
import {
  applyCommand,
  createDocument,
  createSolverClient,
  createSweepCommand,
  evaluateStudy,
  evaluateStudyWithSolver,
  makePartCommand,
  ulid,
  type PortLike,
  type SolverApi,
  type SolverRequest,
  type SweepSpec,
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
  const port: PortLike = {
    postMessage: (msg: unknown) =>
      queueMicrotask(() => {
        const out = handle(msg as SolverRequest);
        for (const l of listeners) l({ data: out.response });
      }),
    addEventListener: (_t: 'message', l: (ev: { data: unknown }) => void) => listeners.push(l),
    removeEventListener: () => undefined,
  } as unknown as PortLike;
  solver = createSolverClient(port);
});

const seg = (x1: number, y1: number, x2: number, y2: number): Primitive => ({
  kind: 'segment',
  id: ulid(),
  start: { x: x1, y: y1 },
  end: { x: x2, y: y2 },
});

/** A 10 mm square part (pivot at its centre, offset from the path) plus path geometry. */
function scene(path: { primitives?: Primitive[]; strokes?: Stroke[] }): { d: ProjectDocument; part: string } {
  const sq = [
    seg(0.006, -0.002, 0.016, -0.002),
    seg(0.016, -0.002, 0.016, 0.008),
    seg(0.016, 0.008, 0.006, 0.008),
    seg(0.006, 0.008, 0.006, -0.002),
  ];
  let d = createDocument({ now: new Date('2026-12-14T12:00:00Z') });
  d = applyCommand(d, {
    type: 'add',
    primitives: [...sq, ...(path.primitives ?? [])],
    strokes: path.strokes ?? [],
  }).doc;
  const P = makePartCommand(
    d,
    sq.map((s) => s.id),
    'Block',
  )!;
  return { d: applyCommand(d, P.command).doc, part: P.bodyId };
}

async function compare(d0: ProjectDocument, spec: SweepSpec) {
  const { command, studyId } = createSweepCommand(d0, spec);
  const d = applyCommand(d0, command).doc;
  const direct = evaluateStudy(d, studyId);
  const solved = await evaluateStudyWithSolver(solver, d, studyId);
  expect(direct.message).toBeUndefined();
  expect(solved.message, solved.message).toBeUndefined();
  expect(solved.stop, solved.solverMessage).toBeUndefined();
  let worst = 0;
  solved.frames.forEach((f, i) => {
    const a = f!.get(spec.bodyId)!;
    const b = direct.frames[i]!.get(spec.bodyId)!;
    worst = Math.max(worst, Math.hypot(a.x - b.x, a.y - b.y), Math.abs(a.theta - b.theta) * 0.01);
  });
  return { worst, solved, direct };
}

const arc = (cx: number, cy: number, r: number, a0: number, sweep: number): Primitive => ({
  kind: 'arc',
  id: ulid(),
  center: { x: cx, y: cy },
  radius: r,
  startAngle: a0,
  sweepAngle: sweep,
});

describe('path sweeps through the WASM solver match the direct evaluation', () => {
  const track = () => [seg(0, 0, 0.04, 0), arc(0.04, 0.02, 0.02, -Math.PI / 2, Math.PI / 2)];

  for (const orientation of ['fixed', 'tangent'] as const) {
    it(`line + arc, ${orientation}`, async () => {
      const t = track();
      const { d, part } = scene({ primitives: t });
      const L = 0.04 + 0.01 * Math.PI;
      const { worst, solved } = await compare(d, {
        bodyId: part,
        kind: 'path',
        path: { primitiveIds: t.map((x) => x.id) as [string, ...string[]] },
        orientation,
        pin: { x: 0.011, y: 0.003 }, // the block's centre, 3 mm off the path: it jumps on at s₀
        from: 0,
        to: L,
        steps: 48,
      });
      expect(worst).toBeLessThan(1e-9);
      expect(solved.codes.every((c) => c === 0)).toBe(true);
    });
  }

  it('closed circle, tangent, one and a half laps (the coordinate wraps)', async () => {
    const c: Primitive = { kind: 'circle', id: ulid(), center: { x: 0.03, y: 0.03 }, radius: 0.015 };
    const { d, part } = scene({ primitives: [c] });
    const L = 2 * Math.PI * 0.015;
    const { worst, solved } = await compare(d, {
      bodyId: part,
      kind: 'path',
      path: { primitiveIds: [c.id] },
      orientation: 'tangent',
      from: 0,
      to: 1.5 * L,
      steps: 90,
    });
    expect(worst).toBeLessThan(1e-9);
    expect(solved.codes.every((x) => x === 0)).toBe(true); // a closed path has no end limits
  });

  it('freehand stroke (smoothed), tangent', async () => {
    const pts: number[] = [];
    for (let k = 0; k <= 120; k++) {
      const a = (k * Math.PI) / 180;
      const r = 0.04 + 0.0002 * Math.sin(k * 1.9);
      pts.push(-0.02 + r * Math.cos(a), r * Math.sin(a), k * 8, 0.5);
    }
    const st: Stroke = {
      id: ulid(),
      sampleLayout: 'x,y,t,p',
      samples: pts,
      style: { color: '#1f1d1a', width: 0.0005 },
    };
    const { d, part } = scene({ strokes: [st] });
    const { worst, solved } = await compare(d, {
      bodyId: part,
      kind: 'path',
      path: { strokeId: st.id },
      orientation: 'tangent',
      from: 0.005,
      to: 0.075,
      steps: 60,
    });
    expect(worst).toBeLessThan(1e-8);
    expect(solved.codes.every((x) => x === 0)).toBe(true);
  });

  it('running past an open end is reported as a limit, not hidden', async () => {
    const t = track();
    const { d, part } = scene({ primitives: t });
    const L = 0.04 + 0.01 * Math.PI;
    const { solved } = await compare(d, {
      bodyId: part,
      kind: 'path',
      path: { primitiveIds: t.map((x) => x.id) as [string, ...string[]] },
      from: 0,
      to: L + 0.01,
      steps: 20,
    });
    expect(solved.codes.at(-1)).toBe(1);
    expect(solved.codes[0]).toBe(0);
    expect(solved.solverMessage).toMatch(/limit/i);
  });

  it('a path drawn on another part: that part stays put, the swept part follows its path', async () => {
    // A tilted rail (a line grouped into its own part) and the block part.
    const rail = seg(0.02, 0.03, 0.08, 0.06);
    const { d: d1, part } = scene({ primitives: [rail] });
    const R = makePartCommand(d1, [rail.id], 'Rail')!;
    const d0 = applyCommand(d1, R.command).doc;
    const { command, studyId } = createSweepCommand(d0, {
      bodyId: part,
      kind: 'path',
      path: { primitiveIds: [rail.id] },
      orientation: 'tangent',
      from: 0,
      to: Math.hypot(0.06, 0.03),
      steps: 20,
    });
    const d = applyCommand(d0, command).doc;
    const r = await evaluateStudyWithSolver(solver, d, studyId);
    expect(r.message, r.message).toBeUndefined();
    expect(r.codes.every((c) => c === 0)).toBe(true);
    const railPose = d.model.bodies.find((b) => b.id === R.bodyId)!.pose;
    const ang = Math.atan2(0.03, 0.06);
    r.frames.forEach((f, i) => {
      const rp = f!.get(R.bodyId)!;
      expect(Math.hypot(rp.x - railPose.x, rp.y - railPose.y)).toBeLessThan(1e-12);
      expect(Math.abs(rp.theta - railPose.theta)).toBeLessThan(1e-12);
      // The block keeps its starting angle to the (straight) rail, and its centre (the pin) is
      // on the rail at s.
      const b = f!.get(part)!;
      expect(b.theta).toBeCloseTo(0, 12);
      const s = r.coords[i]!;
      const pin = d.model.bodies.find((x) => x.id === part)!.referencePoints.at(-1)!;
      const wx = b.x + Math.cos(b.theta) * pin.x - Math.sin(b.theta) * pin.y;
      const wy = b.y + Math.sin(b.theta) * pin.x + Math.cos(b.theta) * pin.y;
      expect(wx).toBeCloseTo(0.02 + s * Math.cos(ang), 10);
      expect(wy).toBeCloseTo(0.03 + s * Math.sin(ang), 10);
    });
  });
});
