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
  let menu = $state<'shapes' | 'more' | 'select' | null>(null);

  /**
   * Select: a tap picks it with the last way of dragging (box or lasso); holding the button, or a
   * right-click, offers the choice.
   */
  const AREAS = [
    { a: 'box', label: 'Box select', icon: 'select' },
    { a: 'lasso', label: 'Lasso select', icon: 'lasso' },
  ] as const;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let held = false;
  function holdStart(e: PointerEvent) {
    if (e.button !== 0) return;
    held = false;
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => {
      held = true;
      menu = 'select';
    }, 450);
  }
  function holdEnd() {
    clearTimeout(holdTimer);
  }
  function selectClick() {
    if (held) {
      held = false;
      return;
    }
    pick(select);
  }
  function chooseArea(a: 'box' | 'lasso') {
    menu = null;
    editor.setSelectArea(a);
    editor.setTool('select');
  }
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
  // Keyboard (menu button pattern): the arrow keys, Enter or Space open a menu and move into it;
  // in it the arrows move, Home and End jump, Escape closes it back to its button, Tab leaves.
  let opener: HTMLElement | null = null;
  let focusFirst = false;
  function openByKeys(which: NonNullable<typeof menu>, e: KeyboardEvent) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    opener = e.currentTarget as HTMLElement;
    focusFirst = true;
    menu = which;
  }
  /** A click from the keyboard (Enter or Space) that opens a menu moves into it too. */
  function keyClickOpens(e: MouseEvent) {
    if (e.detail === 0) {
      opener = e.currentTarget as HTMLElement;
      focusFirst = true;
    }
  }
  $effect(() => {
    if (!menu || !focusFirst) return;
    focusFirst = false;
    queueMicrotask(() => {
      const items = [...document.querySelectorAll<HTMLElement>('.slot-menu [role^="menuitem"]')];
      (items.find((i) => i.getAttribute('aria-checked') === 'true') ?? items[0])?.focus();
    });
  });
  function menuKeys(e: KeyboardEvent) {
    const items = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role^="menuitem"]')];
    const i = items.indexOf(document.activeElement as HTMLElement);
    const go = (j: number) => {
      e.preventDefault();
      items[(j + items.length) % items.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(items.length - 1);
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      menu = null;
      opener?.focus();
    } else if (e.key === 'Tab') menu = null;
  }

  /** Escape with a menu open and the focus elsewhere closes the menu, and only that. */
  function escapeMenu(e: KeyboardEvent) {
    if (e.key !== 'Escape' || !menu || (e.target as Element).closest?.('.slot-menu')) return;
    e.stopPropagation();
    menu = null;
  }

  function outside(e: PointerEvent) {
    if (menu && !(e.target as Element).closest('.slot-menu, [data-group], [data-tool="select"]')) menu = null;
  }
</script>

<svelte:window onpointerdown={outside} onkeydowncapture={escapeMenu} />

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

{#snippet selectButton()}
  <button
    class="tool"
    aria-pressed={editor.toolName === 'select'}
    aria-label="Select (V): {editor.selectArea === 'lasso' ? 'lasso' : 'box'}. Hold for box or lasso"
    title="Select (V) · hold or right-click for box or lasso"
    aria-haspopup="menu"
    aria-expanded={menu === 'select'}
    onclick={selectClick}
    onkeydown={(e) => openByKeys('select', e)}
    onpointerdown={holdStart}
    onpointerup={holdEnd}
    onpointerleave={holdEnd}
    onpointercancel={holdEnd}
    oncontextmenu={(e) => {
      e.preventDefault();
      clearTimeout(holdTimer);
      // From the keyboard (Shift+F10, the Menu key) the menu takes focus.
      if (e.button !== 2) {
        opener = e.currentTarget as HTMLElement;
        focusFirst = true;
      }
      menu = 'select';
    }}
    data-tool="select"
  >
    <Icon name={editor.selectArea === 'lasso' ? 'lasso' : 'select'} />
    <span class="lbl">{editor.selectArea === 'lasso' ? 'Lasso' : 'Select'}</span>
    <span class="more-mark" aria-hidden="true"></span>
  </button>
  {#if menu === 'select'}
    <div
      class="slot-menu sel"
      role="menu"
      aria-label="Drag to select with"
      tabindex="-1"
      onkeydown={menuKeys}
    >
      {#each AREAS as o (o.a)}
        <button
          role="menuitemradio"
          aria-checked={editor.selectArea === o.a}
          class="row"
          onclick={() => chooseArea(o.a)}
          data-select-area={o.a}
        >
          <Icon name={o.icon} size={20} />
          <span class="grow">{o.label}</span>
        </button>
      {/each}
    </div>
  {/if}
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
      {#each g as t (t.name)}
        {#if t.name === 'select'}{@render selectButton()}{:else}{@render toolButton(t)}{/if}
      {/each}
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
    {@render selectButton()}
    {@render toolButton(pen)}
    <button
      class="tool"
      aria-pressed={inShapes}
      aria-haspopup="menu"
      aria-expanded={menu === 'shapes'}
      aria-label="Shapes: line, circle, arc"
      onclick={(e) => {
        keyClickOpens(e);
        menu = menu === 'shapes' ? null : 'shapes';
      }}
      onkeydown={(e) => openByKeys('shapes', e)}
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
      onclick={(e) => {
        keyClickOpens(e);
        menu = menu === 'more' ? null : 'more';
      }}
      onkeydown={(e) => openByKeys('more', e)}
      data-group="more"
    >
      <Icon name={inMore ? moreTools.find((t) => t.name === editor.toolName)!.icon : 'grid'} />
      <span class="lbl">{inMore ? moreTools.find((t) => t.name === editor.toolName)!.label : 'More'}</span>
    </button>
    {#if menu === 'shapes'}
      <div class="slot-menu left" role="menu" aria-label="Shapes" tabindex="-1" onkeydown={menuKeys}>
        {#each shapes as t (t.name)}{@render menuRow(t)}{/each}
      </div>
    {:else if menu === 'more'}
      <div class="slot-menu right" role="menu" aria-label="More tools" tabindex="-1" onkeydown={menuKeys}>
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
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 6px;
    background: var(--sheet);
    border: 1px solid var(--rule);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-1);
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

  /* Short wide screens (a phone on its side): two columns, so every tool fits the height without
     a slot going below 44 px. */
  @media (max-height: 600px) {
    .rail {
      display: grid;
      grid-template-columns: repeat(2, 52px);
      gap: 2px;
      padding: 4px;
    }
    .rail .sep {
      grid-column: 1 / -1;
      width: auto;
      margin: 2px 6px;
    }
    .rail .tool {
      min-height: 44px;
    }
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
  .slot-menu.sel {
    left: 4px;
  }
  .rail .slot-menu.sel {
    bottom: auto;
    top: 6px;
    left: calc(100% + 8px);
  }
  .tool {
    position: relative;
    touch-action: manipulation;
  }
  /* A small corner mark: the Select button has more behind a hold. */
  .more-mark {
    position: absolute;
    right: 6px;
    bottom: 6px;
    width: 0;
    height: 0;
    border-left: 5px solid transparent;
    border-bottom: 5px solid currentColor;
    opacity: 0.6;
  }
  :global(:root[data-eink]) .more-mark {
    opacity: 1;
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
