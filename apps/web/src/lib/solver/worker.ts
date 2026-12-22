/// <reference lib="webworker" />
/**
 * Dedicated solver worker hosting the WASM module (plan §7.3–7.4).
 * Requests are handled strictly in arrival order; latest-wins is enforced by the client.
 *
 * When the module cannot be loaded or has trapped, the worker answers the request and then fails:
 * the main thread replaces it before the next request (port.ts).
 */

import init, * as wasm from './generated/kinematics.js';
import type { SolverRequest, SolverResponse } from '@mechsketch/app-core';
import { createHandler } from './handler.ts';

declare const self: DedicatedWorkerGlobalScope;

const ready = init().then(() => createHandler(wasm));

/** An uncaught error in a task of its own (not a rejected promise) reaches the main thread. */
function fail(message: string): void {
  setTimeout(() => {
    throw new Error(message);
  });
}

function send(response: SolverResponse, transfer: Transferable[] = []): void {
  try {
    self.postMessage(response, transfer);
  } catch (e) {
    self.postMessage({ id: response.id, ok: false, error: `result not sent: ${String(e)}` });
  }
}

self.addEventListener('message', (ev: MessageEvent<SolverRequest>) => {
  ready.then(
    (handle) => {
      const { response, transfer, crashed } = handle(ev.data);
      send(response, transfer);
      if (crashed) fail('the solver crashed');
    },
    (e: unknown) => {
      const error = `solver failed to load: ${String(e)}`;
      send({ id: ev.data.id, ok: false, error });
      fail(error);
    },
  );
});
