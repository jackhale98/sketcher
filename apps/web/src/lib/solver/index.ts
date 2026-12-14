import { createSolverClient, type SolverApi } from '@mechsketch/app-core';

/** Start the solver worker and return the typed client. One per app. */
export function startSolver(): SolverApi {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'solver' });
  return createSolverClient(worker);
}
