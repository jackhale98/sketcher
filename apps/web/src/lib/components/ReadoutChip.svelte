<script lang="ts">
  import { isApproximate, readoutFields } from '@mechsketch/app-core';
  import type { Editor } from '../editor.svelte.ts';

  let { editor }: { editor: Editor } = $props();

  const shown = $derived(
    editor.prefs.readoutTiming === 'live' ? (editor.readout ?? editor.lastReadout) : editor.lastReadout,
  );
  const fields = $derived(shown ? readoutFields(shown, editor.doc.units, isApproximate(editor.doc)) : []);
  const live = $derived(editor.readout !== null && editor.prefs.readoutTiming === 'live');
</script>

<div class="chip num" class:live data-testid="readout" aria-live="off">
  {#if fields.length}
    {#each fields as f, i (f.label)}
      {#if i > 0}<span class="sep" aria-hidden="true">·</span>{/if}
      <span class="f"><span class="k">{f.label}</span>&nbsp;{f.value}</span>
    {/each}
  {:else}
    <span class="hint">{editor.hint}</span>
  {/if}
</div>

<style>
  .chip {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 6px;
    max-width: 100%;
    padding: 6px 10px;
    background: var(--paper-raised);
    border: var(--hairline);
    border-radius: 8px;
    font-size: var(--text-sm);
    color: var(--ink);
    pointer-events: none;
  }
  .chip.live {
    border-color: var(--accent);
  }
  .k {
    color: var(--ink-3);
  }
  .sep {
    color: var(--rule-strong);
  }
  .hint {
    font-family: var(--font-ui);
    color: var(--ink-2);
  }
  .f {
    white-space: nowrap;
  }
</style>
