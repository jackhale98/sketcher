<script lang="ts">
  import { formatLength, metresToUnit, parseNumber, unitToMetres } from '@mechsketch/app-core';
  import type { UnitSettings } from '@mechsketch/schema';
  import type { Editor } from '../editor.svelte.ts';

  let { editor }: { editor: Editor } = $props();

  let dialog: HTMLDialogElement;
  let input: HTMLInputElement;
  let value = $state('');
  let unit = $state<UnitSettings['length']>('mm');
  let error = $state<string | null>(null);
  const scaleReq = $derived(editor.pendingCalibration);
  const imageReq = $derived(editor.pendingImageCalibration);
  const req = $derived(
    scaleReq ?? (imageReq ? { currentLength: imageReq.currentLength, newSegment: undefined } : null),
  );

  $effect(() => {
    if (req && !dialog.open) {
      unit = editor.doc.units.length;
      value = '';
      error = null;
      dialog.showModal();
      input.focus();
    } else if (!req && dialog.open) dialog.close();
  });

  function apply(e: SubmitEvent) {
    e.preventDefault();
    const v = parseNumber(value);
    if (v === null || v <= 0) {
      error = 'Enter a positive length.';
      return;
    }
    const metres = unitToMetres(v, unit);
    const ok = imageReq ? editor.applyImageCalibration(metres) : editor.applyCalibration(metres);
    if (!ok) {
      error = editor.notice;
      editor.notice = null;
    }
  }
</script>

<dialog
  bind:this={dialog}
  onclose={() => editor.cancelCalibration()}
  aria-labelledby="cal-title"
  data-testid="calibration-dialog"
>
  <form onsubmit={apply}>
    <h2 id="cal-title">{imageReq ? 'Calibrate image' : 'Set scale'}</h2>
    {#if req}
      <p>
        {imageReq ? 'The distance you marked on the image' : `This ${req.newSegment ? 'line' : 'reference'}`} measures
        <strong class="num">
          {formatLength(req.currentLength, editor.doc.units, {
            approximate: editor.doc.scale.status === 'uncalibrated',
          })}
        </strong>
        now. How long is it really?
      </p>
    {/if}
    <div class="row">
      <input
        bind:this={input}
        type="text"
        inputmode="decimal"
        class="num"
        bind:value
        placeholder={req ? String(Number(metresToUnit(req.currentLength, unit).toFixed(1))) : ''}
        aria-label="Real length"
        data-testid="calibration-length"
      />
      <select bind:value={unit} aria-label="Unit">
        <option value="mm">mm</option>
        <option value="cm">cm</option>
        <option value="m">m</option>
        <option value="in">in</option>
      </select>
    </div>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <p class="hint">
      {imageReq
        ? 'The image is scaled to match; the sketch is not changed.'
        : 'Everything in the sketch is scaled to match.'} You can undo this.
    </p>
    <div class="actions">
      <button type="button" onclick={() => editor.cancelCalibration()}>Cancel</button>
      <button type="submit" class="primary">{imageReq ? 'Calibrate' : 'Set scale'}</button>
    </div>
  </form>
</dialog>

<style>
  dialog {
    width: min(380px, calc(100vw - 24px));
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
    margin: 0 0 8px;
    font-size: var(--text-lg);
  }
  p {
    margin: 0 0 10px;
  }
  .row {
    display: flex;
    gap: 8px;
  }
  input,
  select {
    min-height: 44px;
    font-size: 16px;
    border: 1px solid var(--rule-strong);
    border-radius: 6px;
    background: var(--paper);
    color: var(--ink);
    padding: 0 10px;
  }
  input {
    flex: 1;
    min-width: 0;
  }
  .hint {
    margin-top: 10px;
    color: var(--ink-3);
    font-size: var(--text-sm);
  }
  .error {
    margin-top: 8px;
    color: var(--warn);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
