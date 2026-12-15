<script lang="ts">
  import { JOINT_MODES, MEASURE_MODES } from '@mechsketch/app-core';
  import type { Editor } from '../editor.svelte.ts';

  let { editor }: { editor: Editor } = $props();
</script>

{#if editor.toolName === 'measure'}
  <div class="opts" role="radiogroup" aria-label="Measurement kind">
    {#each MEASURE_MODES as m (m.mode)}
      <button
        role="radio"
        aria-checked={editor.measureMode === m.mode}
        class:on={editor.measureMode === m.mode}
        onclick={() => editor.setMeasureMode(m.mode)}
        data-measure-mode={m.mode}
      >
        {m.label}
      </button>
    {/each}
  </div>
{:else if editor.toolName === 'joint'}
  <div class="opts" role="radiogroup" aria-label="Kind of joint">
    {#each JOINT_MODES as m (m.mode)}
      <button
        role="radio"
        aria-checked={editor.jointMode === m.mode}
        class:on={editor.jointMode === m.mode}
        onclick={() => editor.setJointMode(m.mode)}
        data-joint-mode={m.mode}
      >
        {m.label}
      </button>
    {/each}
  </div>
{:else if editor.toolName === 'pick'}
  <div class="opts">
    <span class="prompt">{editor.hint}</span>
    <button onclick={() => editor.escape()}>Cancel</button>
  </div>
{/if}

<style>
  .opts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    pointer-events: auto;
  }
  button {
    min-height: 36px;
    min-width: 0;
    padding: 0 10px;
    font-size: var(--text-sm);
    background: var(--paper-raised);
  }
  button.on {
    background: var(--ink);
    color: var(--paper);
    border-color: var(--ink);
  }
  .prompt {
    padding: 6px 10px;
    background: var(--paper-raised);
    border: 1px solid var(--accent);
    border-radius: 8px;
    font-size: var(--text-sm);
  }
</style>
