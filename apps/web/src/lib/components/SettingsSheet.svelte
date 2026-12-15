<script lang="ts">
  import { DECLARED_SCALES, SHOW_LABELS, metresToUnit, unitToMetres } from '@mechsketch/app-core';
  import type { UnitSettings } from '@mechsketch/schema';
  import type { Editor } from '../editor.svelte.ts';
  import { TRASH_DAYS, type DocSummary, type TrashSummary } from '../persist/db.ts';
  import { pwa } from '../pwa.svelte.ts';
  import { build } from '../version.ts';
  import Icon from './Icon.svelte';
  import { NATIVE_INK_LABELS, nativeBridge, type NativeInkMode } from '../native-ink.ts';

  let { editor, open, onclose }: { editor: Editor; open: boolean; onclose: () => void } = $props();

  let dialog: HTMLDialogElement;
  /** Android wrapper only (ADR-010). */
  const native = nativeBridge();
  let inkStats = $state('');
  $effect(() => {
    if (open && native) inkStats = native.stats();
  });
  let docs = $state<DocSummary[]>([]);
  let trash = $state<TrashSummary[]>([]);
  /** "Delete forever" asks for a second tap on the same row. */
  let confirmPurge = $state<string | null>(null);
  async function refreshLists() {
    docs = await editor.listDocuments();
    trash = await editor.listTrash();
  }
  let newScale = $state('later');
  // Exports: the open study's point paths and the moving parts at a few steps.
  const POSITIONS = 8;
  let withTraces = $state(true);
  let withPositions = $state(false);
  const overlay = $derived({
    traces: editor.canExportStudy && withTraces,
    positions: editor.canExportStudy && withPositions ? POSITIONS : 0,
  });
  const base = import.meta.env.BASE_URL;

  $effect(() => {
    if (open && !dialog.open) {
      dialog.showModal();
      void refreshLists();
    }
    if (!open && dialog.open) dialog.close();
  });

  const u = $derived(editor.doc.units);
  function setUnits(patch: Partial<UnitSettings>) {
    editor.setUnits({ ...u, ...patch });
  }

  const lengthStep = $derived(Number(metresToUnit(editor.prefs.snap.lengthStep, u.length).toPrecision(6)));
  const angleStepDeg = $derived(Math.round(((editor.prefs.snap.angleStep * 180) / Math.PI) * 1000) / 1000);

  function setSnap(patch: Partial<typeof editor.prefs.snap>) {
    editor.prefs.snap = { ...editor.prefs.snap, ...patch };
    editor.savePrefs();
  }

  async function startNew() {
    const ratio = newScale === 'later' ? undefined : Number(newScale);
    await editor.newDocument(ratio === undefined ? { units: u } : { units: u, declaredRatio: ratio });
    onclose();
  }

  async function open_(id: string) {
    await editor.openDocument(id);
    onclose();
  }
</script>

<dialog bind:this={dialog} {onclose} aria-labelledby="settings-title" data-testid="settings">
  <header>
    <h2 id="settings-title">Sketch and settings</h2>
    <button class="icon" onclick={onclose} aria-label="Close"><Icon name="close" size={18} /></button>
  </header>

  <section>
    <h3>This sketch</h3>
    <label class="row">
      <span>Title</span>
      <input
        type="text"
        value={editor.doc.title}
        onchange={(e) => editor.rename((e.currentTarget as HTMLInputElement).value)}
        onkeydown={(e) => e.stopPropagation()}
      />
    </label>
    <div class="row">
      <span>New</span>
      <select bind:value={newScale} aria-label="Scale for the new sketch">
        <option value="later">Calibrate later</option>
        {#each DECLARED_SCALES as s (s.label)}<option value={String(s.ratio)}>
            Drawn at {s.label}
          </option>{/each}
      </select>
      <button onclick={startNew} data-testid="new-sketch">New sketch</button>
    </div>
    <div class="row exports">
      <span>Export</span>
      <button onclick={() => editor.exportProject()} data-testid="export-project">Project file</button>
      <button onclick={() => editor.exportSvg(overlay)} data-testid="export-svg">Drawing (SVG)</button>
      <button onclick={() => editor.exportPdf(overlay)} data-testid="export-pdf">Snapshot (PDF)</button>
    </div>
    <div class="row" role="group" aria-label="With the drawing and snapshot">
      <span>With</span>
      <label class="check">
        <input
          type="checkbox"
          bind:checked={withTraces}
          disabled={!editor.canExportStudy}
          data-testid="export-traces"
        />
        Point paths
      </label>
      <label class="check">
        <input
          type="checkbox"
          bind:checked={withPositions}
          disabled={!editor.canExportStudy}
          data-testid="export-positions"
        />
        Motion (parts at {POSITIONS} steps)
      </label>
    </div>
    <p class="small">
      The drawing and snapshot show the part of the sketch on screen now, as it stands (a motion at its
      current step); at true scale once the scale is set.
      {editor.canExportStudy
        ? 'Point paths and motion come from the open motion or sweep.'
        : 'Open a motion or sweep to add its point paths and motion.'}
    </p>
    <label class="row">
      <span>Open</span>
      <input
        type="file"
        accept=".json,application/json"
        onchange={async (e) => {
          const el = e.currentTarget as HTMLInputElement;
          const f = el.files?.[0];
          el.value = '';
          if (f && (await editor.importProject(f))) onclose();
        }}
        data-testid="import-project"
      />
    </label>
    {#if docs.length}
      <h4>Sketches</h4>
      <ul class="docs" data-testid="sketch-list">
        {#each docs as d (d.id)}
          <li>
            <button class="link" disabled={d.id === editor.doc.id} onclick={() => open_(d.id)}>
              {d.title}{d.id === editor.doc.id ? ' (open)' : ''}
              <span class="meta">{new Date(d.modifiedAt).toLocaleString()}</span>
            </button>
            <button
              class="icon"
              onclick={async () => {
                await editor.deleteDocument(d.id);
                await refreshLists();
              }}
              aria-label="Delete {d.title}"
              title="Delete (kept in Recently deleted for {TRASH_DAYS} days)"
              data-testid="delete-sketch"
            >
              <Icon name="trash" size={16} />
            </button>
          </li>
        {/each}
      </ul>
    {/if}
    {#if trash.length}
      <h4>Recently deleted</h4>
      <p class="small">Kept for {TRASH_DAYS} days after deleting, then removed for good.</p>
      <ul class="docs" data-testid="trash-list">
        {#each trash as d (d.id)}
          <li>
            <span class="gone">
              {d.title}
              <span class="meta">deleted {new Date(d.deletedAt).toLocaleDateString()}</span>
            </span>
            <button
              onclick={async () => {
                await editor.restoreDocument(d.id);
                await refreshLists();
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
                await refreshLists();
              }}
              data-testid="purge-sketch"
            >
              {confirmPurge === d.id ? 'Tap again to delete' : 'Delete forever'}
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  <section>
    <h3>Units</h3>
    <div class="row">
      <span>Length</span>
      <select
        value={u.length}
        onchange={(e) =>
          setUnits({ length: (e.currentTarget as HTMLSelectElement).value as UnitSettings['length'] })}
        aria-label="Length unit"
      >
        <option value="mm">mm</option><option value="cm">cm</option><option value="m">m</option><option
          value="in"
        >
          in
        </option>
      </select>
      <select
        value={String(u.lengthPrecision)}
        onchange={(e) => setUnits({ lengthPrecision: Number((e.currentTarget as HTMLSelectElement).value) })}
        aria-label="Length decimals"
      >
        {#each [0, 1, 2, 3, 4] as n (n)}<option value={String(n)}>{n} decimals</option>{/each}
      </select>
    </div>
    <div class="row">
      <span>Angle</span>
      <select
        value={u.angle}
        onchange={(e) =>
          setUnits({ angle: (e.currentTarget as HTMLSelectElement).value as UnitSettings['angle'] })}
        aria-label="Angle unit"
      >
        <option value="deg">degrees</option><option value="rad">radians</option>
      </select>
      <select
        value={String(u.anglePrecision)}
        onchange={(e) => setUnits({ anglePrecision: Number((e.currentTarget as HTMLSelectElement).value) })}
        aria-label="Angle decimals"
      >
        {#each [0, 1, 2, 3] as n (n)}<option value={String(n)}>{n} decimals</option>{/each}
      </select>
    </div>
    <p class="hint">Display only: stored values are always SI.</p>
  </section>

  <section>
    <h3>Show</h3>
    {#each SHOW_LABELS as l (l.key)}
      <label class="check">
        <input
          type="checkbox"
          checked={editor.prefs.show[l.key]}
          onchange={(e) => editor.setShow(l.key, (e.currentTarget as HTMLInputElement).checked)}
          data-show={l.key}
        />
        {l.label}
      </label>
    {/each}
    <p class="small">
      Hidden ink and shapes cannot be tapped or snapped to. These settings are for this device and don't
      change exports; hidden drawing layers (Layers panel) are left out of exports.
    </p>
  </section>

  <section>
    <h3>Snapping</h3>
    <label class="check">
      <input
        type="checkbox"
        checked={editor.prefs.snap.enabled}
        onchange={(e) => setSnap({ enabled: (e.currentTarget as HTMLInputElement).checked })}
      /> Snap (hold Alt to draw without)
    </label>
    <label class="check">
      <input
        type="checkbox"
        checked={editor.prefs.snap.endpoints}
        onchange={(e) => setSnap({ endpoints: (e.currentTarget as HTMLInputElement).checked })}
      /> Endpoints and centres
    </label>
    <label class="check">
      <input
        type="checkbox"
        checked={editor.prefs.snap.midpoints}
        onchange={(e) => setSnap({ midpoints: (e.currentTarget as HTMLInputElement).checked })}
      /> Midpoints
    </label>
    <label class="row">
      <span>Length step</span>
      <input
        type="number"
        min="0"
        step="any"
        class="num"
        value={lengthStep}
        onchange={(e) => {
          const v = Number((e.currentTarget as HTMLInputElement).value);
          if (v >= 0) setSnap({ lengthStep: unitToMetres(v, u.length) });
        }}
        onkeydown={(e) => e.stopPropagation()}
      />
      <span class="unit">{u.length} (0 = off)</span>
    </label>
    <label class="row">
      <span>Angle step</span>
      <input
        type="number"
        min="0"
        step="any"
        class="num"
        value={angleStepDeg}
        onchange={(e) => {
          const v = Number((e.currentTarget as HTMLInputElement).value);
          if (v >= 0) setSnap({ angleStep: (v * Math.PI) / 180 });
        }}
        onkeydown={(e) => e.stopPropagation()}
      />
      <span class="unit">° (0 = off)</span>
    </label>
  </section>

  <section>
    <h3>Input and display</h3>
    <div class="row">
      <span>One finger</span>
      <select
        value={editor.prefs.fingerMode}
        onchange={(e) => {
          editor.prefs.fingerMode = (e.currentTarget as HTMLSelectElement).value as 'auto';
          editor.savePrefs();
        }}
        aria-label="What one finger does"
      >
        <option value="auto">Draws until a stylus is used, then pans</option>
        <option value="always">Always draws</option>
        <option value="never">Always pans</option>
      </select>
    </div>
    <div class="row">
      <span>Ink width</span>
      <select
        value={String(editor.prefs.inkWidthPx)}
        onchange={(e) => {
          editor.prefs.inkWidthPx = Number((e.currentTarget as HTMLSelectElement).value);
          editor.savePrefs();
        }}
        aria-label="Ink width"
      >
        {#each [1, 1.5, 2, 3, 4] as w (w)}<option value={String(w)}>{w} px at the current zoom</option>{/each}
      </select>
    </div>
    <div class="row">
      <span>Readouts</span>
      <select
        value={editor.prefs.readoutTiming}
        onchange={(e) => {
          editor.prefs.readoutTiming = (e.currentTarget as HTMLSelectElement).value as 'live';
          editor.savePrefs();
        }}
        aria-label="Readout timing"
      >
        <option value="live">Live while drawing</option>
        <option value="strokeEnd">When a stroke ends (E Ink)</option>
      </select>
    </div>
    {#if native}
      <div class="row">
        <span>Pen ink</span>
        <select
          value={editor.prefs.nativeInk}
          onchange={(e) => {
            editor.prefs.nativeInk = (e.currentTarget as HTMLSelectElement).value as NativeInkMode;
            editor.savePrefs();
            setTimeout(() => (inkStats = native.stats()), 100);
          }}
          aria-label="Who draws pen ink while you draw"
          data-testid="native-ink"
        >
          {#each Object.entries(NATIVE_INK_LABELS) as [value, label] (value)}
            <option {value}>{label}</option>
          {/each}
        </select>
      </div>
      <p class="hint" data-testid="native-ink-stats">{inkStats}</p>
    {/if}
  </section>

  <section>
    <h3>About</h3>
    <p class="num small">
      <a href="{base}about/">About this app</a> ·
      <span data-testid="app-version">{build.version}</span> ·
      <span data-testid="app-commit">{build.commit}</span>
      · schema v{build.schemaVersion} · {build.milestone}
    </p>
    <p class="row">
      <button onclick={() => pwa.checkNow()} disabled={!pwa.supported || pwa.busy} data-testid="check-update">
        Check for update
      </button>
      {#if pwa.needRefresh}<button class="primary" onclick={() => pwa.applyUpdate()} disabled={pwa.busy}>
          Reload to update
        </button>{/if}
    </p>
    {#if pwa.status || !pwa.supported}
      <p class="small" role="status" data-testid="update-status">
        {pwa.supported
          ? pwa.status
          : 'This browser cannot install the app for offline use, so it always loads the newest build.'}
      </p>
    {/if}
    <p class="small">
      Shortcuts: V select · P pen · L line · C circle · A arc · E erase · K set scale · Ctrl/⌘Z undo ·
      ⇧Ctrl/⌘Z redo · Del delete · F fit · Space+drag pan
    </p>
    <ul class="links small">
      <li><a href="#solver-check">Solver check and benchmark</a></li>
      <li><a href="{base}ink-test/index.html" target="_blank" rel="noopener">Ink and input test page</a></li>
      <li>
        <a href="{base}spikes/rendering/index.html" target="_blank" rel="noopener">Rendering benchmark</a>
      </li>
    </ul>
  </section>
</dialog>

<style>
  dialog {
    width: min(520px, calc(100vw - 16px));
    max-height: calc(100dvh - 16px);
    padding: 0;
    border: 1px solid var(--ink);
    border-radius: 10px;
    background: var(--paper-raised);
    color: var(--ink);
  }
  dialog::backdrop {
    background: rgba(31, 29, 26, 0.25);
  }
  header {
    position: sticky;
    top: 0;
    display: flex;
    align-items: center;
    padding: 4px 4px 4px 16px;
    background: var(--paper-raised);
    border-bottom: var(--hairline);
  }
  h2 {
    flex: 1;
    margin: 0;
    font-size: var(--text-lg);
  }
  h3 {
    margin: 0 0 8px;
    font-size: var(--text-sm);
    font-weight: 600;
    color: var(--ink-2);
  }
  h4 {
    margin: 10px 0 4px;
    font-size: var(--text-sm);
    font-weight: 600;
  }
  section {
    padding: 12px 16px;
    border-bottom: var(--hairline);
  }
  section:last-child {
    border-bottom: 0;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin: 6px 0;
  }
  .row > span:first-child {
    width: 88px;
    color: var(--ink-3);
    font-size: var(--text-sm);
  }
  .check {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 36px;
    font-size: var(--text-sm);
  }
  .check input {
    width: 20px;
    height: 20px;
    accent-color: var(--ink);
  }
  input[type='text'],
  input[type='number'],
  select {
    min-height: 40px;
    padding: 0 8px;
    font-size: 16px;
    border: 1px solid var(--rule-strong);
    border-radius: 6px;
    background: var(--paper);
    color: var(--ink);
    min-width: 0;
  }
  input[type='text'] {
    flex: 1;
  }
  input[type='number'] {
    width: 96px;
  }
  .unit,
  .hint,
  .small,
  .meta {
    color: var(--ink-3);
    font-size: var(--text-sm);
  }
  .hint {
    margin: 4px 0 0;
  }
  .icon {
    min-width: 44px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    border-color: transparent;
  }
  .docs {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .link {
    width: 100%;
    display: flex;
    justify-content: space-between;
    gap: 8px;
    text-align: left;
    background: transparent;
    border-color: transparent;
  }
  .docs li {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .gone {
    flex: 1;
    display: flex;
    justify-content: space-between;
    gap: 8px;
    color: var(--ink-2);
  }
  .danger {
    color: var(--accent);
    border-color: var(--accent);
  }
  .link:disabled {
    font-weight: 600;
    cursor: default;
  }
  .links {
    margin: 6px 0 0;
    padding-left: 18px;
  }
</style>
