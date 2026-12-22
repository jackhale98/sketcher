<script lang="ts">
  import { SHOW_LABELS, metresToUnit, unitToMetres } from '@mechsketch/app-core';
  import type { UnitSettings } from '@mechsketch/schema';
  import type { Editor } from '../editor.svelte.ts';
  import { pwa } from '../pwa.svelte.ts';
  import { build } from '../version.ts';
  import { applyTyped } from '../typed-number.ts';
  import Icon from './Icon.svelte';
  import Notice from './Notice.svelte';
  import { NATIVE_INK_LABELS, nativeBridge, type NativeInkMode } from '../native-ink.ts';
  import { EINK_LABELS, cleanScreen, type EinkPref } from '../eink.ts';
  import { nativeFiles } from '../native-files.ts';

  let { editor, open, onclose }: { editor: Editor; open: boolean; onclose: () => void } = $props();

  let dialog: HTMLDialogElement;
  /** Android wrapper only (ADR-010). */
  const native = nativeBridge();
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
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  });

  const u = $derived(editor.doc.units);
  function setUnits(patch: Partial<UnitSettings>) {
    editor.setUnits({ ...u, ...patch });
  }

  const lengthStep = $derived(Number(metresToUnit(editor.prefs.snap.lengthStep, u.length).toPrecision(6)));
  const angleStepDeg = $derived(Math.round(((editor.prefs.snap.angleStep * 180) / Math.PI) * 1000) / 1000);

  const say = (message: string) => (editor.notice = message);
  const atLeastZero = (v: number) => (v < 0 ? 'A step cannot be negative (0 turns it off).' : null);
  function setSnap(patch: Partial<typeof editor.prefs.snap>) {
    editor.prefs.snap = { ...editor.prefs.snap, ...patch };
    editor.savePrefs();
  }
</script>

<dialog
  bind:this={dialog}
  class="ui-dialog"
  onclose={() => !dialog.open && onclose()}
  onclick={(e) => e.target === dialog && onclose()}
  aria-labelledby="settings-title"
  data-testid="settings"
>
  <div class="ui-dialog-head">
    <h2 id="settings-title">Settings</h2>
    <button class="ui-round" onclick={onclose} aria-label="Close"><Icon name="close" size={18} /></button>
  </div>

  <div class="pad">
    {#if open}<Notice {editor} testid="settings-notice" />{/if}
    <div class="ui-label first">This sketch</div>
    <div class="ui-group">
      <label class="ui-row">
        <span class="key">Title</span>
        <input
          class="ui-grow text"
          type="text"
          value={editor.doc.title}
          onchange={(e) => editor.rename((e.currentTarget as HTMLInputElement).value)}
          onkeydown={(e) => e.stopPropagation()}
        />
      </label>
      <div class="ui-row wrap">
        <span class="key">Export</span>
        <span class="ui-grow btns">
          <button onclick={() => editor.exportProject()} data-testid="export-project">Project file</button>
          <button onclick={() => editor.exportSvg(overlay)} data-testid="export-svg">Drawing (SVG)</button>
          <button onclick={() => editor.exportPdf(overlay)} data-testid="export-pdf">Snapshot (PDF)</button>
        </span>
      </div>
      {#if nativeFiles() && editor.notice}
        <!-- Supernote app: where the export went (the notice itself is behind this sheet). -->
        <p class="ui-row note export-result" role="status" data-testid="export-result">{editor.notice}</p>
      {/if}
      <label class="ui-row">
        <span class="ui-grow">With point paths</span>
        <input
          type="checkbox"
          class="ui-switch"
          bind:checked={withTraces}
          disabled={!editor.canExportStudy}
          data-testid="export-traces"
        />
      </label>
      <label class="ui-row">
        <span class="ui-grow">With the motion (parts at {POSITIONS} steps)</span>
        <input
          type="checkbox"
          class="ui-switch"
          bind:checked={withPositions}
          disabled={!editor.canExportStudy}
          data-testid="export-positions"
        />
      </label>
    </div>
    <p class="note">
      Exports show the part of the sketch on screen now (a motion at its current step), at true scale once the
      scale is set.
      {editor.canExportStudy
        ? 'Point paths and motion come from the open motion or sweep.'
        : 'Open a motion or sweep to add its point paths and motion.'}
    </p>

    <div class="ui-label">Units</div>
    <div class="ui-group">
      <div class="ui-row">
        <span class="ui-grow">Length</span>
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
          onchange={(e) =>
            setUnits({ lengthPrecision: Number((e.currentTarget as HTMLSelectElement).value) })}
          aria-label="Length decimals"
        >
          {#each [0, 1, 2, 3, 4] as n (n)}<option value={String(n)}>
              {n}
              {n === 1 ? 'decimal' : 'decimals'}
            </option>{/each}
        </select>
      </div>
      <div class="ui-row">
        <span class="ui-grow">Angle</span>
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
          {#each [0, 1, 2, 3] as n (n)}<option value={String(n)}>
              {n}
              {n === 1 ? 'decimal' : 'decimals'}
            </option>{/each}
        </select>
      </div>
    </div>
    <p class="note">Display only: stored values are always SI.</p>

    <div class="ui-label">Show on the drawing</div>
    <div class="ui-group">
      {#each SHOW_LABELS as l (l.key)}
        <label class="ui-row">
          <span class="ui-grow">{l.label}</span>
          <input
            type="checkbox"
            class="ui-switch"
            checked={editor.prefs.show[l.key]}
            onchange={(e) => editor.setShow(l.key, (e.currentTarget as HTMLInputElement).checked)}
            data-show={l.key}
          />
        </label>
      {/each}
    </div>
    <p class="note">
      Hidden ink and shapes cannot be tapped or snapped to. These are for this device and don't change
      exports; hidden drawing layers (Layers panel) are left out of exports.
    </p>

    <div class="ui-label">Snapping</div>
    <div class="ui-group">
      <label class="ui-row">
        <span class="ui-grow">Snap <span class="ui-value">(hold Alt to draw without)</span></span>
        <input
          type="checkbox"
          class="ui-switch"
          checked={editor.prefs.snap.enabled}
          onchange={(e) => setSnap({ enabled: (e.currentTarget as HTMLInputElement).checked })}
        />
      </label>
      <label class="ui-row">
        <span class="ui-grow">Endpoints and centres</span>
        <input
          type="checkbox"
          class="ui-switch"
          checked={editor.prefs.snap.endpoints}
          onchange={(e) => setSnap({ endpoints: (e.currentTarget as HTMLInputElement).checked })}
        />
      </label>
      <label class="ui-row">
        <span class="ui-grow">Midpoints</span>
        <input
          type="checkbox"
          class="ui-switch"
          checked={editor.prefs.snap.midpoints}
          onchange={(e) => setSnap({ midpoints: (e.currentTarget as HTMLInputElement).checked })}
        />
      </label>
      <label class="ui-row">
        <span class="ui-grow">Length step <span class="ui-value">(0 = off)</span></span>
        <span class="ui-field">
          <input
            type="text"
            inputmode="decimal"
            value={lengthStep}
            onchange={(e) =>
              applyTyped(
                say,
                e.currentTarget,
                String(lengthStep),
                (v) => setSnap({ lengthStep: unitToMetres(v, u.length) }),
                atLeastZero,
              )}
            onkeydown={(e) => e.stopPropagation()}
          />
          <span class="ui-unit">{u.length}</span>
        </span>
      </label>
      <label class="ui-row">
        <span class="ui-grow">Angle step <span class="ui-value">(0 = off)</span></span>
        <span class="ui-field">
          <input
            type="text"
            inputmode="decimal"
            value={angleStepDeg}
            onchange={(e) =>
              applyTyped(
                say,
                e.currentTarget,
                String(angleStepDeg),
                (v) => setSnap({ angleStep: (v * Math.PI) / 180 }),
                atLeastZero,
              )}
            onkeydown={(e) => e.stopPropagation()}
          />
          <span class="ui-unit">°</span>
        </span>
      </label>
    </div>

    <div class="ui-label">Screen</div>
    <div class="ui-group">
      <div class="ui-row">
        <span class="ui-grow">E Ink mode</span>
        <select
          value={editor.prefs.eink}
          onchange={(e) => {
            editor.prefs.eink = (e.currentTarget as HTMLSelectElement).value as EinkPref;
            editor.savePrefs();
          }}
          aria-label="E Ink mode"
          data-testid="eink-mode"
        >
          {#each Object.entries(EINK_LABELS) as [value, label] (value)}
            <option {value}>
              {label}{value === 'auto' ? (editor.einkDetected ? ' (on here)' : ' (off here)') : ''}
            </option>
          {/each}
        </select>
      </div>
      {#if editor.eink}
        <label class="ui-row">
          <span class="ui-grow">Clean the screen after big changes</span>
          <input
            type="checkbox"
            class="ui-switch"
            checked={editor.prefs.einkClean}
            onchange={(e) => {
              editor.prefs.einkClean = (e.currentTarget as HTMLInputElement).checked;
              editor.savePrefs();
            }}
            data-testid="eink-auto-clean"
          />
        </label>
        <div class="ui-row">
          <button class="ui-grow plain" onclick={() => void cleanScreen()} data-testid="eink-clean-now">
            Clean the screen now
          </button>
          <Icon name="refresh" size={18} />
        </div>
      {/if}
    </div>
    <p class="note">
      {#if editor.eink}
        Black on white, no animation, motion in steps, readouts when a stroke ends.
      {:else}
        Automatic turns it on in the Supernote app and on screens that report slow updates.
      {/if}
    </p>

    <div class="ui-label">Pen and touch</div>
    <div class="ui-group">
      <div class="ui-row">
        <span class="ui-grow">One finger</span>
        <select
          value={editor.prefs.fingerMode}
          onchange={(e) => {
            editor.prefs.fingerMode = (e.currentTarget as HTMLSelectElement).value as 'auto';
            editor.savePrefs();
          }}
          aria-label="What one finger does"
        >
          <option value="auto">Draws until a stylus</option>
          <option value="always">Always draws</option>
          <option value="never">Always pans</option>
          <option value="two">Does nothing (two fingers pan)</option>
        </select>
      </div>
      <div class="ui-row">
        <span class="ui-grow">Ink width</span>
        <select
          value={String(editor.prefs.inkWidthPx)}
          onchange={(e) => {
            editor.prefs.inkWidthPx = Number((e.currentTarget as HTMLSelectElement).value);
            editor.savePrefs();
          }}
          aria-label="Ink width"
        >
          {#each [1, 1.5, 2, 3, 4] as w (w)}<option value={String(w)}>{w} px</option>{/each}
        </select>
      </div>
      <div class="ui-row">
        <span class="ui-grow">Readouts</span>
        <select
          value={editor.eink ? 'strokeEnd' : editor.prefs.readoutTiming}
          onchange={(e) => {
            editor.prefs.readoutTiming = (e.currentTarget as HTMLSelectElement).value as 'live';
            editor.savePrefs();
          }}
          aria-label="Readout timing"
          disabled={editor.eink}
        >
          <option value="live">Live while drawing</option>
          <option value="strokeEnd">When a stroke ends (E Ink)</option>
        </select>
      </div>
      {#if native}
        <div class="ui-row">
          <span class="ui-grow">Pen ink</span>
          <select
            value={editor.prefs.nativeInk}
            onchange={(e) => {
              editor.prefs.nativeInk = (e.currentTarget as HTMLSelectElement).value as NativeInkMode;
              editor.savePrefs();
            }}
            aria-label="Who draws pen ink while you draw"
            data-testid="native-ink"
          >
            {#each Object.entries(NATIVE_INK_LABELS) as [value, label] (value)}
              <option {value}>{label}</option>
            {/each}
          </select>
        </div>
      {/if}
    </div>
    <p class="note">Ink width is at the current zoom.</p>

    <div class="ui-label">About</div>
    <div class="ui-group">
      <div class="ui-row">
        <span class="ui-grow">Version</span>
        <span class="ui-value num">
          <span data-testid="app-version">{build.version}</span> ·
          <span data-testid="app-commit">{build.commit}</span> · {build.milestone}
        </span>
      </div>
      <div class="ui-row">
        <button
          class="ui-grow plain"
          onclick={() => pwa.checkNow()}
          disabled={!pwa.supported || pwa.busy}
          data-testid="check-update"
        >
          Check for updates
        </button>
        {#if pwa.needRefresh}<button class="primary" onclick={() => pwa.applyUpdate()} disabled={pwa.busy}>
            Reload to update
          </button>{/if}
      </div>
      <a class="ui-row link" href="#help" data-testid="open-help">
        <span class="ui-grow">Help and shortcuts</span><Icon name="right" size={16} />
      </a>
      <a class="ui-row link" href="#welcome" data-testid="open-welcome">
        <span class="ui-grow">Welcome and samples</span><Icon name="right" size={16} />
      </a>
      <a
        class="ui-row link"
        href="https://github.com/jackhale98/sketcher"
        target="_blank"
        rel="noopener"
        data-testid="source-code"
      >
        <span class="ui-grow">Source code <span class="ui-value">· free software, AGPL-3.0</span></span>
        <Icon name="right" size={16} />
      </a>
      <a class="ui-row link" href="{base}about/">
        <span class="ui-grow">About this app</span><Icon name="right" size={16} />
      </a>
      <a class="ui-row link" href="#solver-check">
        <span class="ui-grow">Solver check and benchmark</span><Icon name="right" size={16} />
      </a>
      <a class="ui-row link" href="{base}ink-test/index.html" target="_blank" rel="noopener">
        <span class="ui-grow">Ink and input test page</span><Icon name="right" size={16} />
      </a>
      <a class="ui-row link" href="{base}spikes/rendering/index.html" target="_blank" rel="noopener">
        <span class="ui-grow">Rendering benchmark</span><Icon name="right" size={16} />
      </a>
    </div>
    {#if pwa.status || !pwa.supported}
      <p class="note" role="status" data-testid="update-status">
        {pwa.supported
          ? pwa.status
          : 'This browser cannot install the app for offline use, so it always loads the newest build.'}
      </p>
    {/if}
    <p class="note">
      Schema v{build.schemaVersion}. Shortcuts: V select · P pen · L line · C circle · A arc · E erase · J
      joint · M measure · K set scale · O origin · Ctrl/⌘Z undo · ⇧Ctrl/⌘Z redo · Ctrl/⌘D duplicate a part ·
      Del delete · F fit · Space+drag pan
    </p>
  </div>
</dialog>

<style>
  .pad {
    padding: 0 16px 24px;
  }
  .first {
    margin-top: 4px;
  }
  .key {
    width: 64px;
    flex: none;
    color: var(--ink-3);
  }
  .text {
    min-height: 40px;
    padding: 0 10px;
    font-size: 16px;
    border: 1px solid var(--rule);
    border-radius: var(--radius-sm);
    background: var(--paper-raised);
  }
  .wrap {
    flex-wrap: wrap;
    padding-top: 8px;
    padding-bottom: 8px;
  }
  .btns {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .btns button {
    min-height: 40px;
    font-size: var(--text-sm);
  }
  select {
    min-height: 40px;
    max-width: 55%;
    padding: 0 8px;
    font-size: 15px;
    border: 1px solid var(--rule);
    border-radius: var(--radius-sm);
    background: var(--paper-raised);
  }
  .ui-field {
    width: 120px;
  }
  .note {
    margin: 8px 4px 0;
    font-size: var(--text-sm);
    line-height: 1.4;
    color: var(--ink-3);
  }
  .export-result {
    margin: 0;
    padding-top: 10px;
    padding-bottom: 10px;
    color: var(--ink);
  }
  .plain {
    min-height: 44px;
    padding: 0;
    border: 0;
    background: transparent;
    text-align: left;
    font-weight: 600;
  }
  .link {
    color: var(--ink);
    text-decoration: none;
  }
  .link:hover {
    background: var(--paper-raised);
  }
</style>
