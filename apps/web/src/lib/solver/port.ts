/**
 * A worker port that survives its worker. A worker can die (out of memory, a crash in the WASM
 * module, a script that did not load); its unanswered requests would then wait for ever. Here
 * they are answered with an error, and the next request starts a new worker, which first gets the
 * models loaded so far. Callers keep their model handles: the port gives out its own and
 * translates them to the present worker's.
 */

import type { ModelInfo, PortLike, SolverModel, SolverRequest, SolverResponse } from '@mechsketch/app-core';

/** The part of `Worker` used here. */
export interface WorkerLike {
  postMessage(message: unknown, transfer: Transferable[]): void;
  addEventListener(type: string, listener: (ev: Event) => void): void;
  terminate(): void;
}

type Listener = (ev: { data: unknown }) => void;

interface LoadedModel {
  model: SolverModel;
  /** Its handle in the present worker, or why it has none. */
  at: number | { error: string };
}

export function createRestartingPort(spawn: () => WorkerLike): PortLike {
  const listeners = new Set<Listener>();
  const models = new Map<number, LoadedModel>();
  /** Requests the present worker has not answered. */
  const unanswered = new Map<number, SolverRequest>();
  /** Reloads the present worker has not answered: request id → our handle. */
  const reloads = new Map<number, number>();
  /** Requests waiting for the reloads. */
  let held: { req: SolverRequest; transfer: Transferable[] }[] = [];
  let worker: WorkerLike | null = null;
  let nextHandle = 1;
  let nextReload = -1; // the client's ids are positive
  let closed = false;

  const answer = (response: SolverResponse) => {
    for (const l of [...listeners]) l({ data: response });
  };

  function send(req: SolverRequest, transfer: Transferable[]): void {
    let out = req;
    if ('handle' in req) {
      const at = models.get(req.handle)?.at ?? { error: `unknown model handle ${req.handle}` };
      if (req.op === 'unload') models.delete(req.handle);
      if (typeof at !== 'number') {
        // A model the worker never got is unloaded already.
        if (req.op === 'unload') answer({ id: req.id, ok: true, result: undefined });
        else answer({ id: req.id, ok: false, error: at.error });
        return;
      }
      out = { ...req, handle: at };
    }
    unanswered.set(req.id, req);
    try {
      worker!.postMessage(out, transfer);
    } catch (e) {
      unanswered.delete(req.id);
      throw e;
    }
  }

  function onMessage(response: SolverResponse): void {
    const reloaded = reloads.get(response.id);
    if (reloaded !== undefined) {
      reloads.delete(response.id);
      models.get(reloaded)!.at = response.ok
        ? (response.result as ModelInfo).handle
        : { error: response.error };
      if (reloads.size > 0) return;
      const waiting = held;
      held = [];
      for (const { req, transfer } of waiting) {
        try {
          send(req, transfer);
        } catch (e) {
          answer({ id: req.id, ok: false, error: `request not sent: ${String(e)}` });
        }
      }
      return;
    }
    const req = unanswered.get(response.id);
    unanswered.delete(response.id);
    if (req?.op === 'load' && response.ok) {
      const info = response.result as ModelInfo;
      const handle = nextHandle++;
      models.set(handle, { model: req.model, at: info.handle });
      answer({ ...response, result: { ...info, handle: handle as ModelInfo['handle'] } });
      return;
    }
    answer(response);
  }

  function onDeath(why: string): void {
    worker?.terminate();
    worker = null;
    // It died of a model it was given back: do not try that again.
    if (reloads.size > 0) models.clear();
    reloads.clear();
    const ids = [...unanswered.keys(), ...held.map((h) => h.req.id)];
    unanswered.clear();
    held = [];
    for (const id of ids) answer({ id, ok: false, error: `the solver stopped: ${why}` });
  }

  function start(): void {
    const w = spawn();
    worker = w;
    // Events of a worker already replaced say nothing about the present one.
    const on = (type: string, f: (ev: Event) => void) =>
      w.addEventListener(type, (ev) => {
        if (worker === w) f(ev);
      });
    on('message', (ev) => onMessage((ev as MessageEvent<SolverResponse>).data));
    on('error', (ev) => onDeath((ev as ErrorEvent).message || 'its worker failed'));
    on('messageerror', () => onDeath('an answer could not be read'));
    for (const handle of models.keys()) reloads.set(nextReload--, handle);
    for (const [id, handle] of reloads) {
      w.postMessage({ id, op: 'load', model: models.get(handle)!.model } satisfies SolverRequest, []);
    }
  }

  start();
  return {
    postMessage(message, transfer = []) {
      if (closed) throw new Error('the solver was closed');
      const req = message as SolverRequest;
      if (!worker) start();
      if (reloads.size > 0) held.push({ req, transfer: transfer as Transferable[] });
      else send(req, transfer as Transferable[]);
    },
    addEventListener: (_type, listener) => void listeners.add(listener),
    removeEventListener: (_type, listener) => void listeners.delete(listener),
    terminate() {
      closed = true;
      worker?.terminate();
      worker = null;
    },
  };
}
