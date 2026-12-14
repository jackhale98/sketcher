<script lang="ts">
  import { formatLength, partPivot, unitToMetres, type Point } from '@mechsketch/app-core';
  import type { Editor } from '../editor.svelte.ts';

  let { editor, bodyId, onclose }: { editor: Editor; bodyId: string | null; onclose: () => void } = $props();

  const DIRS = [
    { deg: '0', arrow: '→' },
    { deg: '90', arrow: '↑' },
    { deg: '180', arrow: '←' },
    { deg: '270', arrow: '↓' },
  ];

  let dialog: HTMLDialogElement;
  let kind = $state<'slide' | 'rotate'>('slide');
  let direction = $state('0');
  let from = $state('0');
  let to = $state('20');
  let steps = $state('40');
  let centre = $state<Point | null>(null);
  let error = $state<string | null>(null);
  let selected = $state<Set<string>>(new Set());
  /** True while the dialog is hidden for picking a centre on the canvas. */
  let picking = false;

  const body = $derived(bodyId ? editor.doc.model.bodies.find((b) => b.id === bodyId) : undefined);
  const u = $derived(editor.doc.units);

  $effect(() => {
    if (bodyId && !dialog.open) {
      error = null;
      selected = new Set(editor.doc.measurements.map((m) => m.id));
      dialog.showModal();
    } else if (!bodyId && dialog.open) dialog.close();
  });

  function setKind(k: 'slide' | 'rotate') {
    kind = k;
    if (k === 'rotate') {
      from = '0';
      to = '90';
    } else {
      from = '0';
      to = '20';
    }
  }

  function pickCentre() {
    const id = bodyId!;
    picking = true;
    dialog.close();
    editor.pickSweepCentre(id, (p) => {
      picking = false;
      centre = p;
      dialog.showModal();
    });
  }

  function run(e: SubmitEvent) {
    e.preventDefault();
    if (!bodyId) return;
    const a = Number(from.replace(',', '.'));
    const b = Number(to.replace(',', '.'));
    const n = Math.round(Number(steps));
    if (![a, b, n].every(Number.isFinite)) {
      error = 'Enter numbers for the range and steps.';
      return;
    }
    const ok =
      kind === 'slide'
        ? editor.createSweep({
            bodyId,
            kind,
            axisAngle: (Number(direction) * Math.PI) / 180,
            from: unitToMetres(a, u.length),
            to: unitToMetres(b, u.length),
            steps: n,
            measurementIds: [...selected],
          })
        : editor.createSweep({
            bodyId,
            kind,
            ...(centre ? { centre } : {}),
            from: (a * Math.PI) / 180,
            to: (b * Math.PI) / 180,
            steps: n,
            measurementIds: [...selected],
          });
    if (ok) {
      centre = null;
      onclose();
    } else error = editor.notice;
  }

  const centreText = $derived.by(() => {
    if (!bodyId) return '';
    const c = centre ?? partPivot(editor.doc, bodyId);
    return `${centre ? 'picked point' : 'part centre'} (${formatLength(c.x, u)}, ${formatLength(c.y, u)})`;
  });
</script>

<dialog
  bind:this={dialog}
  onclose={() => (picking ? null : onclose())}
  aria-labelledby="sweep-title"
  data-testid="sweep-dialog"
>
  <form onsubmit={run}>
    <h2 id="sweep-title">Sweep {body?.name ?? ''}</h2>
    <p class="hint">
      Moves the part through a range in steps and reads every chosen measurement at each step. The part's
      position in the sketch is not changed.
    </p>
    <div class="seg" role="radiogroup" aria-label="Kind of sweep">
      <button
        type="button"
        role="radio"
        aria-checked={kind === 'slide'}
        class:on={kind === 'slide'}
        onclick={() => setKind('slide')}
      >
        Slide
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={kind === 'rotate'}
        class:on={kind === 'rotate'}
        onclick={() => setKind('rotate')}
      >
        Rotate
      </button>
    </div>
    {#if kind === 'slide'}
      <div class="row">
        <span>Direction</span>
        {#each DIRS as dir (dir.deg)}
          <button
            type="button"
            class="dir"
            class:on={direction === dir.deg}
            onclick={() => (direction = dir.deg)}
            aria-label="{dir.deg} degrees"
          >
            {dir.arrow}
          </button>
        {/each}
        <input
          type="text"
          inputmode="decimal"
          class="num short"
          bind:value={direction}
          aria-label="Direction in degrees"
        />
        <span class="unit">°</span>
      </div>
    {:else}
      <div class="row">
        <span>Centre</span>
        <span class="small">{centreText}</span>
        <button type="button" onclick={pickCentre}>Pick…</button>
      </div>
    {/if}
    <div class="row">
      <span>From</span>
      <input
        type="text"
        inputmode="decimal"
        class="num short"
        bind:value={from}
        aria-label="Range start"
        data-testid="sweep-from"
      />
      <span>to</span>
      <input
        type="text"
        inputmode="decimal"
        class="num short"
        bind:value={to}
        aria-label="Range end"
        data-testid="sweep-to"
      />
      <span class="unit">{kind === 'slide' ? u.length : '°'}</span>
    </div>
    <div class="row">
      <span>Steps</span>
      <input type="number" min="1" max="2000" class="num short" bind:value={steps} aria-label="Steps" />
    </div>
    {#if editor.doc.measurements.length}
      <fieldset>
        <legend>Measurements to read</legend>
        {#each editor.doc.measurements as m (m.id)}
          <label class="check">
            <input
              type="checkbox"
              checked={selected.has(m.id)}
              onchange={(e) => {
                const s = new Set(selected);
                if ((e.currentTarget as HTMLInputElement).checked) s.add(m.id);
                else s.delete(m.id);
                selected = s;
              }}
            />
            {m.name}
          </label>
        {/each}
      </fieldset>
    {:else}
      <p class="hint">
        Tip: pin measurements first (for example a Clearance between two parts) to read them across the sweep.
      </p>
    {/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <div class="actions">
      <button type="button" onclick={onclose}>Cancel</button>
      <button type="submit" class="primary" data-testid="run-sweep">Run sweep</button>
    </div>
  </form>
</dialog>

<style>
  dialog {
    width: min(440px, calc(100vw - 16px));
    max-height: calc(100dvh - 16px);
    padding: 16px;
    border: 1px solid var(--ink);
    border-radius: 10px;
    background: var(--paper-raised);
    color: var(--ink);
  }
  dialog::backdrop {
    background: rgba(31, 29, 26, 0.25);
  }
  h2 {
    margin: 0 0 4px;
    font-size: var(--text-lg);
  }
  .hint,
  .small {
    color: var(--ink-3);
    font-size: var(--text-sm);
  }
  .hint {
    margin: 0 0 10px;
  }
  .seg {
    display: flex;
    gap: 4px;
    margin-bottom: 8px;
  }
  .seg button,
  .dir {
    min-height: 40px;
  }
  .on {
    background: var(--ink);
    color: var(--paper);
    border-color: var(--ink);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin: 8px 0;
  }
  .row > span:first-child {
    width: 72px;
    color: var(--ink-3);
    font-size: var(--text-sm);
  }
  input {
    min-height: 40px;
    padding: 0 8px;
    font-size: 16px;
    border: 1px solid var(--rule-strong);
    border-radius: 6px;
    background: var(--paper);
    color: var(--ink);
  }
  .short {
    width: 80px;
  }
  .unit {
    color: var(--ink-3);
  }
  fieldset {
    margin: 8px 0;
    padding: 6px 10px;
    border: var(--hairline);
    border-radius: 8px;
  }
  legend {
    font-size: var(--text-sm);
    color: var(--ink-2);
  }
  .check {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
    font-size: var(--text-sm);
  }
  .check input {
    min-height: 0;
    width: 18px;
    height: 18px;
    accent-color: var(--ink);
  }
  .error {
    color: var(--accent);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
