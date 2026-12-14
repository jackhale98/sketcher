<script lang="ts">
  import {
    DEFAULT_UNITS,
    formatAngle,
    formatLength,
    isSuperseded,
    wrapAngle,
    type DofReport,
    type ModelInfo,
    type PoseResult,
    type SolverModel,
  } from '@mechsketch/app-core';
  import fixture from '../../../../fixtures/mechanisms/four-bar-crank-rocker.json';
  import MechanismCanvas from './components/MechanismCanvas.svelte';
  import SettingsDialog from './components/SettingsDialog.svelte';
  import StatusLine from './components/StatusLine.svelte';
  import { runBenchmark, runM3Benchmark } from './bench.ts';
  import { pwa } from './pwa.svelte.ts';
  import { startSolver } from './solver/index.ts';
  import { build } from './version.ts';

  /*
   * M0 "solver check": the four-bar fixture solved in Rust/WASM inside the worker, stepped by
   * a crank-angle input. It proves the TS ↔ worker ↔ WASM boundary on real devices and gives
   * the owner timing numbers. The sketch canvas replaces this view in M1.
   */

  const model = fixture.model as SolverModel;
  const SAMPLE_STEP_DEG = 360 / fixture.branches[0]!.samples.length;
  const drivenJointId = model.drivers?.[0]?.jointId;
  const framing = fixture.branches.flatMap((b) => b.samples.map((s) => Float64Array.from(s.q)));

  const solver = startSolver();
  let info = $state<ModelInfo | null>(null);
  let solverVersion = $state<string | null>(null);
  let angleDeg = $state(60);
  let branch = $state(0);
  let result = $state<PoseResult | null>(null);
  let lastGood = $state<Float64Array | null>(null);
  let dof = $state<DofReport | null>(null);
  let roundTripMs = $state<number | null>(null);
  let error = $state<string | null>(null);
  let settingsOpen = $state(false);

  // Runs once: its cleanup disposes the solver, so it must not depend on reactive state.
  $effect(() => {
    (async () => {
      try {
        solverVersion = (await solver.info()).solverVersion;
        info = await solver.loadModel(model);
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
    })();
    return () => solver.dispose();
  });

  /**
   * Initial guess. Normally the previous solution (continuity), so the solver does real work at
   * every step. After a branch switch or a jump of more than 20°, a rough pose on the chosen
   * branch: the nearest fixture sample perturbed by ~2 mm and ~3°, like a hand sketch.
   */
  let prev: { q: Float64Array; deg: number; branch: number } | null = null;
  function guessFor(deg: number): Float64Array {
    const rad = (deg * Math.PI) / 180;
    if (prev && prev.branch === branch && Math.abs(deg - prev.deg) <= 20) {
      const g = Float64Array.from(prev.q);
      g[2] = prev.q[2]! + ((deg - prev.deg) * Math.PI) / 180;
      return g;
    }
    const samples = fixture.branches[branch]!.samples;
    const n = samples.length;
    const idx = ((Math.round(rad / ((2 * Math.PI) / n)) % n) + n) % n;
    const g = Float64Array.from(
      samples[idx]!.q,
      (v, i) => v + (i % 3 === 2 ? 0.05 : 0.002) * (i % 2 ? 1 : -1),
    );
    g[2] = rad;
    return g;
  }

  $effect(() => {
    if (!info) return;
    const deg = angleDeg;
    const b = branch;
    const guess = guessFor(deg);
    const handle = info.handle;
    const t0 = performance.now();
    solver.solvePose(handle, Float64Array.of((deg * Math.PI) / 180), guess, { channel: 'check' }).then(
      async (r) => {
        roundTripMs = performance.now() - t0;
        result = r;
        error = null;
        if (r.status.converged) {
          lastGood = r.q;
          prev = { q: r.q, deg, branch: b };
          if (!dof) dof = await solver.dof(handle, r.q);
        }
      },
      (e: unknown) => {
        if (!isSuperseded(e)) error = e instanceof Error ? e.message : String(e);
      },
    );
  });

  /** At fixture angles, compare with the closed-form pose stored in the fixture. */
  const fixtureCheck = $derived.by(() => {
    if (!result?.status.converged) return null;
    const k = angleDeg / SAMPLE_STEP_DEG;
    if (Math.abs(k - Math.round(k)) > 1e-9) return null;
    const samples = fixture.branches[branch]!.samples;
    const expected = samples[Math.round(k) % samples.length]!.q;
    let pos = 0;
    let ang = 0;
    result.q.forEach((v, i) => {
      if (i % 3 === 2) ang = Math.max(ang, Math.abs(wrapAngle(v - expected[i]!)));
      else pos = Math.max(pos, Math.abs(v - expected[i]!));
    });
    const ok = pos <= fixture.tolerances.position && ang <= fixture.tolerances.angle;
    return { ok, pos, ang };
  });

  const q = $derived(result?.status.converged ? result.q : lastGood);
  const rockerDeg = $derived(q ? formatAngle(wrapAngle(q[8]!), DEFAULT_UNITS) : '—');
  const couplerDeg = $derived(q ? formatAngle(wrapAngle(q[5]!), DEFAULT_UNITS) : '—');

  function step(delta: number) {
    angleDeg = (((angleDeg + delta) % 360) + 360) % 360;
  }

  async function bench() {
    if (!info) throw new Error('solver not ready');
    const r = await runBenchmark(
      solver,
      info.handle,
      Float64Array.from(fixture.branches[branch]!.samples[0]!.q),
    );
    r.m3 = await runM3Benchmark(solver);
    return r;
  }
</script>

<div class="shell">
  <header class="top">
    <div class="brand">
      <img src="{import.meta.env.BASE_URL}icons/icon.svg" alt="" width="24" height="24" />
      <span class="name">Mechanical Sketchbook</span>
      <span class="tag">solver check</span>
      <a class="back" href="#sketch">← Back to sketch</a>
    </div>
    <button class="icon" onclick={() => (settingsOpen = true)} aria-label="About this build and device tests">
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.6" /><line
          x1="12"
          y1="11"
          x2="12"
          y2="17"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
        /><circle cx="12" cy="7.5" r="1.2" fill="currentColor" />
      </svg>
    </button>
  </header>

  <main class="stage">
    <MechanismCanvas
      {model}
      bodyIds={info?.bodyIds ?? []}
      {q}
      {framing}
      metresPerCssPx={0.00025}
      {drivenJointId}
      stale={!!result && !result.status.converged}
      label="Four-bar linkage, crank at {angleDeg} degrees"
    />
    <div class="readout num" aria-label="Live values">
      <div><span class="k">θ crank</span> {formatAngle((angleDeg * Math.PI) / 180, DEFAULT_UNITS)}</div>
      <div><span class="k">θ coupler</span> {couplerDeg}</div>
      <div><span class="k">θ rocker</span> {rockerDeg}</div>
    </div>
    <div class="fixture num" data-testid="fixture-check">
      {#if fixtureCheck}
        <span class:bad={!fixtureCheck.ok}>
          {fixtureCheck.ok ? '✓ matches closed form' : '✕ differs from closed form'}
        </span>
        <span class="k">
          max |Δ| {fixtureCheck.pos.toExponential(1)} m · {fixtureCheck.ang.toExponential(1)} rad
        </span>
      {:else}
        <span class="k">closed-form check at {SAMPLE_STEP_DEG}° steps</span>
      {/if}
    </div>
    <div class="dims num">
      <span class="k">crank</span>
      {formatLength(fixture.dimensions.crank, DEFAULT_UNITS)}
      <span class="k">coupler</span>
      {formatLength(fixture.dimensions.coupler, DEFAULT_UNITS)}
      <span class="k">rocker</span>
      {formatLength(fixture.dimensions.rocker, DEFAULT_UNITS)}
      <span class="k">ground</span>
      {formatLength(fixture.dimensions.ground, DEFAULT_UNITS)}
    </div>
  </main>

  <section class="motion" aria-label="Motion">
    <div class="drive">
      <button onclick={() => step(-SAMPLE_STEP_DEG)} aria-label="Step back {SAMPLE_STEP_DEG} degrees">
        −{SAMPLE_STEP_DEG}°
      </button>
      <label class="slider">
        <span class="visually-hidden">Crank angle in degrees</span>
        <input type="range" min="0" max="359" step="1" bind:value={angleDeg} data-testid="crank-angle" />
      </label>
      <button onclick={() => step(SAMPLE_STEP_DEG)} aria-label="Step forward {SAMPLE_STEP_DEG} degrees">
        +{SAMPLE_STEP_DEG}°
      </button>
      <output class="num value">{angleDeg}°</output>
    </div>
    <div class="branch" role="group" aria-label="Assembly branch">
      <span class="k">Branch</span>
      {#each fixture.branches as b, i (b.name)}
        <button aria-pressed={branch === i} onclick={() => (branch = i)}>
          {i === 0 ? 'Open' : 'Crossed'}
        </button>
      {/each}
    </div>
  </section>

  <StatusLine
    status={result?.status ?? null}
    {dof}
    solveMs={result?.solveMs ?? null}
    {roundTripMs}
    offlineReady={pwa.offlineReady}
    {error}
  />
</div>

<SettingsDialog open={settingsOpen} {solverVersion} onclose={() => (settingsOpen = false)} onbench={bench} />

<style>
  .shell {
    display: grid;
    grid-template-rows: auto 1fr auto auto;
    height: 100%;
    padding-top: env(safe-area-inset-top);
    padding-bottom: env(safe-area-inset-bottom);
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: var(--bar-h);
    padding: 0 var(--space-2) 0 var(--space-3);
    border-bottom: var(--hairline);
  }
  .brand {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }
  .name {
    font-weight: 600;
    white-space: nowrap;
  }
  .tag {
    color: var(--ink-3);
    font-size: var(--text-sm);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .back {
    margin-left: var(--space-2);
    font-size: var(--text-sm);
    white-space: nowrap;
  }
  .icon {
    border-color: transparent;
    background: transparent;
    padding: 0;
  }
  .stage {
    position: relative;
    min-height: 0;
  }
  .readout,
  .fixture,
  .dims {
    position: absolute;
    padding: var(--space-2) var(--space-3);
    background: var(--paper-raised);
    border: var(--hairline);
    border-radius: var(--radius);
    font-size: var(--text-sm);
    pointer-events: none;
  }
  .readout {
    top: var(--space-3);
    left: var(--space-3);
  }
  .fixture {
    top: var(--space-3);
    right: var(--space-3);
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 2px;
  }
  .fixture .bad {
    color: var(--accent);
  }
  .dims {
    left: var(--space-3);
    bottom: var(--space-3);
    font-size: var(--text-xs);
  }
  .k {
    color: var(--ink-3);
    margin-right: 4px;
  }
  .dims .k:not(:first-child) {
    margin-left: var(--space-2);
  }
  .motion {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2) var(--space-4);
    padding: var(--space-2) var(--space-3);
    border-top: var(--hairline);
    background: var(--paper-raised);
  }
  .drive {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    flex: 1 1 320px;
  }
  .slider {
    flex: 1;
    display: flex;
  }
  input[type='range'] {
    width: 100%;
    min-height: var(--target);
    accent-color: var(--ink);
  }
  .value {
    min-width: 4ch;
    text-align: right;
  }
  .branch {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  @media (max-width: 560px) {
    .tag {
      display: none;
    }
    .fixture {
      top: auto;
      bottom: var(--space-3);
      right: var(--space-3);
      left: auto;
    }
    .dims {
      display: none;
    }
  }
</style>
