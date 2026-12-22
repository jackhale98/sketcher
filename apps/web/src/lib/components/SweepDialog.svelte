<script lang="ts">
  import {
    describePath,
    formatLength,
    isApproximate,
    metresToUnit,
    parseNumber,
    partPivot,
    unitToMetres,
    type Point,
  } from '@mechsketch/app-core';
  import type { PathRef } from '@mechsketch/schema';
  import type { Editor } from '../editor.svelte.ts';

  type Kind = 'slide' | 'rotate' | 'path';

  let {
    editor,
    bodyId,
    preset = null,
    onclose,
  }: {
    editor: Editor;
    bodyId: string | null;
    /** Open on "Path" with this path already chosen (e.g. from "Sweep a part along this…"). */
    preset?: { path: PathRef } | null;
    onclose: () => void;
  } = $props();

  const DIRS = [
    { deg: '0', arrow: '→' },
    { deg: '90', arrow: '↑' },
    { deg: '180', arrow: '←' },
    { deg: '270', arrow: '↓' },
  ];

  let dialog: HTMLDialogElement;
  let kind = $state<Kind>('slide');
  // Raw: these go into the document, which must hold plain (cloneable) objects.
  let path = $state.raw<PathRef | null>(null);
  let orientation = $state<'fixed' | 'tangent'>('fixed');
  let pin = $state.raw<Point | null>(null);
  let direction = $state('0');
  let from = $state('0');
  let to = $state('20');
  let steps = $state('40');
  let centre = $state<Point | null>(null);
  let error = $state<string | null>(null);
  let selected = $state<Set<string>>(new Set());
  /**
   * True while the dialog is hidden for picking on the canvas. The dialog's close event can
   * arrive after it has been reopened, so the handler also ignores it while the dialog is open.
   */
  let picking = false;

  const body = $derived(bodyId ? editor.doc.model.bodies.find((b) => b.id === bodyId) : undefined);
  const u = $derived(editor.doc.units);

  const pathInfo = $derived(path ? describePath(editor.doc, path) : null);

  $effect(() => {
    if (bodyId && !dialog.open && !picking) {
      error = null;
      // Points and paths picked for the last part mean nothing for this one.
      pin = null;
      centre = null;
      path = preset?.path ?? null;
      selected = new Set(editor.doc.measurements.map((m) => m.id));
      if (preset) setKind('path');
      dialog.showModal();
    } else if (!bodyId && dialog.open) dialog.close();
  });

  /** Range defaults: the whole path, in display units. */
  function wholePath() {
    from = '0';
    const info = path ? describePath(editor.doc, path) : null;
    to =
      info && typeof info !== 'string'
        ? String(+metresToUnit(info.length, u.length).toFixed(u.lengthPrecision))
        : '20';
  }

  function setKind(k: Kind) {
    kind = k;
    if (k === 'rotate') {
      from = '0';
      to = '90';
    } else if (k === 'path') wholePath();
    else {
      from = '0';
      to = '20';
    }
  }

  /** Hide the dialog while the person taps the canvas, then come back. */
  function pickOnCanvas(start: (resume: () => void, cancelled: (back: boolean) => void) => void) {
    picking = true;
    dialog.close();
    const resume = () => {
      picking = false;
      error = editor.notice;
      editor.notice = null;
      dialog.showModal();
    };
    // Escape comes back here without a point; choosing another tool leaves the sweep.
    start(resume, (back) => {
      if (back) resume();
      else {
        picking = false;
        onclose();
      }
    });
  }

  function pickPath() {
    const id = bodyId!;
    pickOnCanvas((resume, cancelled) =>
      editor.pickSweepPath(
        id,
        (ref) => {
          if (ref) {
            path = ref;
            wholePath();
          }
          resume();
        },
        cancelled,
      ),
    );
  }

  function pickPin() {
    const id = bodyId!;
    pickOnCanvas((resume, cancelled) =>
      editor.pickSweepCentre(
        id,
        (p) => {
          pin = p;
          resume();
        },
        cancelled,
        'Tap the point of the part that rides the path',
      ),
    );
  }

  function reverse() {
    if (path) path = { ...path, reversed: !path.reversed };
  }

  function pickCentre() {
    const id = bodyId!;
    pickOnCanvas((resume, cancelled) =>
      editor.pickSweepCentre(
        id,
        (p) => {
          centre = p;
          resume();
        },
        cancelled,
      ),
    );
  }

  function run(e: SubmitEvent) {
    e.preventDefault();
    if (!bodyId) return;
    const a = parseNumber(from);
    const b = parseNumber(to);
    const s = parseNumber(String(steps));
    if (a === null || b === null || s === null) {
      error = 'Enter numbers for the range and steps.';
      return;
    }
    const n = Math.round(s);
    const dir = parseNumber(direction);
    if (kind === 'slide' && dir === null) {
      error = 'Enter the direction as a number of degrees.';
      return;
    }
    if (kind === 'path' && !path) {
      error = 'Pick the path to follow first.';
      return;
    }
    const ok =
      kind === 'path'
        ? editor.createSweep({
            bodyId,
            kind,
            path: path!,
            orientation,
            ...(pin ? { pin } : {}),
            from: unitToMetres(a, u.length),
            to: unitToMetres(b, u.length),
            steps: n,
            measurementIds: [...selected],
          })
        : kind === 'slide'
          ? editor.createSweep({
              bodyId,
              kind,
              axisAngle: (dir! * Math.PI) / 180,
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
      path = null;
      pin = null;
      onclose();
    } else {
      error = editor.notice;
      editor.notice = null;
    }
  }

  const pinText = $derived.by(() => {
    if (!bodyId) return '';
    const c = pin ?? partPivot(editor.doc, bodyId);
    const o = { approximate: isApproximate(editor.doc) };
    return `${pin ? 'picked point' : 'part centre'} (${formatLength(c.x, u, o)}, ${formatLength(c.y, u, o)})`;
  });

  const pathText = $derived.by(() => {
    if (!pathInfo) return 'none chosen';
    if (typeof pathInfo === 'string') return pathInfo;
    const what =
      pathInfo.kind === 'stroke'
        ? 'freehand stroke (smoothed)'
        : pathInfo.pieces === 1
          ? '1 piece'
          : `${pathInfo.pieces} pieces`;
    const len = formatLength(pathInfo.length, u, { approximate: isApproximate(editor.doc) });
    return `${what}, ${len}${pathInfo.closed ? ', closed loop' : ''}${path?.reversed ? ', reversed' : ''}`;
  });

  const centreText = $derived.by(() => {
    if (!bodyId) return '';
    const c = centre ?? partPivot(editor.doc, bodyId);
    const o = { approximate: isApproximate(editor.doc) };
    return `${centre ? 'picked point' : 'part centre'} (${formatLength(c.x, u, o)}, ${formatLength(c.y, u, o)})`;
  });
</script>

<dialog
  bind:this={dialog}
  onclose={() => (picking || dialog.open ? null : onclose())}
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
      <button
        type="button"
        role="radio"
        aria-checked={kind === 'path'}
        class:on={kind === 'path'}
        onclick={() => setKind('path')}
        data-testid="sweep-kind-path"
      >
        Along a path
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
    {:else if kind === 'path'}
      <div class="row">
        <span>Path</span>
        <span class="small" data-testid="sweep-path">{pathText}</span>
        <button type="button" onclick={pickPath} data-testid="pick-path">{path ? 'Change…' : 'Pick…'}</button>
        {#if path}<button type="button" onclick={reverse} aria-label="Reverse the path direction">
            ⇄ Reverse
          </button>{/if}
      </div>
      <div class="row">
        <span>Part</span>
        <div class="seg inline" role="radiogroup" aria-label="How the part turns">
          <button
            type="button"
            role="radio"
            aria-checked={orientation === 'fixed'}
            class:on={orientation === 'fixed'}
            onclick={() => (orientation = 'fixed')}
          >
            Stays upright
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={orientation === 'tangent'}
            class:on={orientation === 'tangent'}
            onclick={() => (orientation = 'tangent')}
            data-testid="orientation-tangent"
          >
            Turns with path
          </button>
        </div>
      </div>
      <div class="row">
        <span>Rides on</span>
        <span class="small">{pinText}</span>
        <button type="button" onclick={pickPin}>Pick…</button>
      </div>
      <p class="hint">
        The point snaps onto the path at the start; distances are measured along the path from its start.
      </p>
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
      <span class="unit">{kind === 'rotate' ? '°' : u.length}</span>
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
    border: 0;
    border-radius: var(--radius-sheet);
    background: var(--paper-raised);
    color: var(--ink);
    box-shadow: var(--shadow-2);
    pointer-events: auto;
  }
  dialog::backdrop {
    background: var(--scrim);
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
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 8px;
  }
  .seg.inline {
    margin-bottom: 0;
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
    color: var(--warn);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
