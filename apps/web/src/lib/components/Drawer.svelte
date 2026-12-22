<script lang="ts">
  import { formatAngle, formatLength, isApproximate } from '@mechsketch/app-core';
  import type { Editor, PanelTab } from '../editor.svelte.ts';
  import Icon from './Icon.svelte';
  import LayersPanel from './LayersPanel.svelte';

  let { editor }: { editor: Editor } = $props();

  const d = $derived(editor.displayDoc);
  const approx = $derived(isApproximate(d));
  const L = (m: number) => formatLength(m, d.units, { approximate: approx });
  let file = $state<HTMLInputElement>();

  const tabs: { id: PanelTab; label: string }[] = [
    { id: 'layers', label: 'Layers' },
    { id: 'measurements', label: 'Measurements' },
    { id: 'studies', label: 'Studies' },
    { id: 'images', label: 'Images' },
  ];

  function valueText(id: string): string {
    const e = editor.evaluated.get(id);
    if (!e) return '—';
    if (e.broken) return 'broken';
    const v = e.value;
    if (!v) return e.reason ?? '—';
    switch (v.kind) {
      case 'distance':
        return L(v.value);
      case 'delta':
        return `${L(v.dx)}, ${L(v.dy)}`;
      case 'position':
        return `${L(v.x)}, ${L(v.y)}`;
      case 'angle':
        return formatAngle(v.value, d.units);
      case 'clearance':
        return v.result.overlap ? 'overlap' : L(v.value);
    }
  }

  async function onFile(e: Event) {
    const f = (e.currentTarget as HTMLInputElement).files?.[0];
    if (f) await editor.importImage(f);
    (e.currentTarget as HTMLInputElement).value = '';
  }
</script>

{#if editor.panel}
  <aside class="drawer" aria-label="Lists" data-testid="drawer">
    <header>
      <div class="tabs" role="tablist">
        {#each tabs as t (t.id)}
          <button role="tab" aria-selected={editor.panel === t.id} onclick={() => (editor.panel = t.id)}>
            {t.label}
          </button>
        {/each}
      </div>
      <button class="icon" onclick={() => (editor.panel = null)} aria-label="Close panel">
        <Icon name="close" size={18} />
      </button>
    </header>

    {#if editor.panel === 'layers'}
      <LayersPanel {editor} />
    {:else if editor.panel === 'measurements'}
      {#if d.measurements.length === 0}
        <p class="empty">No measurements yet. Use the Measure tool (M) to pin one.</p>
      {:else}
        <ul>
          {#each d.measurements as m (m.id)}
            {@const e = editor.evaluated.get(m.id)}
            <li>
              <button
                class="item"
                class:sel={editor.selection.has(m.id)}
                onclick={() => editor.select([m.id], 'replace')}
              >
                <span class="name">{m.name}{m.hidden ? ' (hidden)' : ''}</span>
                <span
                  class="val num"
                  class:fail={e?.status === 'fail' || e?.broken}
                  class:pass={e?.status === 'pass'}
                >
                  {valueText(m.id)}{e?.status === 'pass' ? ' ✓' : e?.status === 'fail' ? ' ✕' : ''}
                </span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    {:else if editor.panel === 'studies'}
      {#if d.studies.length === 0}
        <p class="empty">
          No sweeps or motions yet. Select a part and choose Make it move… to slide it, rotate it or move it
          along a drawn path; or Drive one of its joints to run the mechanism.
        </p>
      {:else}
        <ul>
          {#each d.studies as st (st.id)}
            <li class="row">
              <button
                class="item"
                class:sel={editor.activeStudyId === st.id}
                onclick={() => editor.openStudy(st.id)}
              >
                <span class="name">{st.name}</span>
                <span class="val num">
                  {st.kind === 'motion' ? 'Motion' : 'Sweep'} · {st.steps + 1} steps
                </span>
              </button>
              <button class="icon" onclick={() => editor.deleteStudy(st.id)} aria-label="Delete {st.name}">
                <Icon name="trash" size={16} />
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    {:else if editor.panel === 'images'}
      <p class="row">
        <button class="primary" onclick={() => file?.click()} data-testid="add-image">Add image…</button>
        <button onclick={() => editor.pasteImage()} data-testid="paste-image">Paste image</button>
        <input
          bind:this={file}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onchange={onFile}
          hidden
          data-testid="image-file"
        />
      </p>
      {#if d.underlays.length === 0}
        <p class="empty">
          Trace over a photo or drawing: add it (or paste it, or drop the file here), calibrate it from a
          known length, then lock it.
        </p>
      {:else}
        <ul>
          {#each d.underlays as u (u.id)}
            <li>
              <button
                class="item"
                class:sel={editor.selection.has(u.id)}
                onclick={() => editor.select([u.id], 'replace')}
              >
                <span class="name">{u.name ?? 'Image'}</span>
                <span class="val">
                  {u.hidden ? 'hidden' : u.locked ? 'locked' : ''}{u.calibrated ? ' · calibrated' : ''}
                </span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  </aside>
{/if}

<style>
  .drawer {
    width: 340px;
    max-width: calc(100vw - 16px);
    max-height: 100%;
    overflow: auto;
    background: var(--paper-raised);
    border: 1px solid var(--rule);
    border-radius: 20px;
    box-shadow: var(--shadow-2);
    font-size: var(--text-sm);
  }
  header {
    position: sticky;
    top: 0;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px;
    background: var(--paper-raised);
    border-bottom: var(--hairline);
  }
  .tabs {
    flex: 1;
    min-width: 0;
    display: flex;
    gap: 2px;
    /* The narrowest screens scroll the tabs; the close button always fits. */
    overflow-x: auto;
    scrollbar-width: none;
  }
  .tabs button {
    flex: 1 0 auto;
    min-height: 36px;
    min-width: 0;
    padding: 0 6px;
    border-color: transparent;
    background: transparent;
    font-size: var(--text-sm);
  }
  .tabs button[aria-selected='true'] {
    background: var(--ink);
    color: var(--paper);
  }
  .icon {
    flex: none;
    min-width: 36px;
    min-height: 36px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    border-color: transparent;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 4px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 4px;
    margin: 0;
    padding: 4px;
  }
  .item {
    flex: 1;
    width: 100%;
    display: flex;
    justify-content: space-between;
    gap: 8px;
    min-height: 40px;
    text-align: left;
    border-color: transparent;
    background: transparent;
  }
  .item.sel {
    border-color: var(--accent);
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .val {
    color: var(--ink-2);
    white-space: nowrap;
  }
  .val.pass {
    color: var(--ok);
  }
  .val.fail {
    color: var(--warn);
  }
  .empty {
    margin: 12px;
    color: var(--ink-3);
  }
</style>
