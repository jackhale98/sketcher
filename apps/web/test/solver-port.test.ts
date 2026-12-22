/**
 * The solver port when its worker dies: nothing waits for ever, the next call starts another
 * worker, and models loaded before keep their handles. Fake workers run the real handler and
 * the real WASM build (run `pnpm build:wasm` first).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSolverClient, type SolverModel, type SolverRequest } from '@mechsketch/app-core';
import { createHandler, type WasmModule } from '../src/lib/solver/handler.ts';
import { createRestartingPort, type WorkerLike } from '../src/lib/solver/port.ts';
import * as wasm from '../src/lib/solver/generated/kinematics.js';
import fixture from '../../../fixtures/mechanisms/four-bar-crank-rocker.json' with { type: 'json' };

const model = fixture.model as SolverModel;

beforeAll(() => {
  const file = join(import.meta.dirname, '../src/lib/solver/generated/kinematics_bg.wasm');
  wasm.initSync({ module: readFileSync(file) });
});

class FakeWorker implements WorkerLike {
  readonly requests: SolverRequest[] = [];
  /** Requests this worker leaves unanswered. */
  silent: (req: SolverRequest) => boolean = () => false;
  terminated = false;
  private readonly handle = createHandler(wasm);
  private readonly listeners: { type: string; f: (ev: Event) => void }[] = [];

  postMessage(message: unknown): void {
    const req = message as SolverRequest;
    this.requests.push(req);
    if (this.silent(req)) return;
    queueMicrotask(() => this.emit('message', { data: this.handle(req).response }));
  }
  addEventListener(type: string, f: (ev: Event) => void): void {
    this.listeners.push({ type, f });
  }
  terminate(): void {
    this.terminated = true;
  }
  emit(type: string, ev: object): void {
    for (const l of this.listeners) if (l.type === type) l.f(ev as Event);
  }
}

function setup(prepare: (w: FakeWorker, index: number) => void = () => undefined) {
  const workers: FakeWorker[] = [];
  const port = createRestartingPort(() => {
    const w = new FakeWorker();
    prepare(w, workers.length);
    workers.push(w);
    return w;
  });
  return { workers, client: createSolverClient(port) };
}

describe('solver port', () => {
  it('rejects what a dead worker had not answered, and solves on with a new one', async () => {
    const { workers, client } = setup();
    // Two models, the first unloaded, so the handles of the second worker differ from ours.
    const gone = await client.loadModel(model);
    const info = await client.loadModel(model);
    await client.unload(gone.handle);
    const inputs = new Float64Array([1]);
    const before = await client.solvePose(info.handle, inputs);

    workers[0]!.silent = () => true;
    const waiting = client.dof(info.handle, info.initialPose);
    const solving = client.solvePose(info.handle, inputs, undefined, { channel: 'other' });
    workers[0]!.emit('error', { message: 'out of memory' });
    await expect(waiting).rejects.toThrow('the solver stopped: out of memory');
    await expect(solving).rejects.toThrow('the solver stopped');
    expect(workers).toHaveLength(1);
    expect(workers[0]!.terminated).toBe(true);

    // The same handle, without loading the model again.
    const after = await client.solvePose(info.handle, inputs);
    expect(workers).toHaveLength(2);
    expect(Array.from(after.q)).toEqual(Array.from(before.q));
    expect(workers[1]!.requests.map((r) => r.op)).toEqual(['load', 'solvePose']);
    await expect(client.dof(gone.handle, info.initialPose)).rejects.toThrow('unknown model handle');
    // A late word from the old worker changes nothing.
    workers[0]!.emit('error', { message: 'late' });
    await expect(client.info()).resolves.toBeDefined();
    expect(workers).toHaveLength(2);
  });

  it('does not reload a model for ever that kills the worker', async () => {
    const { workers, client } = setup((w, i) => {
      if (i === 1) w.silent = (r) => r.op === 'load';
    });
    const info = await client.loadModel(model);
    workers[0]!.emit('messageerror', {});
    const p = client.dof(info.handle, info.initialPose);
    workers[1]!.emit('error', { message: 'crash' });
    await expect(p).rejects.toThrow('crash');
    await expect(client.dof(info.handle, info.initialPose)).rejects.toThrow('unknown model handle');
    // Loading it afresh works.
    await expect(client.loadModel(model)).resolves.toBeDefined();
  });

  it('gives way when closed', async () => {
    const { workers, client } = setup();
    const p = client.info();
    client.dispose();
    await expect(p).rejects.toThrow('disposed');
    expect(workers[0]!.terminated).toBe(true);
    await expect(client.info()).rejects.toThrow('disposed');
    expect(workers).toHaveLength(1);
  });
});

describe('solver handler failures', () => {
  it('refuses a model with a number JSON cannot carry', () => {
    const handle = createHandler(wasm);
    for (const bad of [NaN, Infinity]) {
      const joints = model.joints.map((j, i) => (i === 0 ? { ...j, limits: { min: 0, max: bad } } : j));
      const { response } = handle({ id: 1, op: 'load', model: { ...model, joints } as SolverModel });
      expect(response).toMatchObject({ ok: false });
      expect(!response.ok && response.error).toContain("'max' is not a finite number");
    }
  });

  it('reports a crash as one, and forgets the model even if it cannot be freed', () => {
    class Trapping extends wasm.Solver {
      override dof(): string {
        throw new WebAssembly.RuntimeError('unreachable');
      }
      override free(): void {
        throw new Error('attempted to take ownership of Rust value while it was borrowed');
      }
    }
    const handle = createHandler({ ...wasm, Solver: Trapping } as unknown as WasmModule);
    handle({ id: 1, op: 'load', model });
    const crash = handle({ id: 2, op: 'dof', handle: 1, q: new Float64Array(9) });
    expect(crash.crashed).toBe(true);
    expect(crash.response).toMatchObject({ ok: false, error: expect.stringContaining('crashed') as string });
    handle({ id: 3, op: 'unload', handle: 1 });
    // Gone: a second unload has nothing to do.
    expect(handle({ id: 4, op: 'unload', handle: 1 }).response.ok).toBe(true);
  });

  it('answers a pose with NaN instead of hanging on it', () => {
    const handle = createHandler(wasm);
    handle({ id: 1, op: 'load', model });
    const q = new Float64Array(9).fill(NaN);
    expect(handle({ id: 2, op: 'dof', handle: 1, q }).response).toMatchObject({ ok: false });
    const v = handle({ id: 3, op: 'velocities', handle: 1, q, rates: new Float64Array([1]) }).response;
    expect(v).toMatchObject({ ok: true, result: { status: { converged: false } } });
  });
});
