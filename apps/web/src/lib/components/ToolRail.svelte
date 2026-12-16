<script lang="ts">
  import type { ToolName } from '@mechsketch/app-core';
  import type { Editor } from '../editor.svelte.ts';
  import { viewport } from '../viewport.svelte.ts';
  import Icon, { type IconName } from './Icon.svelte';

  let { editor, onsketches }: { editor: Editor; onsketches: () => void } = $props();

  type Tool = { name: ToolName; label: string; key: string; icon: IconName };
  const T = (name: ToolName, label: string, key: string, icon: IconName = name as IconName): Tool => ({
    name,
    label,
    key,
    icon,
  });
  const select = T('select', 'Select', 'V');
  const pen = T('pen', 'Pen', 'P');
  const shapes = [T('line', 'Line', 'L'), T('circle', 'Circle', 'C'), T('arc', 'Arc', 'A')];
  const erase = T('erase', 'Erase', 'E');
  const joint = T('joint', 'Joint', 'J');
  const suggest = T('suggest', 'Suggest', 'G');
  const measure = T('measure', 'Measure', 'M');
  const scale = T('calibrate', 'Set scale', 'K');

  /** Wide screens: every tool, in three groups. */
  const groups: Tool[][] = [
    [select, pen, ...shapes, erase],
    [joint, suggest],
    [measure, scale],
  ];

  /** Phones: six fixed slots; shapes and the rarer tools open a small menu. */
  let menu = $state<'shapes' | 'more' | null>(null);
  const moreTools = [erase, suggest, scale];
  let lastShape = $state<Tool>(shapes[0]!);
  $effect(() => {
    const s = shapes.find((t) => t.name === editor.toolName);
    if (s) lastShape = s;
  });
  const inShapes = $derived(shapes.some((t) => t.name === editor.toolName));
  const inMore = $derived(moreTools.some((t) => t.name === editor.toolName));

  function pick(t: Tool) {
    menu = null;
    editor.setTool(t.name);
  }
  function outside(e: PointerEvent) {
    if (menu && !(e.target as Element).closest('.slot-menu, [data-group]')) menu = null;
  }
</script>

<svelte:window onpointerdown={outside} onkeydown={(e) => e.key === 'Escape' && (menu = null)} />

{#snippet toolButton(t: Tool)}
  <button
    class="tool"
    aria-pressed={editor.toolName === t.name}
    aria-label="{t.label} ({t.key})"
    title="{t.label} ({t.key})"
    onclick={() => pick(t)}
    data-tool={t.name}
  >
    <Icon name={t.icon} />
    <span class="lbl">{t.label}</span>
  </button>
{/snippet}

{#snippet menuRow(t: Tool)}
  <button
    role="menuitemradio"
    aria-checked={editor.toolName === t.name}
    class="row"
    onclick={() => pick(t)}
    data-tool={t.name}
  >
    <Icon name={t.icon} size={20} />
    <span class="grow">{t.label}</span>
    <kbd>{t.key}</kbd>
  </button>
{/snippet}

{#if viewport.wide}
  <div class="rail" role="toolbar" aria-label="Tools" aria-orientation="vertical">
    {#each groups as g, i (i)}
      {#if i > 0}<span class="sep" aria-hidden="true"></span>{/if}
      {#each g as t (t.name)}{@render toolButton(t)}{/each}
    {/each}
    <span class="sep" aria-hidden="true"></span>
    <button
      class="tool"
      onclick={() => editor.pickOrigin()}
      aria-label="Set origin (O)"
      title="Set origin (O): positions read from the point you tap"
      data-testid="set-origin"
    >
      <Icon name="origin" />
      <span class="lbl">Origin</span>
    </button>
  </div>
{:else}
  <nav class="bar" aria-label="Tools">
    {@render toolButton(select)}
    {@render toolButton(pen)}
    <button
      class="tool"
      aria-pressed={inShapes}
      aria-haspopup="menu"
      aria-expanded={menu === 'shapes'}
      aria-label="Shapes: line, circle, arc"
      onclick={() => (menu = menu === 'shapes' ? null : 'shapes')}
      data-group="shapes"
    >
      <Icon name={inShapes ? lastShape.icon : 'shapes'} />
      <span class="lbl">{inShapes ? lastShape.label : 'Shapes'}</span>
    </button>
    {@render toolButton(joint)}
    {@render toolButton(measure)}
    <button
      class="tool"
      aria-pressed={inMore}
      aria-haspopup="menu"
      aria-expanded={menu === 'more'}
      aria-label="More tools"
      onclick={() => (menu = menu === 'more' ? null : 'more')}
      data-group="more"
    >
      <Icon name={inMore ? moreTools.find((t) => t.name === editor.toolName)!.icon : 'grid'} />
      <span class="lbl">{inMore ? moreTools.find((t) => t.name === editor.toolName)!.label : 'More'}</span>
    </button>
    {#if menu === 'shapes'}
      <div class="slot-menu left" role="menu" aria-label="Shapes">
        {#each shapes as t (t.name)}{@render menuRow(t)}{/each}
      </div>
    {:else if menu === 'more'}
      <div class="slot-menu right" role="menu" aria-label="More tools">
        {#each moreTools as t (t.name)}{@render menuRow(t)}{/each}
        <span class="msep" aria-hidden="true"></span>
        <button
          role="menuitem"
          class="row"
          onclick={() => {
            menu = null;
            editor.pickOrigin();
          }}
          data-testid="set-origin"
        >
          <Icon name="origin" size={20} />
          <span class="grow">Set origin</span>
          <kbd>O</kbd>
        </button>
        <button
          role="menuitem"
          class="row"
          onclick={() => {
            menu = null;
            onsketches();
          }}
          data-testid="open-sketches-more"
        >
          <Icon name="folder" size={20} />
          <span class="grow">All sketches</span>
        </button>
      </div>
    {/if}
  </nav>
{/if}

<style>
  .rail {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 6px;
    background: var(--sheet);
    border: 1px solid var(--rule);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-1);
    max-height: 100%;
    overflow-y: auto;
  }
  .sep {
    flex: none;
    width: 28px;
    height: 1px;
    margin: 4px 0;
    background: var(--rule);
  }
  .tool {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    min-width: 52px;
    min-height: 48px;
    padding: 2px 4px;
    border: 0;
    border-radius: var(--radius);
    background: transparent;
    color: var(--ink-2);
  }
  .tool:hover {
    background: var(--paper-sunk);
  }
  .tool[aria-pressed='true'] {
    background: var(--ink);
    color: var(--sheet);
  }
  .lbl {
    font-size: 11px;
    font-weight: 500;
    line-height: 1.1;
    white-space: nowrap;
  }

  /* Phones: six equal slots that never shrink below a touch target. */
  .bar {
    position: relative;
    display: grid;
    grid-template-columns: repeat(6, minmax(44px, 1fr));
    gap: 2px;
    padding: 6px;
    background: var(--sheet);
    border: 1px solid var(--rule);
    border-radius: 20px;
    box-shadow: var(--shadow-1);
  }
  .bar .tool {
    min-width: 0;
    min-height: 52px;
    border-radius: 14px;
  }
  .slot-menu {
    position: absolute;
    bottom: calc(100% + 8px);
    min-width: 220px;
    padding: 6px;
    background: var(--sheet);
    border: 1px solid var(--rule);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-2);
    z-index: 5;
  }
  .slot-menu.left {
    left: 22%;
  }
  .slot-menu.right {
    right: 4px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 48px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--radius);
    background: transparent;
    text-align: left;
    font-size: var(--text-md);
  }
  .row:hover,
  .row[aria-checked='true'] {
    background: var(--paper-sunk);
  }
  .grow {
    flex: 1;
  }
  kbd {
    font: 12px var(--font-ui);
    color: var(--ink-3);
  }
  .msep {
    display: block;
    height: 1px;
    margin: 4px 8px;
    background: var(--rule);
  }
</style>
