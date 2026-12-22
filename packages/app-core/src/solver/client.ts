/**
 * Main-thread solver client over a worker port. DOM-free: the port is structural (PortLike).
 */

import type {
  DofReport,
  DragResult,
  ModelHandle,
  ModelInfo,
  PortLike,
  PoseResult,
  RateResult,
  SampleResult,
  SolverApi,
  SolverClearance,
  SolverInfo,
  SolverModel,
  SolverRequest,
  SolverResponse,
} from './api.ts';
import { LatestWins } from './latest-wins.ts';

type Outgoing = SolverRequest extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never;

export class SolverWorkerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SolverWorkerError';
  }
}

export function createSolverClient(port: PortLike): SolverApi {
  let nextId = 1;
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();
  const scheduler = new LatestWins();
  let disposed = false;

  const onMessage = (ev: { data: unknown }) => {
    const msg = ev.data as SolverResponse;
    const w = waiting.get(msg.id);
    if (!w) return;
    waiting.delete(msg.id);
    if (msg.ok) w.resolve(msg.result);
    else w.reject(new SolverWorkerError(msg.error));
  };
  port.addEventListener('message', onMessage);

  function call<T>(req: Outgoing, transfer: unknown[] = []): Promise<T> {
    if (disposed) return Promise.reject(new SolverWorkerError('solver client disposed'));
    const id = nextId++;
    return new Promise<T>((resolve, reject) => {
      waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
      try {
        port.postMessage({ ...req, id }, transfer);
      } catch (e) {
        // Never sent (e.g. something that cannot be cloned): no answer will come.
        waiting.delete(id);
        reject(new SolverWorkerError(`request not sent: ${e instanceof Error ? e.message : String(e)}`));
      }
    });
  }

  return {
    info: () => call<SolverInfo>({ op: 'info' }),
    loadModel: (model: SolverModel) => call<ModelInfo>({ op: 'load', model }),
    solvePose(h, inputs, guess, opts) {
      const channel = opts?.channel ?? `pose:${h}`;
      return scheduler.schedule(channel, () => {
        // Copy so the caller's arrays stay usable after transfer.
        const i = new Float64Array(inputs);
        const g = guess ? new Float64Array(guess) : null;
        const transfer: unknown[] = g ? [i.buffer, g.buffer] : [i.buffer];
        return call<PoseResult>({ op: 'solvePose', handle: h, inputs: i, guess: g }, transfer);
      });
    },
    dof: (h: ModelHandle, q: Float64Array) =>
      call<DofReport>({ op: 'dof', handle: h, q: new Float64Array(q) }),
    jointCoords: (h, q) => call<Float64Array>({ op: 'jointCoords', handle: h, q: new Float64Array(q) }),
    velocities: (h, q, rates) =>
      call<RateResult>({
        op: 'velocities',
        handle: h,
        q: new Float64Array(q),
        rates: new Float64Array(rates),
      }),
    accelerations: (h, q, qd, accels) =>
      call<RateResult>({
        op: 'accelerations',
        handle: h,
        q: new Float64Array(q),
        qd: new Float64Array(qd),
        accels: new Float64Array(accels),
      }),
    sample(h, spec, opts) {
      return scheduler.schedule(opts?.channel ?? `sample:${h}`, () => {
        const inputs = new Float64Array(spec.inputs);
        const start = spec.start ? new Float64Array(spec.start) : null;
        const inputRates = spec.inputRates ? new Float64Array(spec.inputRates) : null;
        const inputAccels = spec.inputAccels ? new Float64Array(spec.inputAccels) : null;
        const transfer = [inputs, start, inputRates, inputAccels]
          .filter((a) => a !== null)
          .map((a) => a!.buffer);
        return call<SampleResult>(
          {
            op: 'sample',
            handle: h,
            inputs,
            start,
            inputRates,
            inputAccels,
            stopOnLimit: spec.stopOnLimit ?? false,
          },
          transfer,
        );
      });
    },
    dragSolve(h, current, target, opts) {
      return scheduler.schedule(opts?.channel ?? `drag:${h}`, () => {
        const c = new Float64Array(current);
        return call<DragResult>({ op: 'drag', handle: h, current: c, target }, [c.buffer]);
      });
    },
    clearance: (h, q, bodyA, bodyB) =>
      call<SolverClearance | null>({ op: 'clearance', handle: h, q: new Float64Array(q), bodyA, bodyB }),
    unload: (h: ModelHandle) => call<void>({ op: 'unload', handle: h }),
    dispose() {
      disposed = true;
      port.removeEventListener('message', onMessage);
      for (const w of waiting.values()) w.reject(new SolverWorkerError('solver client disposed'));
      waiting.clear();
      port.terminate?.();
    },
  };
}
