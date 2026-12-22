<script lang="ts">
  import { DECLARED_SCALES, sketchThumbnail, type Thumbnail } from '@mechsketch/app-core';
  import type { ProjectDocument } from '@mechsketch/schema';
  import { SAMPLES, sampleUrl, type Sample } from '../samples.ts';
  import type { Editor } from '../editor.svelte.ts';
  import { TRASH_DAYS, type DocSummary, type TrashSummary } from '../persist/db.ts';
  import Icon from './Icon.svelte';
  import Notice from './Notice.svelte';
  import { listNative, nativeFiles, readNative, type NativeFile } from '../native-files.ts';
  import type { KeptCopy } from '../editor.svelte.ts';

  let {
    editor,
    open,
    onclose,
    toSamples = false,
  }: { editor: Editor; open: boolean; onclose: () => void; toSamples?: boolean } = $props();

  let dialog: HTMLDialogElement;
  let docs = $state<DocSummary[]>([]);
  let trash = $state<TrashSummary[]>([]);
  /** Sketches that could not be opened, kept as stored (plan §12). */
  let kept = $state<KeptCopy[]>([]);
  let confirmDiscard = $state<number | null>(null);
  let thumbs = $state<Record<string, Thumbnail | null>>({});
  let query = $state('');
  let newScale = $state('later');
  /** "Delete forever" asks for a second tap on the same row. */
  let confirmPurge = $state<string | null>(null);
  /** The card whose ⋯ menu is open. */
  let menuFor = $state<string | null>(null);
  /** The card whose title is being edited. */
  let renaming = $state<string | null>(null);

  // Supernote app (ADR-010): no file picker there, so project files are listed from the
  // device's folders (native-files.ts).
  const files = nativeFiles();
  let deviceFiles = $state<NativeFile[] | null>(null);
  let filesError = $state<string | null>(null);
  function showDeviceFiles() {
    if (!files) return;
    if (deviceFiles) {
      deviceFiles = null;
      return;
    }
    const r = listNative(files);
    filesError = r.ok ? null : r.message;
    deviceFiles = r.ok ? r.files : null;
  }
  async function openDeviceFile(f: NativeFile) {
    if (!files) return;
    const r = readNative(files, f.path);
    if (!r.ok) {
      filesError = r.message;
      return;
    }
    if (await editor.importProjectText(r.text)) {
      deviceFiles = null;
      filesError = null;
      onclose();
    } else {
      // Not a project file, or a broken one: say so here (the notice is behind this sheet).
      filesError = editor.notice;
      editor.notice = null;
    }
  }
  const fileTime = (ms: number) =>
    new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

  async function commitRename(id: string, value: string) {
    if (renaming !== id) return;
    renaming = null;
    await editor.renameDocument(id, value);
    await refresh();
  }
  function focusSelect(el: HTMLInputElement) {
    el.focus();
    el.select();
  }

  // Samples (M8): their drawings as thumbnails, read once (they are precached).
  let sampleThumbs = $state<Record<string, Thumbnail | null>>({});
  let samplesRead = false;
  async function readSamples() {
    if (samplesRead) return;
    samplesRead = true;
    const t: Record<string, Thumbnail | null> = {};
    for (const x of SAMPLES) {
      try {
        const doc = (await (await fetch(sampleUrl(x))).json()) as ProjectDocument;
        t[x.file] = sketchThumbnail(doc);
      } catch {
        t[x.file] = null;
      }
      sampleThumbs = { ...t };
    }
  }
  async function openSample(x: Sample) {
    if (await editor.openSample(x)) onclose();
  }

  async function refresh() {
    docs = await editor.listDocuments();
    trash = await editor.listTrash();
    kept = await editor.keptCopies();
    const t: Record<string, Thumbnail | null> = {};
    for (const d of docs) t[d.id] = await editor.thumbnail(d.id);
    thumbs = t;
  }

  $effect(() => {
    if (open && !dialog.open) {
      dialog.showModal();
      query = '';
      menuFor = null;
      renaming = null;
      void refresh();
      void readSamples();
      if (toSamples)
        queueMicrotask(() =>
          dialog.querySelector('[data-testid="sample-list"]')?.scrollIntoView({ block: 'start' }),
        );
    }
    if (!open && dialog.open) dialog.close();
  });

  const shown = $derived(
    query.trim() ? docs.filter((d) => d.title.toLowerCase().includes(query.trim().toLowerCase())) : docs,
  );

  function when(iso: string): string {
    const t = new Date(iso);
    const today = new Date();
    const days = Math.floor((today.setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 864e5);
    const time = t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (days <= 0) return `Today, ${time}`;
    if (days === 1) return 'Yesterday';
    return t.toLocaleDateString();
  }

  async function startNew() {
    const ratio = newScale === 'later' ? undefined : Number(newScale);
    const u = editor.doc.units;
    if (await editor.newDocument(ratio === undefined ? { units: u } : { units: u, declaredRatio: ratio }))
      onclose();
  }

  async function openDoc(id: string) {
    if (id === editor.doc.id || (await editor.openDocument(id))) onclose();
    else await refresh();
  }
</script>

{#snippet thumbOf(t: Thumbnail | null | undefined)}
  <span class="thumb" aria-hidden="true">
    {#if t}
      <svg viewBox="0 0 160 104" width="100%" height="100%">
        {#if t.ink}<path d={t.ink} fill="var(--ink)" />{/if}
        <path d={t.lines} fill="none" stroke="var(--ink)" stroke-width="1.6" stroke-linecap="round" />
      </svg>
    {/if}
  </span>
{/snippet}

<svelte:window
  onpointerdown={(e) => menuFor && !(e.target as Element).closest('.card-menu, .more') && (menuFor = null)}
/>

<dialog
  bind:this={dialog}
  class="ui-dialog library"
  onclose={() => !dialog.open && onclose()}
  aria-labelledby="sketches-title"
  data-testid="sketches"
>
  <div class="ui-dialog-head">
    <h2 id="sketches-title">Sketches</h2>
    <button class="new primary" onclick={startNew} data-testid="new-sketch">
      <Icon name="plus" size={18} />New
    </button>
    <button class="ui-round" onclick={onclose} aria-label="Close"><Icon name="close" size={18} /></button>
  </div>

  <div class="pad">
    {#if open && editor.notice}
      <div class="said"><Notice {editor} testid="sketches-notice" /></div>
    {/if}
    <div class="tools">
      <label class="search">
        <Icon name="search" size={18} />
        <span class="visually-hidden">Find a sketch</span>
        <input
          type="search"
          placeholder="Find a sketch"
          bind:value={query}
          onkeydown={(e) => e.stopPropagation()}
          data-testid="find-sketch"
        />
      </label>
      <label class="scale">
        <span class="visually-hidden">Scale for new sketches</span>
        <select bind:value={newScale} aria-label="Scale for the new sketch">
          <option value="later">New: set the scale later</option>
          {#each DECLARED_SCALES as s (s.label)}<option value={String(s.ratio)}>
              New: drawn at {s.label}
            </option>{/each}
        </select>
      </label>
    </div>

    {#if shown.length}
      <ul class="cards" data-testid="sketch-list">
        {#each shown as d (d.id)}
          {@const t = thumbs[d.id]}
          {@const current = d.id === editor.doc.id}
          <li class="card" class:current>
            {#if renaming === d.id}
              <div class="open editing">
                {@render thumbOf(t)}
                <span class="meta">
                  <input
                    class="title-edit"
                    value={d.title}
                    aria-label="New name for {d.title}"
                    use:focusSelect
                    onkeydown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter') void commitRename(d.id, e.currentTarget.value);
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        renaming = null;
                      }
                    }}
                    onblur={(e) => void commitRename(d.id, e.currentTarget.value)}
                    data-testid="rename-input"
                  />
                </span>
              </div>
            {:else}
              <button class="open" onclick={() => openDoc(d.id)} data-testid="open-sketch">
                {@render thumbOf(t)}
                <span class="meta">
                  <!-- The name is the visible text, after an unseen verb (WCAG 2.5.3, label in name). -->
                  <b><span class="visually-hidden">{current ? 'Back to ' : 'Open '}</span>{d.title}</b>
                  <span>{current ? 'Open now' : when(d.modifiedAt)}</span>
                </span>
              </button>
            {/if}
            <button
              class="more"
              aria-label="More for {d.title}"
              aria-haspopup="menu"
              aria-expanded={menuFor === d.id}
              onclick={() => (menuFor = menuFor === d.id ? null : d.id)}
            >
              <Icon name="more" size={20} />
            </button>
            {#if menuFor === d.id}
              <div class="card-menu" role="menu">
                <button
                  role="menuitem"
                  onclick={() => {
                    menuFor = null;
                    renaming = d.id;
                  }}
                  data-testid="rename-sketch"
                >
                  <Icon name="pencil" size={18} />Rename
                </button>
                <button
                  role="menuitem"
                  class="danger"
                  onclick={async () => {
                    menuFor = null;
                    await editor.deleteDocument(d.id);
                    await refresh();
                  }}
                  title="Kept in Recently deleted for {TRASH_DAYS} days"
                  data-testid="delete-sketch"
                >
                  <Icon name="trash" size={18} />Delete
                </button>
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    {:else if query}
      <p class="empty">No sketch is called that.</p>
    {/if}

    <div class="ui-label">Samples</div>
    <ul class="cards" data-testid="sample-list">
      {#each SAMPLES as x (x.file)}
        <li class="card">
          <button class="open" onclick={() => openSample(x)} data-testid="open-sample">
            {@render thumbOf(sampleThumbs[x.file])}
            <span class="meta">
              <b><span class="visually-hidden">{'Open the sample '}</span>{x.title}</b>
              <span class="about">{x.about}</span>
            </span>
          </button>
        </li>
      {/each}
    </ul>

    {#if files}
      <div class="ui-group import">
        <div class="ui-row">
          <Icon name="upload" size={20} />
          <button
            class="ui-grow plain"
            onclick={showDeviceFiles}
            aria-expanded={deviceFiles !== null}
            data-testid="import-project"
          >
            Open a project file…
          </button>
        </div>
        {#if deviceFiles}
          {#each deviceFiles as f (f.path)}
            <div class="ui-row">
              <button class="ui-grow plain gone" onclick={() => openDeviceFile(f)} data-testid="device-file">
                {f.name}
                <span class="ui-value">{f.folder} · {fileTime(f.modified)}</span>
              </button>
            </div>
          {:else}
            <p class="ui-row empty-row" data-testid="device-files-empty">
              No project files in EXPORT/Sketcher, Document or INBOX yet.
            </p>
          {/each}
        {/if}
      </div>
      {#if filesError}<p class="note warn" role="alert" data-testid="device-files-error">{filesError}</p>{/if}
      <p class="note">
        Exports go to EXPORT/Sketcher, which Supernote Cloud syncs. Project files sent to the Supernote show
        here from Document and INBOX too.
      </p>
    {:else}
      <div class="ui-group import">
        <label class="ui-row file">
          <Icon name="upload" size={20} />
          <span class="ui-grow">Open a project file…</span>
          <input
            type="file"
            accept=".json,application/json"
            class="visually-hidden"
            onchange={async (e) => {
              const el = e.currentTarget as HTMLInputElement;
              const f = el.files?.[0];
              el.value = '';
              if (f && (await editor.importProject(f))) onclose();
            }}
            data-testid="import-project"
          />
        </label>
      </div>
      <p class="note">Sketches stay on this device and work offline. Export a project file to keep a copy.</p>
    {/if}

    {#if kept.length}
      <div class="ui-label">Could not be opened</div>
      <div class="ui-group" role="list" data-testid="kept-list">
        {#each kept as k (k.seq)}
          <div class="ui-row" role="listitem">
            <span class="ui-grow gone">
              {k.title}
              <span class="ui-value">
                {k.newer ? 'saved by a newer version of the app' : 'damaged'} · kept {new Date(
                  k.at,
                ).toLocaleDateString()}
              </span>
            </span>
            <button onclick={() => editor.saveKeptCopy(k.seq)} data-testid="save-kept">Save copy</button>
            <button
              class:danger={confirmDiscard === k.seq}
              onclick={async () => {
                if (confirmDiscard !== k.seq) {
                  confirmDiscard = k.seq;
                  return;
                }
                confirmDiscard = null;
                await editor.discardKeptCopy(k.seq);
                await refresh();
              }}
              data-testid="discard-kept"
            >
              {confirmDiscard === k.seq ? 'Tap again to discard' : 'Discard'}
            </button>
          </div>
        {/each}
      </div>
      <p class="note">
        Kept exactly as stored. Save a copy to open it in a newer version of the app, or to send it on for
        repair.
      </p>
    {/if}

    {#if trash.length}
      <div class="ui-label">Recently deleted</div>
      <div class="ui-group" role="list" data-testid="trash-list">
        {#each trash as d (d.id)}
          <div class="ui-row" role="listitem">
            <span class="ui-grow gone">
              {d.title}
              <span class="ui-value">deleted {new Date(d.deletedAt).toLocaleDateString()}</span>
            </span>
            <button
              onclick={async () => {
                await editor.restoreDocument(d.id);
                await refresh();
              }}
              data-testid="restore-sketch"
            >
              Restore
            </button>
            <button
              class:danger={confirmPurge === d.id}
              onclick={async () => {
                if (confirmPurge !== d.id) {
                  confirmPurge = d.id;
                  return;
                }
                confirmPurge = null;
                await editor.purgeDocument(d.id);
                await refresh();
              }}
              data-testid="purge-sketch"
            >
              {confirmPurge === d.id ? 'Tap again to delete' : 'Delete forever'}
            </button>
          </div>
        {/each}
      </div>
      <p class="note">Kept for {TRASH_DAYS} days after deleting, then removed for good.</p>
    {/if}
  </div>
</dialog>

<style>
  .library {
    min-height: 70dvh;
  }
  @media (min-width: 720px) {
    .library {
      width: min(760px, calc(100vw - 48px));
      min-height: 0;
    }
  }
  .new {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 0 14px;
    font-weight: 600;
  }
  .pad {
    padding: 0 16px 24px;
  }
  /* Stays in sight: what it reports may have been done far down the list. */
  .said {
    position: sticky;
    top: 62px;
    z-index: 3;
    margin-bottom: 8px;
  }
  .tools {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .search {
    flex: 1 1 200px;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    height: 44px;
    padding: 0 12px;
    border-radius: var(--radius);
    background: var(--paper-sunk);
    color: var(--ink-3);
  }
  .search input {
    flex: 1;
    min-width: 0;
    border: 0;
    background: transparent;
    font-size: 16px;
    outline: none;
  }
  .scale select {
    height: 44px;
    padding: 0 10px;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    background: var(--sheet);
    font-size: var(--text-sm);
  }
  .cards {
    list-style: none;
    margin: 16px 0 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
    gap: 12px;
  }
  .card {
    position: relative;
    background: var(--card);
    border: 1px solid var(--rule);
    border-radius: 14px;
  }
  .card.current {
    outline: 2px solid var(--ink);
    outline-offset: -1px;
  }
  .open {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    width: 100%;
    padding: 0;
    border: 0;
    border-radius: 14px;
    background: transparent;
    text-align: left;
  }
  .thumb {
    display: block;
    height: 104px;
    border-bottom: 1px solid var(--rule-soft);
    border-radius: 14px 14px 0 0;
    background-color: var(--paper-raised);
    background-image:
      linear-gradient(var(--grid-minor) 1px, transparent 1px),
      linear-gradient(90deg, var(--grid-minor) 1px, transparent 1px);
    background-size: 12px 12px;
  }
  .meta {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 10px 44px 10px 12px;
    min-width: 0;
  }
  .meta b {
    font-size: 14px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta span {
    font-size: 12px;
    color: var(--ink-3);
  }
  .meta .about {
    display: -webkit-box;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
    line-height: 1.35;
  }
  .title-edit {
    width: 100%;
    min-height: 36px;
    padding: 0 8px;
    font-size: 16px;
    font-weight: 600;
    border: 1px solid var(--ink);
    border-radius: var(--radius-sm);
    background: var(--card);
  }
  .more {
    position: absolute;
    right: 2px;
    bottom: 4px;
    min-width: 40px;
    min-height: 40px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 0;
    background: transparent;
    color: var(--ink-2);
  }
  .card-menu {
    position: absolute;
    right: 6px;
    bottom: 46px;
    z-index: 2;
    min-width: 150px;
    padding: 6px;
    background: var(--sheet);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    box-shadow: var(--shadow-2);
  }
  .card-menu button {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    border: 0;
    background: transparent;
  }
  .danger {
    color: var(--warn);
  }
  button.danger {
    border-color: var(--warn);
  }
  .card-menu button.danger {
    border: 0;
  }
  .import {
    margin-top: 16px;
  }
  .file {
    cursor: pointer;
  }
  .file:focus-within {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .note,
  .empty {
    margin: 10px 4px 0;
    font-size: var(--text-sm);
    line-height: 1.4;
    color: var(--ink-3);
  }
  .gone {
    display: flex;
    flex-direction: column;
  }
  .plain {
    min-height: 44px;
    padding: 0;
    border: 0;
    background: transparent;
    text-align: left;
    font-weight: 600;
  }
  .plain.gone {
    padding: 6px 0;
    font-weight: 500;
  }
  .empty-row {
    margin: 0;
    color: var(--ink-3);
    font-size: var(--text-sm);
  }
  .warn {
    color: var(--warn);
  }
  .gone .ui-value {
    font-size: 12px;
  }
  .ui-row button {
    min-height: 40px;
    font-size: var(--text-sm);
  }
</style>
