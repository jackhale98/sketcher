<script lang="ts">
  import type { ToolName } from '@mechsketch/app-core';
  import type { Editor } from '../editor.svelte.ts';
  import Icon from './Icon.svelte';

  let { editor }: { editor: Editor } = $props();

  const tools: { name: ToolName; label: string; key: string }[] = [
    { name: 'select', label: 'Select', key: 'V' },
    { name: 'pen', label: 'Pen', key: 'P' },
    { name: 'line', label: 'Line', key: 'L' },
    { name: 'circle', label: 'Circle', key: 'C' },
    { name: 'arc', label: 'Arc', key: 'A' },
    { name: 'erase', label: 'Erase', key: 'E' },
    { name: 'measure', label: 'Measure', key: 'M' },
    { name: 'joint', label: 'Joint', key: 'J' },
    { name: 'suggest', label: 'Suggest', key: 'G' },
    { name: 'calibrate', label: 'Set scale', key: 'K' },
  ];
</script>

<div class="rail" role="toolbar" aria-label="Tools">
  {#each tools as t (t.name)}
    <button
      class="tool"
      aria-pressed={editor.toolName === t.name}
      aria-label="{t.label} ({t.key})"
      title="{t.label} ({t.key})"
      onclick={() => editor.setTool(t.name)}
      data-tool={t.name}
    >
      <Icon name={t.name} />
      <span class="lbl">{t.label}</span>
    </button>
  {/each}
</div>

<style>
  .rail {
    display: flex;
    gap: 2px;
    padding: 4px;
    background: var(--paper-raised);
    border: var(--hairline);
    border-radius: 10px;
  }
  .tool {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1px;
    min-width: 44px;
    min-height: 44px;
    padding: 2px 4px;
    border: 0;
    border-radius: 7px;
    background: transparent;
    color: var(--ink-2);
  }
  .tool:hover {
    background: var(--paper-sunk);
  }
  .tool[aria-pressed='true'] {
    background: var(--ink);
    color: var(--paper);
  }
  .lbl {
    font-size: 10px;
    line-height: 1;
    white-space: nowrap;
  }
  /* Wide screens: vertical rail at the left. */
  @media (min-width: 720px) {
    .rail {
      flex-direction: column;
    }
    .tool {
      min-width: 56px;
      min-height: 50px;
    }
  }
  @media (max-width: 430px) {
    .tool {
      min-width: 40px;
      padding: 2px 2px;
    }
  }
  @media (max-width: 400px) {
    .lbl {
      display: none;
    }
  }
</style>
