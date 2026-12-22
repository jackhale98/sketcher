<script lang="ts">
  import {
    formatAngle,
    formatLength,
    isApproximate,
    metresToUnit,
    parseNumber,
    unitToMetres,
    studyMeasurementIds,
    studySeries,
    seriesUnit,
    sampleTimes,
    type Evaluated,
    type ProbeSeries,
    studyCsv,
  } from '@mechsketch/app-core';
  import { fileName } from '../download.ts';
  import { build } from '../version.ts';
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
    if (!editor.activeStudyId || editor.eink) playing = false;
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
    const [a, b, n] = [from, to, String(steps)].map(parseNumber);
    if (a == null || b == null || n == null) {
      editor.notice = 'Enter numbers for the range and steps.';
      return;
    }
    if (study) editor.setMotionRange(study.id, toSI(a), toSI(b), n);
  }
  // Solver codes per sample: 0 valid, 1 solved but a joint is outside its range, 2 not solved.
  const limitSteps = $derived((r?.codes ?? []).flatMap((c, i) => (c === 1 ? [i] : [])));
  const here = $derived(r?.codes[editor.studyIndex] ?? 0);

  const measurements = $derived(
    (study ? studyMeasurementIds(editor.doc, study) : [])
      .map((id) => editor.doc.measurements.find((m) => m.id === id))
      .filter((m): m is Measurement => !!m),
  );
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

  // Plots (plan §11.2): any probe series, stacked, sharing the input axis and the cursor.
  let speedText = $state('');
  // The study shown, not its latest evaluation: moving a part evaluates it again, and what was
  // typed and picked here stays.
  const studyId = $derived(r?.studyId);
  $effect(() => {
    void studyId;
    speedText = angleDriven ? '60' : '10';
  });
  const speed = $derived.by(() => {
    const v = parseNumber(speedText);
    if (v === null || v === 0) return undefined;
    return angleDriven ? (v * 2 * Math.PI) / 60 : unitToMetres(v, u.length);
  });
  let byTime = $state(false);
  const series = $derived(r && study && !r.message ? studySeries(editor.doc, study, r, { speed }) : []);
  const hasRates = $derived(
    series.some((x) => x.quantity === 'velocity' || x.quantity === 'angularVelocity'),
  );
  const groups = $derived.by(() => {
    const by = (f: (x: ProbeSeries) => boolean) => series.filter(f);
    return [
      {
        name: 'Measurements',
        items: by((x) => !!x.measurementId && (x.quantity === 'length' || x.quantity === 'angle')),
      },
      {
        name: 'Velocity and acceleration',
        items: by((x) => !!x.measurementId && x.quantity !== 'length' && x.quantity !== 'angle'),
      },
      { name: 'Joints', items: by((x) => x.id.startsWith('joint:')) },
      { name: 'Parts', items: by((x) => x.id.startsWith('part:')) },
    ].filter((g) => g.items.length);
  });
  let shown = $state<string[] | null>(null);
  $effect(() => {
    void studyId;
    shown = null;
  });
  // Until something is picked: the minimum clearance, else the first scalar measurement, else a
  // point's speed.
  const shownIds = $derived.by(() => {
    if (shown) return shown.filter((id) => series.some((x) => x.id === id));
    const first =
      series.find((x) => x.id === r?.minClearance?.measurementId) ??
      series.find((x) => x.measurementId && !x.id.includes(':')) ??
      series.find((x) => x.id.endsWith(':speed')) ??
      series[0];
    return first ? [first.id] : [];
  });
  function pickMeasurement(m: Measurement) {
    const id = series.find((x) => x.measurementId === m.id)?.id;
    if (id) shown = [id, ...shownIds.filter((x) => x !== id)];
  }
  const xs = $derived(
    byTime && speed && hasRates && r
      ? sampleTimes(r, speed)
      : (r?.coords ?? []).map((c) =>
          r?.coordinate === 'angle' ? (c * 180) / Math.PI : metresToUnit(c, u.length),
        ),
  );
  function exportCsv() {
    if (!r || !study) return;
    const text = studyCsv(
      editor.doc,
      study,
      r,
      { appVersion: build.version, commit: build.commit, exportedAt: new Date().toISOString() },
      { speed },
    );
    editor.saveOut(fileName(`${editor.doc.title} - ${study.name}`, 'csv'), text, 'text/csv;charset=utf-8');
  }
  const fmt = (v: number) => {
    const a = Math.abs(v);
    return String(a >= 1000 || a === 0 ? Math.round(v) : Number(v.toPrecision(3)));
  };
  const plots = $derived(
    shownIds
      .map((id) => series.find((x) => x.id === id)!)
      .map((s) => {
        const { unit, factor } = seriesUnit(s.quantity, u);
        const m =
          s.measurementId && s.id === s.measurementId ? measurements.find((x) => x.id === s.id) : undefined;
        const t = m?.target;
        let target: { lo: number; hi: number } | null = null;
        if (t) {
          const v = t.value * factor;
          const dt = (t.tolerance ?? 0) * factor;
          target =
            t.op === '>='
              ? { lo: v - dt, hi: Infinity }
              : t.op === '<='
                ? { lo: -Infinity, hi: v + dt }
                : { lo: v - dt, hi: v + dt };
        }
        return {
          s,
          unit,
          ys: s.values.map((v) => (v === null ? null : v * factor)),
          fails: new Set(m ? (r?.failures.find((f) => f.measurementId === m.id)?.indices ?? []) : []),
          target,
        };
      }),
  );

  /** Shrunk to its name and play controls, so more of the drawing shows (kept between motions). */
  let folded = $state(false);
</script>

{#if r && study}
  <section
    class="panel"
    class:folded
    aria-label="{noun === 'motion' ? 'Motion' : 'Sweep'} {study.name}"
    data-testid="study-panel"
  >
    <button
      class="grip"
      onclick={() => (folded = !folded)}
      aria-expanded={!folded}
      aria-label={folded ? 'Show the whole panel' : 'Shrink the panel to its controls'}
      data-testid="study-fold-handle"
    >
      <span aria-hidden="true"></span>
    </button>
    <header>
      <h2>{study.name}</h2>
      <button
        class="icon"
        onclick={() => (folded = !folded)}
        aria-expanded={!folded}
        aria-label={folded ? 'Show the whole panel' : 'Shrink the panel'}
        title={folded ? 'Show the whole panel' : 'Shrink to the play controls'}
        data-testid="study-fold"
      >
        <Icon name={folded ? 'up' : 'chevron'} size={18} />
      </button>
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
        {#if !editor.eink}
          <!-- E Ink: motion is stepped, never played (plan §5.5). -->
          <button
            class="icon"
            onclick={() => (playing = !playing)}
            aria-label={playing ? 'Pause' : 'Play'}
            aria-pressed={playing}
            data-testid="study-play"
          >
            <Icon name={playing ? 'pause' : 'play'} size={18} />
          </button>
        {/if}
        <span class="num pos" data-testid="study-position">
          {editor.studyIndex + 1}/{n} · {coordText(r.coords[editor.studyIndex] ?? 0)}
        </span>
      </div>
      <div class="rest">
        {#if driver}
          <form class="range" onsubmit={applyRange} aria-label="Motion range">
            <label>
              From <input class="num" inputmode="decimal" bind:value={from} data-testid="motion-from" />
            </label>
            <label>
              to <input class="num" inputmode="decimal" bind:value={to} data-testid="motion-to" />
            </label>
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
                <tr
                  class:on={shownIds.some((x) => x === m.id || x.startsWith(`${m.id}:`))}
                  onclick={() => pickMeasurement(m)}
                >
                  <td class="name">{m.name}</td>
                  <td class:fail={e?.status === 'fail'} class:pass={e?.status === 'pass'}>{text(m, e)}</td>
                  <td>{rg.min}</td>
                  <td>{rg.max}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        {:else}
          <p class="msg">
            This {noun} reads no measurements. Pin some (Measure tool){noun === 'sweep'
              ? ' and run a new sweep'
              : '; new ones are read automatically'}.
          </p>
        {/if}
        {#if series.length}
          <div class="plots-head">
            <select
              aria-label="Add a plot"
              data-testid="plot-add"
              value=""
              onchange={(e) => {
                const el = e.currentTarget as HTMLSelectElement;
                if (el.value) shown = [...shownIds.filter((x) => x !== el.value), el.value];
                el.value = '';
              }}
            >
              <option value="">Add a plot…</option>
              {#each groups as g (g.name)}
                <optgroup label={g.name}>
                  {#each g.items as x (x.id)}
                    <option value={x.id} disabled={shownIds.includes(x.id)}>{x.label}</option>
                  {/each}
                </optgroup>
              {/each}
            </select>
            {#if hasRates}
              <label class="speed">
                at <input
                  class="num"
                  inputmode="decimal"
                  bind:value={speedText}
                  aria-label="Input speed"
                  data-testid="plot-speed"
                />
                {angleDriven ? 'rpm' : `${u.length}/s`}
              </label>
              <button
                class="link"
                aria-pressed={byTime}
                onclick={() => (byTime = !byTime)}
                data-testid="plot-time"
              >
                {byTime ? 'Against time' : 'Against input'}
              </button>
            {/if}
            <button class="link" onclick={exportCsv} data-testid="export-csv">Export CSV</button>
          </div>
          {#each plots as p (p.s.id)}
            {@const now = p.ys[editor.studyIndex]}
            <div class="plot-title" data-testid="plot-title">
              <span class="name">{p.s.label}</span>
              <span class="num now">{now === null || now === undefined ? '—' : fmt(now)} {p.unit}</span>
              <button
                class="icon small"
                onclick={() => (shown = shownIds.filter((x) => x !== p.s.id))}
                aria-label="Remove the plot of {p.s.label}"
              >
                <Icon name="close" size={14} />
              </button>
            </div>
            <Plot
              {xs}
              ys={p.ys}
              index={editor.studyIndex}
              fails={p.fails}
              target={p.target}
              height={plots.length > 1 ? 110 : 150}
              xLabel={(x) =>
                byTime && hasRates
                  ? `${fmt(x)} s`
                  : `${Number(x.toFixed(1))}${r.coordinate === 'angle' ? '°' : ` ${u.length}`}`}
              yLabel={(y) => `${fmt(y)}${p.unit === '°' ? '°' : ''}`}
              onpick={(i) => editor.setStudyIndex(i)}
              label="{p.s.label} ({p.unit}) across the {noun}"
            />
          {/each}
        {/if}
      </div>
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
    border: 1px solid var(--rule);
    border-radius: 20px;
    box-shadow: var(--shadow-2);
    font-size: var(--text-sm);
  }
  header {
    display: flex;
    align-items: center;
  }
  .folded .rest {
    display: none;
  }
  .grip {
    display: none;
  }
  @media (max-width: 719px) {
    .panel {
      padding-top: 0;
    }
    .grip {
      display: flex;
      justify-content: center;
      align-items: center;
      width: 100%;
      /* A finger-sized grip (WCAG 2.2 target size), though the bar drawn on it is small. */
      min-height: 32px;
      padding: 0;
      border: 0;
      background: transparent;
    }
    .grip span {
      width: 40px;
      height: 5px;
      border-radius: 3px;
      background: var(--rule-strong);
    }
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
    /* The position goes to a line of its own on the narrowest phones. */
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }
  .step input {
    flex: 1;
    min-width: 60px;
    /* The slider's box is what a finger can hit: as tall as the step buttons. */
    height: 36px;
    margin: 0;
    accent-color: var(--ink);
  }
  /* E Ink: stepping is the only motion, so the step buttons are large and outlined. */
  :global(:root[data-eink]) .step .icon {
    min-width: 48px;
    min-height: 48px;
    border: 2px solid #000;
  }
  .pos {
    margin-left: auto;
    white-space: nowrap;
  }
  .summary {
    margin: 4px 0;
  }
  .bad {
    color: var(--warn);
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
    color: var(--warn);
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
  .plots-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin: 6px 0 2px;
    color: var(--ink-2);
  }
  .plots-head select {
    min-height: 36px;
    max-width: 100%;
    font-size: 16px;
    border: 1px solid var(--rule-strong);
    border-radius: 6px;
    background: var(--paper);
    color: var(--ink);
  }
  .speed input {
    width: 52px;
    min-height: 36px;
    padding: 0 6px;
    font-size: 16px;
    border: 1px solid var(--rule-strong);
    border-radius: 6px;
    background: var(--paper);
    color: var(--ink);
  }
  .plot-title {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 6px;
  }
  .plot-title .name {
    flex: 1;
    font-weight: 600;
  }
  .plot-title .now {
    color: var(--ink-2);
  }
  .icon.small {
    min-width: 32px;
    min-height: 32px;
  }
  .why summary {
    cursor: pointer;
    color: var(--ink-3);
  }
</style>
