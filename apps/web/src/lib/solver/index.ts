import { createSolverClient, type SolverApi } from '@mechsketch/app-core';
import { createRestartingPort } from './port.ts';

/**
 * Start the solver worker and return the typed client. One per app: if the worker dies, the
 * calls it had not answered reject, and the next call starts another (port.ts).
 */
export function startSolver(): SolverApi {
  return createSolverClient(
    createRestartingPort(
      () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'solver' }),
    ),
  );
}
