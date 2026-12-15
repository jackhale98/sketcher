<script lang="ts">
  import { LAYER_COLORS, bodyLayer, layerOf } from '@mechsketch/app-core';
  import type { Editor } from '../editor.svelte.ts';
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
            <span class="meta">{active === l.id ? 'Drawing here · ' : ''}{count(l.id)}</span>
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
              <button
                onclick={() => editor.moveLayer(l.id, 1)}
                disabled={i === 0}
                aria-label="Move {l.name} up"
              >
                <Icon name="up" size={16} /> Up
              </button>
              <button
                onclick={() => editor.moveLayer(l.id, -1)}
                disabled={i === layers.length - 1}
                aria-label="Move {l.name} down"
              >
                <Icon name="down" size={16} /> Down
              </button>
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
    color: var(--accent);
    border-color: var(--accent);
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
</style>
