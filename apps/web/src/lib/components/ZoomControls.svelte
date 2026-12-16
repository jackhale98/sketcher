<script lang="ts">
  import type { Editor } from '../editor.svelte.ts';
  import { viewport } from '../viewport.svelte.ts';
  import Icon from './Icon.svelte';

  let { editor, flat = false }: { editor: Editor; flat?: boolean } = $props();
</script>

<div class="zoom" class:flat role="group" aria-label="Zoom">
  <div class="box">
    {#if viewport.wide}
      <button onclick={() => editor.zoomBy(1 / 1.25)} aria-label="Zoom out">
        <Icon name="minus" size={16} />
      </button>
    {/if}
    <button class="pct num" onclick={() => editor.resetZoom()} title="Reset to 100%" data-testid="zoom">
      {editor.zoomPercent}%
    </button>
    {#if viewport.wide}
      <button onclick={() => editor.zoomBy(1.25)} aria-label="Zoom in"><Icon name="plus" size={16} /></button>
    {/if}
  </div>
  <button class="box fit" onclick={() => editor.fit()} aria-label="Fit drawing (F)" title="Fit drawing (F)">
    <Icon name="fit" size={18} />
  </button>
</div>

<style>
  .zoom {
    display: flex;
    gap: 6px;
    pointer-events: auto;
  }
  .box {
    display: flex;
    align-items: center;
    background: var(--sheet);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    box-shadow: var(--shadow-1);
  }
  .box button,
  button.box {
    min-width: 44px;
    min-height: 44px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 0;
    background: transparent;
    font-size: var(--text-sm);
  }
  button.box {
    background: var(--sheet);
  }
  .flat .box,
  .flat button.box {
    border-color: transparent;
    box-shadow: none;
    background: transparent;
  }
  .flat {
    gap: 0;
  }
  .pct {
    min-width: 56px;
  }
</style>
