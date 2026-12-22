/**
 * Worker-side request handler. Pure function of (wasm module, request) so it can be tested in
 * Node against the real WASM build (test/handler.test.ts). worker.ts only wires it to messages.
 */

import type {
  DofReport,
  DragResult,
  ModelInfo,
  PoseResult,
  RateResult,
  SampleResult,
  SolveStatus,
  SolverClearance,
  SolverModel,
  SolverRequest,
  SolverResponse,
} from '@mechsketch/app-core';

interface WasmRate {
  rates: Float64Array;
  statusJson: string;
  free(): void;
}

/** The subset of the wasm-bindgen output this handler uses. */
export interface WasmSolver {
  bodyIds(): string[];
  jointIds(): string[];
  nCoords(): number;
  nInputs(): number;
  initialPose(): Float64Array;
  solvePose(inputs: Float64Array, guess: Float64Array): { q: Float64Array; statusJson: string; free(): void };
  dof(q: Float64Array): string;
  jointCoords(q: Float64Array): Float64Array;
  velocities(q: Float64Array, ud: Float64Array): WasmRate;
  accelerations(q: Float64Array, qd: Float64Array, udd: Float64Array): WasmRate;
  sample(
    inputs: Float64Array,
    start: Float64Array,
    rates: Float64Array | undefined,
    accels: Float64Array | undefined,
    stopOnLimit: boolean,
  ): {
    q: Float64Array;
    qd: Float64Array | undefined;
    qdd: Float64Array | undefined;
    codes: Uint8Array;
    stoppedAt: number;
    statusJson: string;
    free(): void;
  };
  dragSolve(
    current: Float64Array,
    body: string,
    px: number,
    py: number,
    tx: number,
    ty: number,
  ): {
    q: Float64Array;
    inputs: Float64Array;
    reached: boolean;
    settled: boolean;
    distance: number;
    statusJson: string;
    free(): void;
  };
  clearance(q: Float64Array, bodyA: string, bodyB: string): string | undefined;
  free(): void;
}

export interface WasmModule {
  Solver: new (modelJson: string) => WasmSolver;
  solverVersion(): string;
}

export interface HandlerOutput {
  response: SolverResponse;
  transfer: Transferable[];
  /** The WASM solver trapped. Its state is not to be trusted: the worker must be replaced. */
  crashed?: boolean;
}

/** The model as JSON. JSON has no NaN or Infinity: they would silently become "not given". */
function modelJson(model: SolverModel): string {
  return JSON.stringify(model, (key, value: unknown) => {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new Error(`invalid model: '${key}' is not a finite number (${value})`);
    }
    return value;
  });
}

export function createHandler(wasm: WasmModule, now: () => number = () => performance.now()) {
  const models = new Map<number, WasmSolver>();
  let nextHandle = 1;

  const get = (handle: number): WasmSolver => {
    const s = models.get(handle);
    if (!s) throw new Error(`unknown model handle ${handle}`);
    return s;
  };

  return function handle(req: SolverRequest): HandlerOutput {
    try {
      switch (req.op) {
        case 'info':
          return {
            response: { id: req.id, ok: true, result: { solverVersion: wasm.solverVersion() } },
            transfer: [],
          };
        case 'load': {
          const solver = new wasm.Solver(modelJson(req.model));
          const handle = nextHandle++;
          models.set(handle, solver);
          const initialPose = solver.initialPose();
          const result: ModelInfo = {
            handle: handle as ModelInfo['handle'],
            bodyIds: solver.bodyIds(),
            jointIds: solver.jointIds(),
            nCoords: solver.nCoords(),
            nInputs: solver.nInputs(),
            initialPose,
          };
          return { response: { id: req.id, ok: true, result }, transfer: [initialPose.buffer] };
        }
        case 'solvePose': {
          const solver = get(req.handle);
          const guess = req.guess ?? solver.initialPose();
          const t0 = now();
          const out = solver.solvePose(req.inputs, guess);
          const solveMs = now() - t0;
          const q = out.q;
          const status = JSON.parse(out.statusJson) as SolveStatus;
          out.free();
          const result: PoseResult = { q, status, solveMs };
          return { response: { id: req.id, ok: true, result }, transfer: [q.buffer] };
        }
        case 'dof': {
          const report = JSON.parse(get(req.handle).dof(req.q)) as DofReport;
          return { response: { id: req.id, ok: true, result: report }, transfer: [] };
        }
        case 'jointCoords': {
          const c = get(req.handle).jointCoords(req.q);
          return { response: { id: req.id, ok: true, result: c }, transfer: [c.buffer] };
        }
        case 'velocities':
        case 'accelerations': {
          const solver = get(req.handle);
          const out =
            req.op === 'velocities'
              ? solver.velocities(req.q, req.rates)
              : solver.accelerations(req.q, req.qd, req.accels);
          const rates = out.rates;
          const status = JSON.parse(out.statusJson) as SolveStatus;
          out.free();
          const result: RateResult = { rates, status };
          return { response: { id: req.id, ok: true, result }, transfer: [rates.buffer] };
        }
        case 'sample': {
          const solver = get(req.handle);
          const t0 = now();
          const out = solver.sample(
            req.inputs,
            req.start ?? solver.initialPose(),
            req.inputRates ?? undefined,
            req.inputAccels ?? undefined,
            req.stopOnLimit,
          );
          const solveMs = now() - t0;
          const result: SampleResult = {
            q: out.q,
            codes: out.codes,
            stoppedAt: out.stoppedAt < 0 ? null : out.stoppedAt,
            status: JSON.parse(out.statusJson) as SolveStatus,
            solveMs,
          };
          const qd = out.qd;
          const qdd = out.qdd;
          if (qd) result.qd = qd;
          if (qdd) result.qdd = qdd;
          out.free();
          const transfer: Transferable[] = [result.q.buffer, result.codes.buffer];
          if (qd) transfer.push(qd.buffer);
          if (qdd) transfer.push(qdd.buffer);
          return { response: { id: req.id, ok: true, result }, transfer };
        }
        case 'drag': {
          const solver = get(req.handle);
          const { body, point, target } = req.target;
          const t0 = now();
          const out = solver.dragSolve(req.current, body, point[0], point[1], target[0], target[1]);
          const solveMs = now() - t0;
          const result: DragResult = {
            q: out.q,
            inputs: out.inputs,
            reached: out.reached,
            settled: out.settled,
            distance: out.distance,
            status: JSON.parse(out.statusJson) as SolveStatus,
            solveMs,
          };
          out.free();
          return {
            response: { id: req.id, ok: true, result },
            transfer: [result.q.buffer, result.inputs.buffer],
          };
        }
        case 'clearance': {
          const json = get(req.handle).clearance(req.q, req.bodyA, req.bodyB);
          const result: SolverClearance | null =
            json === undefined ? null : (JSON.parse(json) as SolverClearance);
          return { response: { id: req.id, ok: true, result }, transfer: [] };
        }
        case 'unload': {
          const solver = models.get(req.handle);
          models.delete(req.handle);
          solver?.free();
          return { response: { id: req.id, ok: true, result: undefined }, transfer: [] };
        }
      }
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) {
        const error = `the solver crashed on this request (${e.message})`;
        return { response: { id: req.id, ok: false, error }, transfer: [], crashed: true };
      }
      const error = e instanceof Error ? e.message : String(e);
      return { response: { id: req.id, ok: false, error }, transfer: [] };
    }
  };
}
