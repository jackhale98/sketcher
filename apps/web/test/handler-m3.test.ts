/**
 * M3 operations through the worker handler against the real WASM build: sampling with
 * velocities and accelerations, branch stop, limits, drag, clearance, joint coordinates.
 * Expected values come from the fixtures (independent formulations), as in the Rust tests.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  SAMPLE_LIMIT,
  SAMPLE_UNSOLVED,
  SAMPLE_VALID,
  type DragResult,
  type ModelInfo,
  type RateResult,
  type SampleResult,
  type SolverClearance,
  type SolverModel,
  type SolverResponse,
} from '@mechsketch/app-core';
import { createHandler } from '../src/lib/solver/handler.ts';
import * as wasm from '../src/lib/solver/generated/kinematics.js';

const root = join(import.meta.dirname, '../../..');
const load = (name: string) =>
  JSON.parse(readFileSync(join(root, 'fixtures/mechanisms', `${name}.json`), 'utf8')) as {
    model: SolverModel;
    tolerances: { position: number; angle: number; velocity: number; acceleration: number };
    cases: {
      start: number[];
      stopOnLimit: boolean;
      inputs: number[][];
      inputRates: number[][];
      inputAccels: number[][];
      expected: { code: number; q: number[] | null; qd: number[] | null; qdd: number[] | null }[];
    }[];
    checks: Record<string, unknown>;
  };

let handle: ReturnType<typeof createHandler>;
let id = 100;
beforeAll(() => {
  wasm.initSync({
    module: readFileSync(join(import.meta.dirname, '../src/lib/solver/generated/kinematics_bg.wasm')),
  });
  handle = createHandler(wasm);
});
const ok = <T>(r: SolverResponse): T => {
  if (!r.ok) throw new Error(r.error);
  return r.result as T;
};
const wrap = (t: number) => Math.atan2(Math.sin(t), Math.cos(t));
const flat = (rows: number[][]) => new Float64Array(rows.flat());

function loadModel(model: SolverModel): ModelInfo {
  return ok<ModelInfo>(handle({ id: id++, op: 'load', model }).response);
}

function sampleCase(name: string, k = 0): { r: SampleResult; f: ReturnType<typeof load>; info: ModelInfo } {
  const f = load(name);
  const info = loadModel(f.model);
  const c = f.cases[k]!;
  const r = ok<SampleResult>(
    handle({
      id: id++,
      op: 'sample',
      handle: info.handle,
      inputs: flat(c.inputs),
      start: new Float64Array(c.start),
      inputRates: flat(c.inputRates),
      inputAccels: flat(c.inputAccels),
      stopOnLimit: c.stopOnLimit,
    }).response,
  );
  return { r, f, info };
}

describe('M3 solver operations (real WASM)', () => {
  it('samples the slider-crank with velocities, accelerations and limit codes', () => {
    const { r, f, info } = sampleCase('slider-crank-offset');
    const c = f.cases[0]!;
    const n = info.nCoords;
    expect(r.q).toBeInstanceOf(Float64Array);
    expect(r.codes).toBeInstanceOf(Uint8Array);
    expect(r.stoppedAt).toBeNull();
    expect(r.status.converged).toBe(true);
    expect(r.status.limitViolations).toEqual([{ jointId: 'j-slider-guide', limit: 'max' }]);
    c.expected.forEach((e, k) => {
      expect(r.codes[k]).toBe(e.code);
      for (let i = 0; i < n; i++) {
        const got = r.q[k * n + i]!;
        const want = e.q![i]!;
        const ang = i % 3 === 2;
        expect(ang ? Math.abs(wrap(got - want)) : Math.abs(got - want)).toBeLessThanOrEqual(
          ang ? f.tolerances.angle : f.tolerances.position,
        );
        expect(Math.abs(r.qd![k * n + i]! - e.qd![i]!)).toBeLessThanOrEqual(
          f.tolerances.velocity * Math.max(1, Math.abs(e.qd![i]!)),
        );
        expect(Math.abs(r.qdd![k * n + i]! - e.qdd![i]!)).toBeLessThanOrEqual(
          f.tolerances.acceleration * Math.max(1, Math.abs(e.qdd![i]!)),
        );
      }
    });
    expect(r.codes.includes(SAMPLE_LIMIT) && r.codes.includes(SAMPLE_VALID)).toBe(true);
  });

  it('stops at the change point and marks the rest unsolved', () => {
    const { r, f, info } = sampleCase('four-bar-change-point');
    expect(r.status.branchEvent).toBe('stopped-at-singularity');
    expect(r.status.converged).toBe(false);
    const k = r.stoppedAt!;
    const u = f.cases[0]!.inputs[k]![0]!;
    expect(Math.abs(u - 2 * Math.PI)).toBeLessThan(0.25);
    expect([...r.codes.slice(k)].every((c) => c === SAMPLE_UNSOLVED)).toBe(true);
    expect(Number.isNaN(r.q[k * info.nCoords]!)).toBe(true);
    expect(r.status.message).toMatch(/singular/);
  });

  it('stops a stop-on-limit study after the first violation', () => {
    const { r, f } = sampleCase('quick-return', 1);
    const first = (f.checks.limitSamples as number[])[0]!;
    expect(r.stoppedAt).toBe(first + 1);
    expect(r.codes[first]).toBe(SAMPLE_LIMIT);
  });

  it('computes velocities and accelerations at a pose', () => {
    const f = load('gear-pair-external');
    const info = loadModel(f.model);
    const e = f.cases[0]!.expected[3]!;
    const q = new Float64Array(e.q!);
    const v = ok<RateResult>(
      handle({ id: id++, op: 'velocities', handle: info.handle, q, rates: new Float64Array([1]) }).response,
    );
    expect(v.status.converged).toBe(true);
    expect(v.rates[5]).toBeCloseTo(f.checks.ratio as number, 12);
    const a = ok<RateResult>(
      handle({
        id: id++,
        op: 'accelerations',
        handle: info.handle,
        q,
        qd: v.rates,
        accels: new Float64Array([0]),
      }).response,
    );
    expect(Math.max(...a.rates.map(Math.abs))).toBeLessThan(1e-12);
  });

  it('drags a coupler point and reports the crank angle; joint coordinates follow', () => {
    const f = load('four-bar-crank-rocker');
    const info = loadModel(f.model);
    expect(info.jointIds).toEqual([
      'j-ground-crank',
      'j-crank-coupler',
      'j-coupler-rocker',
      'j-rocker-ground',
    ]);
    const q0 = new Float64Array(f.cases[0]!.expected[12]!.q!);
    const q1 = f.cases[0]!.expected[16]!.q!;
    const p: [number, number] = [0.06, 0.02];
    const target: [number, number] = [
      q1[3]! + Math.cos(q1[5]!) * p[0] - Math.sin(q1[5]!) * p[1],
      q1[4]! + Math.sin(q1[5]!) * p[0] + Math.cos(q1[5]!) * p[1],
    ];
    const r = ok<DragResult>(
      handle({
        id: id++,
        op: 'drag',
        handle: info.handle,
        current: q0,
        target: { body: 'coupler', point: p, target },
      }).response,
    );
    expect(r.reached, r.status.message).toBe(true);
    expect(r.settled).toBe(true);
    expect(r.inputs[0]).toBeCloseTo((80 * Math.PI) / 180, 7);
    expect(r.solveMs).toBeGreaterThanOrEqual(0);
    const coords = ok<Float64Array>(
      handle({ id: id++, op: 'jointCoords', handle: info.handle, q: r.q }).response,
    );
    expect(coords[0]).toBeCloseTo((80 * Math.PI) / 180, 7);
  });

  it('measures clearance between body geometries', () => {
    const f = load('free-body-sweep-clearance');
    const info = loadModel(f.model);
    const chk = f.checks.clearance as { values: number[]; minIndex: number };
    const e = f.cases[0]!.expected[chk.minIndex]!;
    const c = ok<SolverClearance | null>(
      handle({
        id: id++,
        op: 'clearance',
        handle: info.handle,
        q: new Float64Array(e.q!),
        bodyA: 'puck',
        bodyB: 'ground',
      }).response,
    );
    expect(c).not.toBeNull();
    expect(c!.overlap).toBe(false);
    expect(c!.distance).toBeGreaterThanOrEqual(chk.values[chk.minIndex]! - 1e-12);
    expect(c!.distance).toBeLessThanOrEqual(chk.values[chk.minIndex]! + c!.tolerance);
  });

  it('returns contract errors as responses', () => {
    const f = load('four-bar-crank-rocker');
    const info = loadModel(f.model);
    const bad = handle({
      id: id++,
      op: 'drag',
      handle: info.handle,
      current: new Float64Array(9),
      target: { body: 'ground', point: [0, 0], target: [0, 0] },
    }).response;
    expect(bad.ok).toBe(false);
    const short = handle({
      id: id++,
      op: 'sample',
      handle: info.handle,
      inputs: new Float64Array([0, 1]),
      start: new Float64Array(3),
      inputRates: null,
      inputAccels: null,
      stopOnLimit: false,
    }).response;
    expect(short.ok).toBe(false);
  });
});
