<script lang="ts">
  import {
    formatAngle,
    formatLength,
    isApproximate,
    metresToUnit,
    unitToMetres,
    studyMeasurementIds,
    type Evaluated,
  } from '@mechsketch/app-core';
  import type { Measurement } from '@mechsketch/schema';
  import type { Editor } from '../editor.svelte.ts';
  import Icon from './Icon.svelte';
  import Plot from './Plot.svelte';

  let { editor }: { editor: Editor } = $props();

  const r = $derived(editor.studyResult);
  const study = $derived(r ? editor.doc.studies.find((s) => s.id === r.studyId) : undefined);
  const u = $derived(editor.doc.units);
  const approx = $derived(isApproximate(editor.doc));
  const L = (m: number) => formatLength(m, u, { approximate: approx });
  const coordText = (v: number) => (r?.coordinate === 'angle' ? formatAngle(v, u) : L(v));
  const n = $derived(r?.params.length ?? 0);
  const noun = $derived(study?.kind === 'motion' ? 'motion' : 'sweep');

  // Play: run to the end, then back to the start, and on (step mode stays available everywhere).
  // A motion that stopped part way turns back at its last solved step.
  let playing = $state(false);
  let forward = true;
  $effect(() => {
    if (!playing || !r || n < 2) return;
    const last = r.stop ? Math.max(0, r.stop.index - 1) : n - 1;
    if (last < 1) return;
    const id = setInterval(() => {
      const i = Math.min(editor.studyIndex, last);
      if (forward && i >= last) forward = false;
      else if (!forward && i <= 0) forward = true;
      editor.setStudyIndex(i + (forward ? 1 : -1));
    }, 60);
    return () => clearInterval(id);
  });
  $effect(() => {
    if (!editor.activeStudyId) playing = false;
  });

  // Motion range: the driver's law in display units (degrees or the length unit).
  const driver = $derived(
    study?.kind === 'motion' ? editor.doc.model.drivers.find((d) => d.id === study.driverIds[0]) : undefined,
  );
  const angleDriven = $derived(driver?.coordinate === 'angle');
  const toShow = (v: number) =>
    String(
      +(angleDriven ? (v * 180) / Math.PI : metresToUnit(v, u.length)).toFixed(
        angleDriven ? 1 : u.lengthPrecision,
      ),
    );
  const toSI = (v: number) => (angleDriven ? (v * Math.PI) / 180 : unitToMetres(v, u.length));
  let from = $state('');
  let to = $state('');
  let steps = $state('');
  $effect(() => {
    if (driver?.law.kind === 'linear' && study) {
      from = toShow(driver.law.start);
      to = toShow(driver.law.end);
      steps = String(study.steps);
    }
  });
  function applyRange(e: SubmitEvent) {
    e.preventDefault();
    const num = (x: string) => Number(x.replace(',', '.'));
    if (study) editor.setMotionRange(study.id, toSI(num(from)), toSI(num(to)), num(steps));
  }
  // Solver codes per sample: 0 valid, 1 solved but a joint is outside its range, 2 not solved.
  const limitSteps = $derived((r?.codes ?? []).flatMap((c, i) => (c === 1 ? [i] : [])));
  const here = $derived(r?.codes[editor.studyIndex] ?? 0);

  const measurements = $derived(
    (study ? studyMeasurementIds(editor.doc, study) : [])
      .map((id) => editor.doc.measurements.find((m) => m.id === id))
      .filter((m): m is Measurement => !!m),
  );
  let chosen = $state<string | null>(null);
  const plotted = $derived.by(() => {
    const scalarOnes = measurements.filter(
      (m) => m.kind === 'distance' || m.kind === 'angle' || m.kind === 'clearance',
    );
    return (
      scalarOnes.find((m) => m.id === chosen) ??
      scalarOnes.find((m) => m.id === r?.minClearance?.measurementId) ??
      scalarOnes[0] ??
      null
    );
  });

  const isAngle = (m: Measurement) => m.kind === 'angle';
  const show = (m: Measurement, v: number) => (isAngle(m) ? formatAngle(v, u) : L(v));
  const disp = (m: Measurement, v: number) => (isAngle(m) ? (v * 180) / Math.PI : metresToUnit(v, u.length));

  function text(m: Measurement, e: Evaluated | undefined): string {
    if (!e) return '—';
    if (e.broken) return 'broken';
    const v = e.value;
    if (!v) return e.reason ?? '—';
    switch (v.kind) {
      case 'delta':
        return `${L(v.dx)}, ${L(v.dy)}`;
      case 'position':
        return `${L(v.x)}, ${L(v.y)}`;
      case 'clearance':
        return v.result.overlap ? 'overlap' : L(v.value);
      default:
        return show(m, v.value);
    }
  }

  function range(id: string, m: Measurement): { min: string; max: string } {
    const vals = (r?.probes.get(id) ?? []).map((e) => e.scalar).filter((x): x is number => x !== null);
    if (!vals.length) return { min: '—', max: '—' };
    return { min: show(m, Math.min(...vals)), max: show(m, Math.max(...vals)) };
  }

  const fails = $derived(new Set(r?.failures.find((f) => f.measurementId === plotted?.id)?.indices ?? []));
  const target = $derived.by(() => {
    const t = plotted?.target;
    if (!t || !plotted) return null;
    const tol = t.tolerance ?? 0;
    const v = disp(plotted, t.value);
    const dt = disp(plotted, tol);
    return t.op === '>='
      ? { lo: v - dt, hi: Infinity }
      : t.op === '<='
        ? { lo: -Infinity, hi: v + dt }
        : { lo: v - dt, hi: v + dt };
  });
</script>

{#if r && study}
  <section
    class="panel"
    aria-label="{noun === 'motion' ? 'Motion' : 'Sweep'} {study.name}"
    data-testid="study-panel"
  >
    <header>
      <h2>{study.name}</h2>
      <button class="icon" onclick={() => editor.closeStudy()} aria-label="Close {noun}">
        <Icon name="close" size={18} />
      </button>
    </header>
    {#if r.message}
      <p class="msg" role="status">{r.message}</p>
    {:else}
      <div class="step" role="group" aria-label="Step through the {noun}">
        <button
          class="icon"
          onclick={() => editor.setStudyIndex(editor.studyIndex - 1)}
          disabled={editor.studyIndex === 0}
          aria-label="Previous step"
          data-testid="study-prev"
        >
          <Icon name="prev" size={18} />
        </button>
        <input
          type="range"
          min="0"
          max={n - 1}
          step="1"
          value={editor.studyIndex}
          oninput={(e) => editor.setStudyIndex(Number((e.currentTarget as HTMLInputElement).value))}
          aria-label="{noun === 'motion' ? 'Motion' : 'Sweep'} step"
          data-testid="study-slider"
        />
        <button
          class="icon"
          onclick={() => editor.setStudyIndex(editor.studyIndex + 1)}
          disabled={editor.studyIndex >= n - 1}
          aria-label="Next step"
          data-testid="study-next"
        >
          <Icon name="next" size={18} />
        </button>
        <button
          class="icon"
          onclick={() => (playing = !playing)}
          aria-label={playing ? 'Pause' : 'Play'}
          aria-pressed={playing}
          data-testid="study-play"
        >
          <Icon name={playing ? 'pause' : 'play'} size={18} />
        </button>
        <span class="num pos" data-testid="study-position">
          {editor.studyIndex + 1}/{n} · {coordText(r.coords[editor.studyIndex] ?? 0)}
        </span>
      </div>
      {#if driver}
        <form class="range" onsubmit={applyRange} aria-label="Motion range">
          <label>
            From <input class="num" inputmode="decimal" bind:value={from} data-testid="motion-from" />
          </label>
          <label>to <input class="num" inputmode="decimal" bind:value={to} data-testid="motion-to" /></label>
          <span class="unit">{angleDriven ? '°' : u.length}</span>
          <label>
            Steps <input class="num" inputmode="numeric" bind:value={steps} data-testid="motion-steps" />
          </label>
          <button type="submit" data-testid="motion-apply">Apply</button>
          <button
            type="button"
            onclick={() => editor.openRangeDial(driver.jointId)}
            data-testid="motion-dial"
          >
            Drag ends…
          </button>
          <button
            type="button"
            onclick={() => editor.undriveJoint(driver.jointId)}
            data-testid="motion-undrive"
          >
            Stop driving
          </button>
        </form>
      {/if}
      {#if here === 2}
        <p class="summary bad" role="status" data-testid="study-step-state">Not solved at this step.</p>
      {:else if here === 1}
        <p class="summary bad" role="status" data-testid="study-step-state">
          A joint is outside its range at this step.
        </p>
      {/if}
      {#if r.stop}
        <div class="summary bad" data-testid="study-stop">
          {r.stop.text}
          {#if r.stop.detail}
            <details class="why">
              <summary>Why</summary>
              {r.stop.detail}
            </details>
          {/if}
        </div>
      {/if}
      {#if limitSteps.length}
        <p class="summary bad" data-testid="study-limits">
          Outside a joint's range at {limitSteps.length} of {n} steps.
          <button class="link" onclick={() => editor.setStudyIndex(limitSteps[0]!)}>Go to the first</button>
        </p>
      {/if}
      {#if r.minClearance}
        {@const mc = r.minClearance}
        <p class="summary num" class:bad={mc.overlap} data-testid="min-clearance">
          Minimum clearance {mc.overlap ? 'overlap' : L(mc.value)} at {coordText(r.coords[mc.index] ?? 0)}
          <button class="link" onclick={() => editor.setStudyIndex(mc.index)}>Go to it</button>
        </p>
      {/if}
      {#if r.failures.length}
        <p class="summary bad">
          {#each r.failures as f (f.measurementId)}
            {editor.doc.measurements.find((m) => m.id === f.measurementId)?.name ?? 'A measurement'} misses its
            target at {f.indices.length} of {n} steps.
          {/each}
        </p>
      {/if}
      {#if measurements.length}
        <table class="num">
          <thead><tr><th>Measurement</th><th>Now</th><th>Min</th><th>Max</th></tr></thead>
          <tbody>
            {#each measurements as m (m.id)}
              {@const e = r.probes.get(m.id)?.[editor.studyIndex]}
              {@const rg = range(m.id, m)}
              <tr class:on={plotted?.id === m.id} onclick={() => (chosen = m.id)}>
                <td class="name">{m.name}</td>
                <td class:fail={e?.status === 'fail'} class:pass={e?.status === 'pass'}>{text(m, e)}</td>
                <td>{rg.min}</td>
                <td>{rg.max}</td>
              </tr>
            {/each}
          </tbody>
        </table>
        {#if plotted}
          <Plot
            xs={r.coords.map((c) =>
              r.coordinate === 'angle' ? (c * 180) / Math.PI : metresToUnit(c, u.length),
            )}
            ys={(r.probes.get(plotted.id) ?? []).map((e) =>
              e.scalar === null ? null : disp(plotted, e.scalar),
            )}
            index={editor.studyIndex}
            {fails}
            {target}
            xLabel={(x) => `${Number(x.toFixed(1))}${r.coordinate === 'angle' ? '°' : ` ${u.length}`}`}
            yLabel={(y) => `${Number(y.toFixed(2))}${isAngle(plotted) ? '°' : ''}`}
            onpick={(i) => editor.setStudyIndex(i)}
            label="{plotted.name} across the {noun}"
          />
        {/if}
      {:else}
        <p class="msg">
          This {noun} reads no measurements. Pin some (Measure tool){noun === 'sweep'
            ? ' and run a new sweep'
            : '; new ones are read automatically'}.
        </p>
      {/if}
    {/if}
  </section>
{/if}

<style>
  .panel {
    width: 420px;
    max-width: calc(100vw - 16px);
    max-height: 52dvh;
    overflow: auto;
    padding: 6px 10px 10px;
    background: var(--paper-raised);
    border: 1px solid var(--ink);
    border-radius: 10px;
    font-size: var(--text-sm);
  }
  header {
    display: flex;
    align-items: center;
  }
  h2 {
    flex: 1;
    margin: 0;
    font-size: var(--text-md);
  }
  .icon {
    min-width: 40px;
    min-height: 40px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    border-color: transparent;
  }
  .icon:disabled {
    opacity: 0.3;
  }
  .step {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .step input {
    flex: 1;
    min-width: 60px;
    accent-color: var(--ink);
  }
  .pos {
    white-space: nowrap;
  }
  .summary {
    margin: 4px 0;
  }
  .bad {
    color: var(--accent);
  }
  .link {
    min-height: 28px;
    min-width: 0;
    padding: 0 6px;
    margin-left: 4px;
    font-size: var(--text-xs);
  }
  table {
    width: 100%;
    border-collapse: collapse;
    margin: 6px 0;
  }
  th {
    text-align: right;
    font-weight: 600;
    color: var(--ink-3);
    font-family: var(--font-ui);
    font-size: var(--text-xs);
    padding: 2px 4px;
  }
  th:first-child,
  td.name {
    text-align: left;
    font-family: var(--font-ui);
  }
  td {
    text-align: right;
    padding: 4px;
    border-top: var(--hairline);
  }
  tr {
    cursor: pointer;
  }
  tr.on td.name {
    font-weight: 600;
  }
  .pass {
    color: var(--ok);
  }
  .fail {
    color: var(--accent);
  }
  .msg {
    color: var(--ink-2);
  }
  .range {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin: 6px 0;
    font-size: var(--text-sm);
    color: var(--ink-2);
  }
  .range input {
    width: 64px;
    min-height: 36px;
    padding: 0 6px;
    font-size: 16px;
    border: 1px solid var(--rule-strong);
    border-radius: 6px;
    background: var(--paper);
    color: var(--ink);
  }
  .range button {
    min-height: 36px;
  }
  .why {
    color: var(--ink-2);
    margin-top: 2px;
  }
  .why summary {
    cursor: pointer;
    color: var(--ink-3);
  }
</style>
