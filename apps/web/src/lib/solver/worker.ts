/// <reference lib="webworker" />
/**
 * Dedicated solver worker hosting the WASM module (plan §7.3–7.4).
 * Requests are handled strictly in arrival order; latest-wins is enforced by the client.
 */

import init, * as wasm from './generated/kinematics.js';
import type { SolverRequest } from '@mechsketch/app-core';
import { createHandler } from './handler.ts';

declare const self: DedicatedWorkerGlobalScope;

const ready = init().then(() => createHandler(wasm));

self.addEventListener('message', (ev: MessageEvent<SolverRequest>) => {
  ready.then(
    (handle) => {
      const { response, transfer } = handle(ev.data);
      self.postMessage(response, transfer);
    },
    (e: unknown) => {
      self.postMessage({ id: ev.data.id, ok: false, error: `solver failed to load: ${String(e)}` });
    },
  );
});
