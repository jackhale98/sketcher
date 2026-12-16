<script lang="ts">
  import { formatLength } from '@mechsketch/app-core';
  import { DECLARED_SCALES, CSS_PX_METRES } from '@mechsketch/app-core';
  import type { Editor } from '../editor.svelte.ts';

  let { editor }: { editor: Editor } = $props();

  const scale = $derived.by(() => {
    const s = editor.doc.scale;
    if (s.status === 'uncalibrated') return { text: 'Scale not set', warn: true };
    if (s.status === 'calibrated' && s.calibration)
      return {
        text: `Calibrated · ref ${formatLength(s.calibration.realLength, editor.doc.units)}`,
        warn: false,
      };
    const ratio = s.nominalMetresPerCssPx / CSS_PX_METRES;
    const named = DECLARED_SCALES.find((d) => Math.abs(d.ratio - ratio) < 1e-9);
    return { text: `Declared ${named?.label ?? `1:${ratio.toPrecision(3)}`}`, warn: false };
  });
  const mech = $derived(editor.mechanism.summary());
  const empty = $derived(editor.emptyJointedParts().length);
</script>

<div class="chips" role="group" aria-label="Sketch status">
  <button
    class="ui-chip"
    class:warn={scale.warn}
    onclick={() => editor.setTool('calibrate')}
    title="Set the drawing scale from a known length"
    aria-label={scale.warn ? 'Scale not set. Set scale.' : `${scale.text}. Set scale again.`}
    data-testid="scale-status"
  >
    {#if scale.warn}<span class="dot" aria-hidden="true"></span>{/if}{scale.text}
  </button>
  {#if mech}
    <button
      class="ui-chip"
      class:warn={mech.warn}
      title={mech.detail}
      onclick={() => (editor.notice = mech.detail)}
      data-testid="mechanism-status"
    >
      <span class="dot" aria-hidden="true"></span>{mech.text}
    </button>
    {#if empty}
      <button class="ui-chip warn" onclick={() => editor.removeEmptyParts()} data-testid="remove-empty-parts">
        Remove empty part{empty > 1 ? 's' : ''}
      </button>
    {/if}
    {#if editor.mechanism.status?.assembledPoses}
      <button class="ui-chip" onclick={() => editor.mechanism.assemble(editor.doc)} data-testid="assemble">
        Assemble
      </button>
    {/if}
  {/if}
  {#if editor.doc.layers?.length && editor.activeLayer}
    {@const l = editor.activeLayer}
    <button
      class="ui-chip layer"
      onclick={() => (editor.panel = editor.panel === 'layers' ? null : 'layers')}
      title="Drawing on {l.name}: open the layers"
      aria-label="Layer: {l.name}. Open the layers"
      data-testid="active-layer"
    >
      <span class="dot" style:background={l.color ?? 'var(--ink)'}></span><span class="name">{l.name}</span>
    </button>
  {/if}
</div>

<style>
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    max-width: 100%;
    pointer-events: none;
  }
  .chips > :global(*) {
    pointer-events: auto;
  }
  .name {
    max-width: 9em;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
