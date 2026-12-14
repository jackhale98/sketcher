/**
 * The worker handler against the real WASM build (run `pnpm build:wasm` first).
 * Proves the TS ↔ WASM contract: model load, pose solve vs the four-bar fixture, status, DOF.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { DofReport, ModelInfo, PoseResult, SolverModel, SolverResponse } from '@mechsketch/app-core';
import { createHandler } from '../src/lib/solver/handler.ts';
import * as wasm from '../src/lib/solver/generated/kinematics.js';
import fixture from '../../../fixtures/mechanisms/four-bar-crank-rocker.json' with { type: 'json' };

const generated = join(import.meta.dirname, '../src/lib/solver/generated');
let handle: ReturnType<typeof createHandler>;

beforeAll(() => {
  wasm.initSync({ module: readFileSync(join(generated, 'kinematics_bg.wasm')) });
  handle = createHandler(wasm);
});

function ok<T>(r: SolverResponse): T {
  if (!r.ok) throw new Error(r.error);
  return r.result as T;
}

const wrap = (t: number) => Math.atan2(Math.sin(t), Math.cos(t));

describe('solver worker handler (real WASM)', () => {
  it('reports the solver version', () => {
    const info = ok<{ solverVersion: string }>(handle({ id: 1, op: 'info' }).response);
    expect(info.solverVersion).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('loads the four-bar fixture and solves it against the closed form', () => {
    const info = ok<ModelInfo>(handle({ id: 2, op: 'load', model: fixture.model as SolverModel }).response);
    expect(info.bodyIds).toEqual(['crank', 'coupler', 'rocker']);
    expect(info.nCoords).toBe(9);
    expect(info.nInputs).toBe(1);

    const branch = fixture.branches[0]!;
    let guess: Float64Array | null = null;
    for (const s of branch.samples) {
      const r: PoseResult = ok<PoseResult>(
        handle({ id: 3, op: 'solvePose', handle: info.handle, inputs: new Float64Array([s.input]), guess })
          .response,
      );
      expect(r.status.converged, r.status.message).toBe(true);
      expect(r.q).toBeInstanceOf(Float64Array);
      r.q.forEach((v, i) => {
        const want = s.q[i]!;
        const err = i % 3 === 2 ? Math.abs(wrap(v - want)) : Math.abs(v - want);
        expect(err).toBeLessThanOrEqual(i % 3 === 2 ? fixture.tolerances.angle : fixture.tolerances.position);
      });
      guess = r.q;
    }

    const dof = ok<DofReport>(handle({ id: 4, op: 'dof', handle: info.handle, q: guess! }).response);
    expect(dof).toMatchObject({
      structural: 1,
      numericalMobility: 1,
      freeAfterDrivers: 0,
      redundantEquations: 0,
    });
  });

  it('returns errors as responses, never throws', () => {
    const bad = handle({
      id: 5,
      op: 'load',
      model: { ground: { id: 'g' }, bodies: [], joints: [{ kind: 'cam' }] } as never,
    });
    expect(bad.response.ok).toBe(false);
    const missing = handle({
      id: 6,
      op: 'solvePose',
      handle: 999,
      inputs: new Float64Array([0]),
      guess: null,
    });
    expect(missing.response).toMatchObject({ ok: false, error: 'unknown model handle 999' });
    const info = ok<ModelInfo>(handle({ id: 7, op: 'load', model: fixture.model as SolverModel }).response);
    const wrong = handle({
      id: 8,
      op: 'solvePose',
      handle: info.handle,
      inputs: new Float64Array([0, 1]),
      guess: null,
    });
    expect(wrong.response.ok).toBe(false);
  });

  it('reports non-convergence in the status with null for non-finite numbers', () => {
    const info = ok<ModelInfo>(handle({ id: 9, op: 'load', model: fixture.model as SolverModel }).response);
    const r = ok<PoseResult>(
      handle({
        id: 10,
        op: 'solvePose',
        handle: info.handle,
        inputs: new Float64Array([Number.NaN]),
        guess: null,
      }).response,
    );
    expect(r.status.converged).toBe(false);
    expect(r.status.residualNorm).toBeNull();
    expect(r.status.message).toContain('non-finite');
  });
});
