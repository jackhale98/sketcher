<script lang="ts">
  import type { ToolName } from '@mechsketch/app-core';
  import CalibrationDialog from './components/CalibrationDialog.svelte';
  import ContextMenu from './components/ContextMenu.svelte';
  import Drawer from './components/Drawer.svelte';
  import StudyPanel from './components/StudyPanel.svelte';
  import SweepDialog from './components/SweepDialog.svelte';
  import ToolOptions from './components/ToolOptions.svelte';
  import Icon from './components/Icon.svelte';
  import Inspector from './components/Inspector.svelte';
  import RangeDial from './components/RangeDial.svelte';
  import ReadoutChip from './components/ReadoutChip.svelte';
  import SettingsSheet from './components/SettingsSheet.svelte';
  import SketchCanvas from './components/SketchCanvas.svelte';
  import StatusBar from './components/StatusBar.svelte';
  import ToolRail from './components/ToolRail.svelte';
  import { Editor } from './editor.svelte.ts';
  import type { PathRef } from '@mechsketch/schema';

  const editor = new Editor();
  let settingsOpen = $state(false);
  let sweepFor = $state<string | null>(null);
  let sweepPreset = $state.raw<{ path: PathRef } | null>(null);

  function openSweep(bodyId: string, preset: { path: PathRef } | null = null) {
    // Reset first so choosing the same part again reopens the dialog.
    sweepFor = null;
    sweepPreset = preset;
    queueMicrotask(() => (sweepFor = bodyId));
  }

  const KEYS: Record<string, ToolName> = {
    g: 'suggest',
    v: 'select',
    p: 'pen',
    l: 'line',
    c: 'circle',
    a: 'arc',
    e: 'erase',
    m: 'measure',
    j: 'joint',
    k: 'calibrate',
  };

  $effect(() => {
    void editor.init();
    const onVis = () => {
      if (document.visibilityState === 'hidden') editor.interrupt();
    };
    const onHide = () => editor.interrupt();
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', onHide);
      void editor.flush();
    };
  });

  function typing(t: EventTarget | null): boolean {
    const el = t as HTMLElement | null;
    return (
      !!el &&
      (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
    );
  }

  /** Ctrl/⌘+V with a picture on the clipboard adds it as an image (not while typing). */
  function onPaste(e: ClipboardEvent) {
    if (typing(e.target) || document.querySelector('dialog[open]')) return;
    const files = [...(e.clipboardData?.files ?? [])];
    if (files.some((f) => f.type.startsWith('image/'))) {
      e.preventDefault();
      void editor.addImages(files);
    }
  }
  /** A picture file dropped on the app adds it as an image. */
  function onDragOver(e: DragEvent) {
    if ([...(e.dataTransfer?.items ?? [])].some((i) => i.kind === 'file')) e.preventDefault();
  }
  function onDrop(e: DragEvent) {
    const files = [...(e.dataTransfer?.files ?? [])];
    if (!files.length) return;
    e.preventDefault();
    void editor.addImages(files);
  }

  function onKeyDown(e: KeyboardEvent) {
    if (typing(e.target) || document.querySelector('dialog[open]')) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z') {
      e.preventDefault();
      if (e.shiftKey) editor.redo();
      else editor.undo();
    } else if (mod && k === 'y') {
      e.preventDefault();
      editor.redo();
    } else if (mod) {
      return;
    } else if (e.key === ' ') {
      editor.router.spaceHeld = true;
      e.preventDefault();
    } else if (e.key === 'Escape') {
      editor.escape();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      editor.deleteSelection();
      e.preventDefault();
    } else if (k === 'f') {
      editor.fit();
    } else if (k === 'o') {
      editor.pickOrigin();
    } else if (k === '0') {
      editor.resetZoom();
    } else if (e.key === '+' || e.key === '=') {
      editor.zoomBy(1.25);
    } else if (e.key === '-') {
      editor.zoomBy(0.8);
    } else if (KEYS[k]) {
      editor.setTool(KEYS[k]);
    }
  }

  function onKeyUp(e: KeyboardEvent) {
    if (e.key === ' ') editor.router.spaceHeld = false;
  }

  /** On the canvas, not only in the panel: the shown step is out of range or not solved (§5.4). */
  const stepWarning = $derived.by((): string | null => {
    const r = editor.studyResult;
    if (!r || r.message) return null;
    const code = r.codes[editor.studyIndex];
    if (code === 2)
      return r.stop && editor.studyIndex >= r.stop.index
        ? 'Motion stopped before this step: not solved'
        : 'Not solved at this step';
    if (code === 1) return 'A joint is outside its range here';
    return null;
  });
</script>

<svelte:window
  onkeydown={onKeyDown}
  onkeyup={onKeyUp}
  onblur={() => (editor.router.spaceHeld = false)}
  onpaste={onPaste}
  ondragover={onDragOver}
  ondrop={onDrop}
/>

<div class="shell">
  <header class="top">
    <img class="logo" src="{import.meta.env.BASE_URL}icons/icon.svg" alt="" width="22" height="22" />
    <button
      class="title"
      onclick={() => (settingsOpen = true)}
      title="Sketch and settings"
      data-testid="doc-title"
    >
      {editor.doc.title}
    </button>
    <span class="spacer"></span>
    <button
      class="icon"
      onclick={() => editor.undo()}
      disabled={!editor.canUndo}
      aria-label={editor.undoLabel ? `Undo ${editor.undoLabel}` : 'Undo'}
      title={editor.undoLabel ? `Undo ${editor.undoLabel} (Ctrl/⌘Z)` : 'Undo'}
      data-testid="undo"
    >
      <Icon name="undo" />
    </button>
    <button
      class="icon"
      onclick={() => editor.redo()}
      disabled={!editor.canRedo}
      aria-label={editor.redoLabel ? `Redo ${editor.redoLabel}` : 'Redo'}
      title={editor.redoLabel ? `Redo ${editor.redoLabel} (⇧Ctrl/⌘Z)` : 'Redo'}
      data-testid="redo"
    >
      <Icon name="redo" />
    </button>
    <button
      class="icon"
      class:on={editor.panel !== null}
      onclick={() => (editor.panel = editor.panel ? null : 'measurements')}
      aria-label="Layers, measurements, studies and images"
      title="Layers, measurements, studies and images"
      data-testid="open-panel"
    >
      <Icon name="list" />
    </button>
    <button
      class="icon"
      onclick={() => (settingsOpen = true)}
      aria-label="Sketch and settings"
      data-testid="open-settings"
    >
      <Icon name="menu" />
    </button>
  </header>

  <main class="stage" class:studying={!!editor.activeStudyId} class:dialing={!!editor.rangeDial}>
    {#if editor.ready}<SketchCanvas {editor} />{/if}
    <div class="readout">
      <ReadoutChip {editor} />
      <ToolOptions {editor} />
    </div>
    <div class="rail"><ToolRail {editor} /></div>
    <div class="inspector"><Inspector {editor} onsweep={openSweep} /></div>
    <div class="drawer"><Drawer {editor} /></div>
    <div class="study"><StudyPanel {editor} /></div>
    <div class="range-dial"><RangeDial {editor} /></div>
    {#if stepWarning}
      <div class="step-warning" role="status" data-testid="canvas-step-warning">⚠ {stepWarning}</div>
    {/if}
    <ContextMenu {editor} onsweep={openSweep} />
    {#if editor.notice}
      <div class="notice" role="alert">
        <span>{editor.notice}</span>
        <button onclick={() => (editor.notice = null)} aria-label="Dismiss">
          <Icon name="close" size={16} />
        </button>
      </div>
    {/if}
  </main>

  <StatusBar {editor} />
</div>

<CalibrationDialog {editor} />
<SweepDialog
  {editor}
  bodyId={sweepFor}
  preset={sweepPreset}
  onclose={() => {
    sweepFor = null;
    sweepPreset = null;
  }}
/>
<SettingsSheet {editor} open={settingsOpen} onclose={() => (settingsOpen = false)} />

<style>
  .shell {
    display: grid;
    grid-template-rows: auto 1fr auto;
    height: 100%;
    padding-top: env(safe-area-inset-top);
    padding-bottom: env(safe-area-inset-bottom);
  }
  .top {
    display: flex;
    align-items: center;
    gap: 4px;
    height: var(--bar-h);
    padding: 0 4px 0 10px;
    border-bottom: var(--hairline);
    background: var(--paper);
  }
  .logo {
    flex: none;
  }
  .title {
    min-width: 0;
    max-width: 50vw;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    border-color: transparent;
    background: transparent;
    font-weight: 600;
    padding: 0 6px;
  }
  .spacer {
    flex: 1;
  }
  .icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border-color: transparent;
    background: transparent;
  }
  .icon:disabled {
    opacity: 0.3;
    cursor: default;
  }
  .stage {
    position: relative;
    min-height: 0;
    overflow: hidden;
  }
  .readout {
    position: absolute;
    top: 8px;
    left: 8px;
    right: 8px;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
    pointer-events: none;
  }
  .drawer {
    position: absolute;
    top: 8px;
    right: 8px;
    bottom: 76px;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    pointer-events: none;
  }
  .drawer > :global(*) {
    pointer-events: auto;
  }
  .study {
    position: absolute;
    left: 8px;
    bottom: 76px;
  }
  .icon.on {
    background: var(--paper-sunk);
  }
  /* Phones: the sweep panel takes the bottom; the inspector waits. */
  @media (max-width: 719px) {
    .studying .inspector {
      display: none;
    }
    /* The inspector is a full-width bottom sheet above the tool rail. */
    .inspector,
    .range-dial {
      left: 8px;
    }
    .study {
      right: 8px;
    }
  }
  .rail {
    position: absolute;
    left: 50%;
    bottom: 8px;
    transform: translateX(-50%);
    max-width: calc(100% - 8px);
    overflow-x: auto;
  }
  .inspector {
    position: absolute;
    right: 8px;
    bottom: 76px;
  }
  .range-dial {
    position: absolute;
    right: 8px;
    bottom: 76px;
  }
  /* The range dial takes the inspector's and the motion panel's place while it is open. */
  .dialing .inspector,
  .dialing .study {
    display: none;
  }
  .notice {
    position: absolute;
    top: 52px;
    left: 50%;
    transform: translateX(-50%);
    width: min(520px, calc(100% - 16px));
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 8px 4px 8px 12px;
    background: var(--paper-raised);
    border: 1px solid var(--accent);
    border-radius: 8px;
    font-size: var(--text-sm);
  }
  .notice span {
    flex: 1;
    padding-top: 4px;
  }
  .notice button {
    min-width: 36px;
    min-height: 36px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    border-color: transparent;
  }
  @media (min-width: 720px) {
    .rail {
      left: 8px;
      top: 50%;
      bottom: auto;
      transform: translateY(-50%);
    }
    .readout {
      left: 80px;
    }
    .inspector {
      bottom: 8px;
    }
    .study {
      left: 80px;
      bottom: 8px;
    }
    .drawer {
      bottom: 8px;
    }
  }
  .step-warning {
    position: absolute;
    top: 8px;
    right: 8px;
    max-width: min(60%, 360px);
    padding: 6px 10px;
    border: 1px solid var(--accent);
    border-radius: 8px;
    background: var(--paper-raised);
    color: var(--accent);
    font-size: var(--text-sm);
    font-weight: 600;
    pointer-events: none;
  }
  @media (max-width: 719px) {
    .step-warning {
      top: 52px;
    }
  }
</style>
