<script lang="ts">
  import {
    DEFAULT_THICKNESS,
    LAYER_COLORS,
    bodyLayer,
    layerOf,
    metresToUnit,
    planeConflicts,
    planes,
    unitToMetres,
  } from '@mechsketch/app-core';
  import SideView from './SideView.svelte';
  import type { Editor } from '../editor.svelte.ts';
  import { applyTyped } from '../typed-number.ts';
  import Icon from './Icon.svelte';

  /**
   * Drawing layers (ADR-016): top layer first. Tap a row to draw on it; per layer: colour, name,
   * show/hide, lock, and more (in the mechanism, alternative, order, move the selection, delete).
   */
  let { editor }: { editor: Editor } = $props();

  const d = $derived(editor.doc);
  const layers = $derived([...(d.layers ?? [])].reverse());
  const active = $derived(editor.activeLayer?.id ?? null);
  let open = $state<string | null>(null);
  let colours = $state<string | null>(null);
  let confirmDelete = $state<string | null>(null);
  const u = $derived(d.units);
  const zs = $derived(planes(d));
  const conflicts = $derived(planeConflicts(d));
  const len = (m: number) => `${+metresToUnit(m, u.length).toFixed(u.lengthPrecision)}`;
  /** Drawing here · what is on it · where it sits in the stack. */
  function meta(id: string): string {
    const z = zs.get(id);
    return [active === id ? 'Drawing here' : '', count(id), z ? `${len(z.z0)}–${len(z.z1)} ${u.length}` : '']
      .filter(Boolean)
      .join(' · ');
  }
  function setThickness(id: string, input: HTMLInputElement, was: string) {
    applyTyped(
      (m) => (editor.notice = m),
      input,
      was,
      (v) => editor.updateLayer(id, { thickness: unitToMetres(v, u.length) }, 'Layer thickness'),
      (v) => (v > 0 ? null : 'A thickness must be more than 0.'),
    );
  }

  /** How much is on a layer, for the row's summary. */
  function count(id: string): string {
    const ink = d.sketch.strokes.filter((s) => layerOf(d, s)?.id === id && !s.ownerBodyId).length;
    const parts = d.model.bodies.filter(
      (b) => b.id !== d.model.groundBodyId && bodyLayer(d, b.id)?.id === id,
    ).length;
    const bits = [
      parts ? `${parts} part${parts > 1 ? 's' : ''}` : '',
      ink ? `${ink} loose stroke${ink > 1 ? 's' : ''}` : '',
    ];
    return bits.filter(Boolean).join(' · ') || 'Empty';
  }
</script>

<div class="layers" data-testid="layers-panel">
  {#if !layers.length}
    <p class="empty">
      One layer holds everything. Add layers to keep parts of an assembly apart, or to compare options.
    </p>
  {/if}
  <ul>
    {#each layers as l, i (l.id)}
      <li class:active={active === l.id} class:parked={!l.inMechanism} data-testid="layer-row">
        <div class="row">
          <button
            class="swatch"
            style:background={l.color ?? 'var(--ink)'}
            aria-label="Colour of {l.name}"
            aria-expanded={colours === l.id}
            onclick={() => (colours = colours === l.id ? null : l.id)}
            data-testid="layer-colour"
          ></button>
          <button
            class="name"
            onclick={() => editor.setActiveLayer(l.id)}
            aria-pressed={active === l.id}
            title="Draw on this layer"
            data-testid="layer-activate"
          >
            <span class="label">{l.name}</span>
            <span class="meta">{meta(l.id)}</span>
          </button>
          {#if l.alternative}
            <button
              class="use"
              class:on={l.inMechanism}
              aria-pressed={l.inMechanism}
              onclick={() => editor.useAlternative(l.id)}
              title="Use this option in the mechanism"
              data-testid="layer-use"
            >
              {l.inMechanism ? 'In use' : 'Use'}
            </button>
          {/if}
          {#if layers.length > 1}
            <span class="order">
              <button
                class="icon step"
                onclick={() => editor.moveLayer(l.id, 1)}
                disabled={i === 0}
                aria-label="Move {l.name} up"
                title="Move up the stack"
                data-testid="layer-up"
              >
                <Icon name="up" size={16} />
              </button>
              <button
                class="icon step"
                onclick={() => editor.moveLayer(l.id, -1)}
                disabled={i === layers.length - 1}
                aria-label="Move {l.name} down"
                title="Move down the stack"
                data-testid="layer-down"
              >
                <Icon name="down" size={16} />
              </button>
            </span>
          {/if}
          <button
            class="icon"
            aria-pressed={!l.visible}
            aria-label={l.visible ? `Hide ${l.name}` : `Show ${l.name}`}
            onclick={() =>
              editor.updateLayer(l.id, { visible: !l.visible }, l.visible ? 'Hide layer' : 'Show layer')}
            data-testid="layer-visible"
          >
            <Icon name={l.visible ? 'eye' : 'eyeOff'} size={18} />
          </button>
          <button
            class="icon"
            aria-pressed={l.locked}
            aria-label={l.locked ? `Unlock ${l.name}` : `Lock ${l.name}`}
            onclick={() =>
              editor.updateLayer(l.id, { locked: !l.locked }, l.locked ? 'Unlock layer' : 'Lock layer')}
            data-testid="layer-lock"
          >
            <Icon name={l.locked ? 'lock' : 'unlock'} size={18} />
          </button>
          <button
            class="icon"
            aria-expanded={open === l.id}
            aria-label="More for {l.name}"
            onclick={() => (open = open === l.id ? null : l.id)}
            data-testid="layer-more"
          >
            <Icon name="more" size={18} />
          </button>
        </div>
        {#if colours === l.id}
          <div class="colours" role="radiogroup" aria-label="Colour of {l.name}">
            {#each LAYER_COLORS as c (c.name)}
              <button
                role="radio"
                aria-checked={(l.color ?? null) === c.color}
                aria-label={c.name}
                title={c.name}
                class="swatch"
                style:background={c.color ?? 'var(--ink)'}
                onclick={() => {
                  editor.updateLayer(l.id, { color: c.color ?? undefined }, 'Layer colour');
                  colours = null;
                }}
              ></button>
            {/each}
          </div>
        {/if}
        {#if open === l.id}
          <div class="more">
            <label class="row">
              <span>Name</span>
              {#key l.name}<input
                  value={l.name}
                  maxlength="100"
                  onkeydown={(e) => e.stopPropagation()}
                  onchange={(e) =>
                    editor.updateLayer(
                      l.id,
                      { name: (e.currentTarget as HTMLInputElement).value },
                      'Rename layer',
                    )}
                  data-testid="layer-name"
                />{/key}
            </label>
            <label class="row">
              <span>Thickness</span>
              {#key l.thickness}<input
                  class="num"
                  inputmode="decimal"
                  value={len(l.thickness ?? DEFAULT_THICKNESS)}
                  onkeydown={(e) => e.stopPropagation()}
                  onchange={(e) => setThickness(l.id, e.currentTarget, len(l.thickness ?? DEFAULT_THICKNESS))}
                  data-testid="layer-thickness"
                />{/key}
              <span>{u.length}</span>
            </label>
            <label class="check">
              <input
                type="checkbox"
                checked={l.inMechanism}
                onchange={(e) =>
                  editor.updateLayer(
                    l.id,
                    { inMechanism: (e.currentTarget as HTMLInputElement).checked },
                    'Layer in mechanism',
                  )}
                data-testid="layer-mechanism"
              />
              In the mechanism <span class="hint">(off: its parts don't move, solve or get suggestions)</span>
            </label>
            <label class="check">
              <input
                type="checkbox"
                checked={!!l.alternative}
                onchange={(e) =>
                  editor.updateLayer(
                    l.id,
                    { alternative: (e.currentTarget as HTMLInputElement).checked },
                    'Layer as option',
                  )}
                data-testid="layer-alternative"
              />
              An option to compare <span class="hint">(one option is in use at a time)</span>
            </label>
            <div class="actions">
              {#if editor.selection.size}
                <button onclick={() => editor.moveSelectionToLayer(l.id)} data-testid="layer-move-here">
                  Move selection here
                </button>
              {/if}
              {#if layers.length > 1}
                {#if confirmDelete === l.id}
                  <button
                    class="danger"
                    onclick={() => {
                      editor.deleteLayer(l.id);
                      confirmDelete = null;
                    }}
                    data-testid="layer-delete-confirm"
                  >
                    Delete it and its contents
                  </button>
                {:else}
                  <button onclick={() => (confirmDelete = l.id)} data-testid="layer-delete">Delete…</button>
                {/if}
              {/if}
            </div>
          </div>
        {/if}
      </li>
    {/each}
  </ul>
  <button class="add" onclick={() => editor.addLayer()} data-testid="layer-add">
    <Icon name="plus" size={16} /> Add layer
  </button>
  {#if conflicts.length}
    <ul class="conflicts" role="alert" data-testid="plane-conflicts">
      {#each conflicts as c (c.jointId)}<li>{c.text}</li>{/each}
    </ul>
  {/if}
  {#if layers.length}
    <details class="side" open>
      <summary>Side view</summary>
      <p class="hint">
        The stack from the front: each layer is a slab as thick as set, bottom-up in this list (options share
        one slot). Lines are axles and pins through the stack.
      </p>
      <SideView {editor} />
    </details>
  {/if}
</div>

<style>
  .layers {
    padding: 4px 8px 8px;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  li {
    border-bottom: var(--hairline);
    padding: 4px 0;
  }
  li.active .label {
    font-weight: 600;
  }
  li.parked .name {
    opacity: 0.55;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .swatch {
    flex: none;
    width: 22px;
    height: 22px;
    min-width: 22px;
    min-height: 22px;
    padding: 0;
    border-radius: 50%;
    border: 2px solid var(--paper-raised);
    outline: 1px solid var(--rule-strong);
  }
  .swatch[aria-checked='true'] {
    outline: 2px solid var(--ink);
  }
  .name {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 1px;
    min-height: 40px;
    padding: 2px 6px;
    background: transparent;
    border-color: transparent;
    text-align: left;
  }
  .name[aria-pressed='true'] {
    background: var(--paper-sunk);
    color: var(--ink);
    border-color: transparent;
  }
  .label {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta,
  .hint {
    font-size: var(--text-xs);
    color: var(--ink-3);
  }
  .icon {
    min-width: 36px;
    min-height: 36px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    border-color: transparent;
  }
  .order {
    display: inline-flex;
    flex: none;
  }
  .step {
    min-width: 30px;
  }
  .step:disabled {
    opacity: 0.3;
  }
  .icon[aria-pressed='true'] {
    color: var(--accent);
  }
  .use {
    min-height: 32px;
    padding: 0 8px;
    font-size: var(--text-xs);
  }
  .use.on {
    background: var(--ink);
    color: var(--paper);
  }
  .colours {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    padding: 6px 4px 6px 30px;
  }
  .more {
    padding: 4px 4px 4px 30px;
    display: grid;
    gap: 4px;
  }
  .more .row input {
    flex: 1;
    min-height: 32px;
    font-size: 16px;
  }
  .check {
    display: flex;
    flex-wrap: wrap;
    gap: 0 6px;
    align-items: baseline;
  }
  .check .hint {
    flex-basis: 100%;
    padding-left: 22px;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .actions button {
    min-height: 32px;
    font-size: var(--text-xs);
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }
  .danger {
    color: var(--warn);
    border-color: var(--warn);
  }
  .add {
    margin-top: 6px;
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .empty {
    color: var(--ink-2);
  }
  .more .row input.num {
    flex: 0 0 72px;
  }
  .conflicts {
    margin: 8px 0 0;
    padding: 6px 8px;
    color: var(--warn);
    border: 1px solid var(--warn);
    border-radius: 6px;
    font-size: var(--text-xs);
  }
  .side {
    margin-top: 10px;
  }
  .side summary {
    cursor: pointer;
    font-weight: 600;
  }
</style>
