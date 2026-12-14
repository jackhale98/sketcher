<script lang="ts">
  import { build } from '../version.ts';
  import { pwa } from '../pwa.svelte.ts';
  import type { BenchResult } from '../bench.ts';

  interface Props {
    open: boolean;
    solverVersion: string | null;
    onclose: () => void;
    onbench: () => Promise<BenchResult>;
  }
  let { open, solverVersion, onclose, onbench }: Props = $props();

  let dialog: HTMLDialogElement;
  let bench = $state<BenchResult | null>(null);
  let benching = $state(false);
  let copied = $state(false);
  const base = import.meta.env.BASE_URL;

  $effect(() => {
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  });

  async function runBench() {
    benching = true;
    try {
      bench = await onbench();
    } finally {
      benching = false;
    }
  }

  const report = $derived(
    bench
      ? [
          `device: ${navigator.userAgent}`,
          `build: ${build.version} (${build.commit})  solver: ${solverVersion}`,
          `four-bar single solve (worker): mean ${bench.solveMeanMs.toFixed(3)} ms, median ${bench.solveMedianMs.toFixed(3)} ms, p95 ${bench.solveP95Ms.toFixed(3)} ms  [budget < 0.5 ms]`,
          `(browsers round timers: Chrome to 0.1 ms, Safari to 1 ms; the means are the reliable figures)`,
          `360 separate single solves (M0 check), sum: ${bench.cycleSolveTotalMs.toFixed(1)} ms  (not the sampling budget: see the cycles below)`,
          `round trip median: ${bench.roundTripMedianMs.toFixed(2)} ms`,
          `converged: ${bench.converged}/${bench.samples}`,
          ...(bench.m3 ?? []).flatMap((m) => [
            `${m.name}: 360-sample cycle with velocities+accelerations ${m.cycleMs.toFixed(1)} ms (${m.solved} solved)  [budget < 50 ms]`,
            `${m.name}: drag step mean ${m.dragMeanMs.toFixed(3)} ms, worst ${m.dragMaxMs.toFixed(3)} ms  [budget < 4 ms]`,
          ]),
        ].join('\n')
      : '',
  );

  async function copy() {
    await navigator.clipboard.writeText(report);
    copied = true;
    setTimeout(() => (copied = false), 1500);
  }
</script>

<dialog bind:this={dialog} {onclose} aria-labelledby="settings-title">
  <header>
    <h2 id="settings-title">About this build</h2>
    <button onclick={onclose} aria-label="Close">✕</button>
  </header>

  <dl class="num">
    <dt>Version</dt>
    <dd data-testid="app-version">{build.version}</dd>
    <dt>Commit</dt>
    <dd data-testid="app-commit">{build.commit}</dd>
    <dt>Built</dt>
    <dd>{build.builtAt.replace('T', ' ').slice(0, 16)} UTC</dd>
    <dt>Milestone</dt>
    <dd>{build.milestone}</dd>
    <dt>Solver</dt>
    <dd>{solverVersion ?? '—'}</dd>
    <dt>Schema</dt>
    <dd>v{build.schemaVersion}</dd>
    <dt>Offline</dt>
    <dd>
      {pwa.supported ? (pwa.offlineReady ? 'cached, works offline' : 'caching…') : 'not supported here'}
    </dd>
  </dl>

  <section>
    <h3>Updates</h3>
    <p class="row">
      <button onclick={() => pwa.checkNow()} disabled={!pwa.supported}>Check for update</button>
      {#if pwa.needRefresh}
        <button class="primary" onclick={() => pwa.applyUpdate()}>Reload to update</button>
      {:else if pwa.lastCheck}
        <span class="hint">Up to date ({pwa.lastCheck})</span>
      {/if}
    </p>
  </section>

  <section>
    <h3>Solver benchmark</h3>
    <p class="hint">
      Four-bar fixture, 360 solves in the worker. Run on each real device and record in
      docs/testing/performance.md.
    </p>
    <p class="row">
      <button onclick={runBench} disabled={benching}>{benching ? 'Running…' : 'Run benchmark'}</button>
      {#if bench}<button onclick={copy}>{copied ? 'Copied' : 'Copy result'}</button>{/if}
    </p>
    {#if bench}<pre class="num" data-testid="bench-report">{report}</pre>{/if}
  </section>

  <section>
    <h3>Device tests</h3>
    <ul>
      <li>
        <a href="{base}ink-test/index.html" target="_blank" rel="noopener">Ink & input test page</a> — for the Supernote
        browser test (Gate G0)
      </li>
      <li>
        <a href="{base}spikes/rendering/index.html" target="_blank" rel="noopener">Rendering spike</a> — Canvas
        2D vs Konva at 5,000 strokes
      </li>
    </ul>
  </section>
</dialog>

<style>
  dialog {
    width: min(560px, calc(100vw - 24px));
    max-height: calc(100dvh - 24px);
    padding: 0;
    border: 1px solid var(--ink);
    border-radius: var(--radius);
    background: var(--paper-raised);
    color: var(--ink);
  }
  dialog::backdrop {
    background: rgba(31, 29, 26, 0.25);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--space-2) var(--space-2) var(--space-2) var(--space-4);
    border-bottom: var(--hairline);
  }
  h2 {
    margin: 0;
    font-size: var(--text-lg);
    font-weight: 600;
  }
  h3 {
    margin: 0 0 var(--space-2);
    font-size: var(--text-sm);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--ink-2);
  }
  section,
  dl {
    margin: 0;
    padding: var(--space-3) var(--space-4);
    border-bottom: var(--hairline);
  }
  section:last-child {
    border-bottom: 0;
  }
  dl {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 2px var(--space-4);
    font-size: var(--text-sm);
  }
  dt {
    color: var(--ink-3);
  }
  dd {
    margin: 0;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    margin: 0;
  }
  .hint {
    margin: 0 0 var(--space-2);
    color: var(--ink-3);
    font-size: var(--text-sm);
  }
  pre {
    margin: var(--space-2) 0 0;
    padding: var(--space-2);
    background: var(--paper-sunk);
    border-radius: var(--radius);
    font-size: var(--text-xs);
    white-space: pre-wrap;
    word-break: break-word;
  }
  ul {
    margin: 0;
    padding-left: var(--space-4);
    font-size: var(--text-sm);
  }
  li + li {
    margin-top: var(--space-1);
  }
</style>
