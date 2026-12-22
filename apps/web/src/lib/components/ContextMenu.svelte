<script lang="ts">
  /**
   * Desktop right-click menu. On empty canvas: tools and measure modes, plus sheet actions. On
   * a line or part: what applies to it. Keyboard: arrows move, Enter activates, Escape closes.
   */
  import {
    isDrivable,
    jointLabels,
    MEASURE_MODES,
    mechanismJointsOf,
    pathRefFor,
    type MeasureMode,
    type ToolName,
  } from '@mechsketch/app-core';
  import type { PathRef } from '@mechsketch/schema';
  import { tick } from 'svelte';
  import type { Editor } from '../editor.svelte.ts';

  let { editor, onsweep }: { editor: Editor; onsweep: (bodyId: string, preset?: { path: PathRef }) => void } =
    $props();

  interface Item {
    label: string;
    hint?: string;
    run: () => void;
    danger?: boolean;
    on?: boolean;
  }
  interface Group {
    title?: string;
    items: Item[];
  }

  const TOOLS: { name: ToolName; label: string; key: string }[] = [
    { name: 'select', label: 'Select', key: 'V' },
    { name: 'pen', label: 'Pen', key: 'P' },
    { name: 'line', label: 'Line', key: 'L' },
    { name: 'circle', label: 'Circle', key: 'C' },
    { name: 'arc', label: 'Arc', key: 'A' },
    { name: 'erase', label: 'Erase', key: 'E' },
    { name: 'joint', label: 'Joint', key: 'J' },
  ];

  const m = $derived(editor.menu);
  const groups = $derived.by((): Group[] => {
    if (!m) return [];
    const t = m.target;
    // Items run after the menu closes: keep what they need from it now.
    const at = m.at;
    const sheet: Group = {
      items: [
        {
          label: 'Set origin here',
          hint: 'positions read from this point',
          run: () => editor.setOriginAt(at),
        },
        { label: 'Fit drawing', hint: 'F', run: () => editor.fit() },
      ],
    };
    if (t.kind === 'part') {
      const b = editor.doc.model.bodies.find((x) => x.id === t.id);
      // The menu closes before an item runs: keep where it was opened.
      const { x, y } = m;
      const joints = mechanismJointsOf(editor.doc, t.id);
      const labels = jointLabels(editor.doc, joints, t.id);
      return [
        {
          title: b?.name ?? 'Part',
          items: [
            { label: 'Pin here', hint: 'to what meets it', run: () => editor.jointHere('pin', x, y) },
            { label: 'Weld here', run: () => editor.jointHere('weld', x, y) },
            { label: 'Fix to the ground', run: () => editor.groundPart(t.id) },
            { label: 'Make it move…', run: () => onsweep(t.id) },
            ...joints
              .filter((j) => isDrivable(j) && !editor.doc.model.drivers.some((d) => d.jointId === j.id))
              .map((j) => ({
                label: `Drive: ${labels.get(j.id)}`,
                run: () => editor.driveJoint(j.id),
              })),
          ],
        },
        {
          items: [
            { label: 'Duplicate', hint: 'Ctrl D', run: () => editor.duplicatePart(t.id) },
            { label: 'Set pivot', run: () => editor.pickPivot(t.id) },
            { label: 'Ungroup', run: () => editor.dissolvePart(t.id) },
            { label: 'Delete part', hint: 'Del', danger: true, run: () => editor.deleteSelection() },
          ],
        },
        sheet,
      ];
    }
    if (t.kind === 'entity') {
      const items: Item[] = [{ label: 'Make part', run: () => editor.makePart() }];
      if (t.line) items.push({ label: 'Set scale from this…', run: () => editor.calibrateFrom(t.id) });
      if (typeof pathRefFor(editor.doc, t.id) !== 'string')
        items.push({
          label: 'Sweep a part along this…',
          run: () => editor.sweepAlong(t.id, (bodyId, path) => onsweep(bodyId, { path })),
        });
      items.push({ label: 'Delete', hint: 'Del', danger: true, run: () => editor.deleteSelection() });
      return [{ title: 'Selection', items }, sheet];
    }
    return [
      {
        title: 'Tools',
        items: TOOLS.map((x) => ({
          label: x.label,
          hint: x.key,
          on: editor.toolName === x.name,
          run: () => editor.setTool(x.name),
        })),
      },
      {
        title: 'Measure',
        items: MEASURE_MODES.map((x) => ({
          label: x.label,
          on: editor.toolName === 'measure' && editor.measureMode === x.mode,
          run: () => {
            editor.setTool('measure');
            editor.setMeasureMode(x.mode as MeasureMode);
          },
        })),
      },
      {
        items: [
          { label: 'Set scale…', hint: 'K', run: () => editor.setTool('calibrate') },
          { label: 'Set origin…', hint: 'O', run: () => editor.pickOrigin() },
        ],
      },
      sheet,
    ];
  });

  let el = $state<HTMLDivElement>();
  let width = $state(0);
  let height = $state(0);
  let hostW = $state(0);
  let hostH = $state(0);
  // Keep the menu inside the canvas.
  const left = $derived(m ? Math.max(4, Math.min(m.x, hostW - width - 4)) : 0);
  const top = $derived(m ? Math.max(4, Math.min(m.y, hostH - height - 4)) : 0);

  const close = () => (editor.menu = null);
  function choose(it: Item) {
    close();
    it.run();
  }

  $effect(() => {
    if (!m || !el) return;
    void tick().then(() => el?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus());
    const outside = (e: PointerEvent) => {
      if (!el?.contains(e.target as Node)) close();
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  });

  function onKey(e: KeyboardEvent) {
    const items = [...(el?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowDown') items[(i + 1) % items.length]?.focus();
    else if (e.key === 'ArrowUp') items[(i - 1 + items.length) % items.length]?.focus();
    else if (e.key === 'Home') items[0]?.focus();
    else if (e.key === 'End') items[items.length - 1]?.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
</script>

<div class="layer" bind:clientWidth={hostW} bind:clientHeight={hostH}>
  {#if m}
    <div
      class="menu"
      role="menu"
      tabindex="-1"
      aria-label="Context menu"
      bind:this={el}
      bind:offsetWidth={width}
      bind:offsetHeight={height}
      style:left="{left}px"
      style:top="{top}px"
      onkeydown={onKey}
      oncontextmenu={(e) => e.preventDefault()}
      data-testid="context-menu"
    >
      {#each groups as g, gi (gi)}
        {#if gi > 0}<hr />{/if}
        {#if g.title}<div class="title">{g.title}</div>{/if}
        {#each g.items as it, i (i)}
          <button role="menuitem" class:danger={it.danger} class:on={it.on} onclick={() => choose(it)}>
            <span>{it.label}</span>
            {#if it.hint}<span class="hint">{it.hint}</span>{/if}
          </button>
        {/each}
      {/each}
    </div>
  {/if}
</div>

<style>
  .layer {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .menu {
    position: absolute;
    min-width: 240px;
    max-height: calc(100% - 8px);
    overflow: auto;
    padding: 6px;
    background: var(--sheet);
    border: 1px solid var(--rule);
    border-radius: 12px;
    box-shadow: var(--shadow-2);
    pointer-events: auto;
    font-size: var(--text-sm);
  }
  .title {
    padding: 6px 10px 4px;
    font-size: 12px;
    font-weight: 600;
    color: var(--ink-3);
  }
  hr {
    border: none;
    border-top: var(--hairline);
    margin: 4px 0;
  }
  button {
    display: flex;
    width: 100%;
    justify-content: space-between;
    gap: 16px;
    min-height: 36px;
    align-items: center;
    padding: 4px 10px;
    border: none;
    border-radius: 8px;
    background: transparent;
    text-align: left;
    font: inherit;
    color: var(--ink);
  }
  button:hover,
  button:focus-visible {
    background: var(--paper-sunk);
    outline: none;
  }
  button.on {
    font-weight: 600;
  }
  .danger {
    color: var(--warn);
  }
  .hint {
    color: var(--ink-3);
    font-size: 12px;
  }
</style>
