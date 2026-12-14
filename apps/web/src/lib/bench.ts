import { isSuperseded, type ModelHandle, type SolverApi, type SolverModel } from '@mechsketch/app-core';

/** M3 budgets per fixture, all measured inside the worker (plan §14.4). */
export interface M3Bench {
  name: string;
  /** 360-sample cycle with velocities and accelerations (budget < 50 ms). */
  cycleMs: number;
  solved: number;
  /** Drag step following a pointer on a 10 mm circle (budget < 4 ms). */
  dragMeanMs: number;
  dragMaxMs: number;
}

export interface BenchResult {
  m3?: M3Bench[];
  samples: number;
  solveMeanMs: number;
  solveMedianMs: number;
  solveP95Ms: number;
  roundTripMedianMs: number;
  cycleSolveTotalMs: number;
  converged: number;
}

const quantile = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? Number.NaN;
};

/**
 * Step the driver through a full cycle (360 × 1°), each solve warm-started from the previous
 * result. Measures solver time inside the worker and main-thread round trip separately.
 * This is a benchmark of repeated position solves, not the M3 sampling/continuation feature.
 */
export async function runBenchmark(
  solver: SolverApi,
  h: ModelHandle,
  start: Float64Array,
  steps = 360,
): Promise<BenchResult> {
  const solve: number[] = [];
  const rt: number[] = [];
  let guess = start;
  let converged = 0;
  for (let k = 0; k < steps; k++) {
    const input = Float64Array.of((2 * Math.PI * k) / steps);
    const t0 = performance.now();
    try {
      const r = await solver.solvePose(h, input, guess, { channel: 'bench' });
      rt.push(performance.now() - t0);
      solve.push(r.solveMs);
      if (r.status.converged) {
        converged++;
        guess = r.q;
      }
    } catch (e) {
      if (!isSuperseded(e)) throw e;
    }
  }
  return {
    samples: steps,
    solveMeanMs: solve.reduce((a, b) => a + b, 0) / Math.max(1, solve.length),
    solveMedianMs: quantile(solve, 0.5),
    solveP95Ms: quantile(solve, 0.95),
    roundTripMedianMs: quantile(rt, 0.5),
    cycleSolveTotalMs: solve.reduce((a, b) => a + b, 0),
    converged,
  };
}

interface FixtureJson {
  model: SolverModel;
  cases: { start: number[]; inputs: number[][] }[];
}

/**
 * M3 budgets on the two heaviest fixtures that exercise them: the four-bar (the reference)
 * and the 9-body compound gripper. Fixtures load on demand (a separate chunk), so they never
 * weigh on the app itself.
 */
export async function runM3Benchmark(solver: SolverApi): Promise<M3Bench[]> {
  const [fourBar, gripper] = await Promise.all([
    import('../../../../fixtures/mechanisms/four-bar-crank-rocker.json'),
    import('../../../../fixtures/mechanisms/compound-gripper.json'),
  ]);
  const runs: { name: string; f: FixtureJson; body: string; point: [number, number] }[] = [
    { name: 'four-bar', f: fourBar.default as unknown as FixtureJson, body: 'coupler', point: [0.06, 0.02] },
    {
      name: 'compound gripper',
      f: gripper.default as unknown as FixtureJson,
      body: 'finger-right',
      point: [0.008, 0],
    },
  ];
  const out: M3Bench[] = [];
  for (const { name, f, body, point } of runs) {
    const info = await solver.loadModel(f.model);
    const c = f.cases[0]!;
    const a = c.inputs[0]![0]!;
    const b = c.inputs[c.inputs.length - 1]![0]!;
    const inputs = Float64Array.from({ length: 360 }, (_, k) => a + ((b - a) * k) / 359);
    const s = await solver.sample(
      info.handle,
      {
        inputs,
        start: Float64Array.from(c.start),
        inputRates: new Float64Array(360).fill(1),
        inputAccels: new Float64Array(360),
      },
      { channel: 'bench-sample' },
    );
    const solved = s.codes.filter((x) => x !== 2).length;
    // Drag: follow a pointer around a 10 mm circle from the first sample's pose.
    let q: Float64Array = s.q.slice(0, info.nCoords);
    const bi = info.bodyIds.indexOf(body);
    const [x, y, t] = [q[3 * bi]!, q[3 * bi + 1]!, q[3 * bi + 2]!];
    const p0: [number, number] = [
      x + Math.cos(t) * point[0] - Math.sin(t) * point[1],
      y + Math.sin(t) * point[0] + Math.cos(t) * point[1],
    ];
    const times: number[] = [];
    for (let k = 0; k < 200; k++) {
      const ang = k * 0.05;
      const target: [number, number] = [p0[0] + 0.01 * (Math.cos(ang) - 1), p0[1] + 0.01 * Math.sin(ang)];
      const r = await solver.dragSolve(info.handle, q, { body, point, target }, { channel: 'bench-drag' });
      times.push(r.solveMs);
      q = r.q;
    }
    await solver.unload(info.handle);
    out.push({
      name,
      cycleMs: s.solveMs,
      solved,
      dragMeanMs: times.reduce((u, v) => u + v, 0) / times.length,
      dragMaxMs: Math.max(...times),
    });
  }
  return out;
}
