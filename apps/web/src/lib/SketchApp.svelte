<script lang="ts">
  import { tick } from 'svelte';
  import type { ToolName } from '@mechsketch/app-core';
  import CalibrationDialog from './components/CalibrationDialog.svelte';
  import ContextMenu from './components/ContextMenu.svelte';
  import Drawer from './components/Drawer.svelte';
  import StudyPanel from './components/StudyPanel.svelte';
  import SweepDialog from './components/SweepDialog.svelte';
  import ToolOptions from './components/ToolOptions.svelte';
  import Icon from './components/Icon.svelte';
  import Notice from './components/Notice.svelte';
  import Inspector from './components/Inspector.svelte';
  import RangeDial from './components/RangeDial.svelte';
  import ReadoutChip from './components/ReadoutChip.svelte';
  import SettingsSheet from './components/SettingsSheet.svelte';
  import SketchCanvas from './components/SketchCanvas.svelte';
  import StatusChips from './components/StatusChips.svelte';
  import SketchesSheet from './components/SketchesSheet.svelte';
  import WelcomeSheet from './components/WelcomeSheet.svelte';
  import HelpSheet from './components/HelpSheet.svelte';
  import ZoomControls from './components/ZoomControls.svelte';
  import ToolRail from './components/ToolRail.svelte';
  import { Editor } from './editor.svelte.ts';
  import { viewport } from './viewport.svelte.ts';
  import { applyEink, cleanScreen, einkDetected } from './eink.ts';
  import { installBack } from './back.ts';
  import { pwa } from './pwa.svelte.ts';
  import type { PathRef } from '@mechsketch/schema';

  const editor = new Editor();
  let settingsOpen = $state(false);
  let sketchesOpen = $state(false);
  let welcomeOpen = $state(false);
  let helpOpen = $state(false);
  /** The sketch list opened from the welcome's "All samples": scrolled to them. */
  let sketchesToSamples = $state(false);
  // The welcome (M8): on a new install (not under browser automation, which every end-to-end
  // test is), and whenever the address ends in #welcome (Settings → Welcome and tips).
  $effect(() => {
    if (editor.ready && editor.firstRun && !navigator.webdriver) welcomeOpen = true;
  });
  $effect(() => {
    // #welcome and #help open those sheets (Settings links to both).
    const check = () => {
      if (location.hash !== '#welcome' && location.hash !== '#help') return;
      const help = location.hash === '#help';
      history.replaceState(null, '', location.pathname + location.search);
      settingsOpen = false;
      if (help && welcomeOpen) closeWelcome(); // seen: the help link is in it
      welcomeOpen = !help;
      helpOpen = help;
    };
    check();
    window.addEventListener('hashchange', check);
    return () => window.removeEventListener('hashchange', check);
  });
  function closeWelcome() {
    welcomeOpen = false;
    editor.firstRun = false;
    if (!editor.prefs.welcomed) {
      editor.prefs.welcomed = true;
      editor.savePrefs();
    }
  }
  let sweepFor = $state<string | null>(null);
  let sweepPreset = $state.raw<{ path: PathRef } | null>(null);

  function openSweep(bodyId: string, preset: { path: PathRef } | null = null) {
    // Reset first so choosing the same part again reopens the dialog.
    sweepFor = null;
    sweepPreset = preset;
    queueMicrotask(() => (sweepFor = bodyId));
  }

  // E Ink profile (plan §13.4): mark the page, follow the screen's own report, and clear the
  // ghosts after big changes (another sketch, a full sheet closing).
  $effect(() => applyEink(editor.eink));
  $effect(() => {
    const mq = matchMedia('(update: slow)');
    const on = () => (editor.einkDetected = einkDetected());
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  });
  const autoClean = () => {
    // Once the sheet has closed: the flash covers what is open when it starts.
    if (editor.eink && editor.prefs.einkClean) void tick().then(() => cleanScreen());
  };
  // The Supernote app's Back closes what is open before it leaves the app.
  $effect(() => installBack(() => editor.back()));
  let shownDoc: string | null = null;
  $effect(() => {
    const id = editor.doc.id;
    if (!editor.ready) return;
    if (shownDoc !== null && shownDoc !== id) autoClean();
    shownDoc = id;
  });
  function closeSheet(which: 'settings' | 'sketches') {
    if (which === 'settings') settingsOpen = false;
    else sketchesOpen = false;
    autoClean();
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
      else void editor.catchUp(); // another window may have saved this sketch meanwhile
    };
    const onHide = () => editor.interrupt();
    // The last changes could not be saved: ask before the page (and they) go.
    const onLeave = (e: BeforeUnloadEvent) => {
      if (editor.saveStatus === 'error') e.preventDefault();
    };
    editor.covered = coveredBy;
    pwa.beforeReload = async () => void (await editor.flush());
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', onHide);
    window.addEventListener('beforeunload', onLeave);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('beforeunload', onLeave);
      void editor.flush();
    };
  });

  /** How much of the canvas the open panels cover at each side now, so "Fit" uses what is left. */
  function coveredBy() {
    const c = document.querySelector('[data-testid="sketch-canvas"]')?.getBoundingClientRect();
    const out = { left: 0, right: 0, top: 0, bottom: 0 };
    if (!c) return out;
    for (const el of document.querySelectorAll(
      '[data-testid="study-panel"], [data-testid="inspector"], [data-testid="drawer"], [data-testid="range-dial"]',
    )) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (r.width > c.width * 0.6) out.bottom = Math.max(out.bottom, c.bottom - r.top);
      else if (r.left - c.left < c.right - r.right) out.left = Math.max(out.left, r.right - c.left);
      else out.right = Math.max(out.right, c.right - r.left);
    }
    return out;
  }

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
  /** A file dropped on the app: a picture is added, a project file opens. */
  function onDragOver(e: DragEvent) {
    if ([...(e.dataTransfer?.items ?? [])].some((i) => i.kind === 'file')) e.preventDefault();
  }
  function onDrop(e: DragEvent) {
    const files = [...(e.dataTransfer?.files ?? [])];
    if (!files.length) return;
    e.preventDefault();
    void editor.addDropped(files);
  }

  /** The last thing used was a pointer: a button it left focused is not one to press with Space. */
  let byPointer = false;
  /** A button reached with the keyboard: Space presses it, as everywhere (WCAG 2.1.1). */
  function onControl(t: EventTarget | null): boolean {
    return !byPointer && t instanceof Element && t.matches('button, a[href], summary, [role="slider"]');
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Tab') byPointer = false;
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
    } else if (mod && k === 'd') {
      // Duplicate the one selected part (the browser's bookmark shortcut otherwise).
      const one = editor.selectedPart();
      if (one) {
        e.preventDefault();
        editor.duplicatePart(one);
      }
    } else if (mod) {
      return;
    } else if (e.key === ' ') {
      if (onControl(e.target)) return;
      editor.router.spaceHeld = true;
      e.preventDefault();
    } else if (e.key === 'Escape') {
      // Leaving a pick can bring its dialog back, which this same key press must not close.
      if (editor.toolName === 'pick') e.preventDefault();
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
    } else if (e.key === '?') {
      helpOpen = true;
    } else if (KEYS[k]) {
      editor.setTool(KEYS[k]);
    }
  }

  function onKeyUp(e: KeyboardEvent) {
    if (e.key === ' ') editor.router.spaceHeld = false;
  }

  const save = $derived.by(() => {
    if (!editor.ready) return { text: 'Opening…', warn: false };
    switch (editor.saveStatus) {
      case 'saved':
        return { text: 'Saved', warn: false };
      case 'pending':
      case 'saving':
        return { text: 'Saving…', warn: false };
      case 'error':
        return { text: `Not saved: ${editor.saveError ?? 'error'}`, warn: true };
      case 'unavailable':
        return { text: 'Not saved: storage unavailable here', warn: true };
    }
  });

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
  onpointerdowncapture={() => (byPointer = true)}
  onkeydown={onKeyDown}
  onkeyup={onKeyUp}
  onblur={() => (editor.router.spaceHeld = false)}
  onpaste={onPaste}
  ondragover={onDragOver}
  ondrop={onDrop}
/>

<div class="shell">
  <header class="top">
    <button class="title" onclick={() => (sketchesOpen = true)} title="All sketches" data-testid="doc-title">
      <!-- Named by what it shows, then where it goes (WCAG 2.5.3, label in name). -->
      <span class="name">{editor.doc.title}<Icon name="chevron" size={14} /></span>
      <span class="sub" class:warn={save.warn}>
        <span data-testid="save-status">{save.text}</span>
        · {editor.doc.units.length}
      </span>
      <span class="visually-hidden">: all sketches</span>
    </button>
    <span class="spacer"></span>
    {#if editor.eink}
      <button
        class="icon"
        onclick={() => void cleanScreen()}
        aria-label="Clean the screen"
        title="Clean the screen: flash black and white to clear E Ink ghosts"
        data-testid="eink-clean-screen"
      >
        <Icon name="refresh" />
      </button>
    {/if}
    {#if viewport.wide}<ZoomControls {editor} flat /><span class="vsep" aria-hidden="true"></span>{/if}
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
      <Icon name="layers" />
    </button>
    <button
      class="icon"
      onclick={() => (settingsOpen = true)}
      aria-label="Settings and export"
      title="Settings and export"
      data-testid="open-settings"
    >
      <Icon name="more" />
    </button>
  </header>

  <div class="body">
    {#if viewport.wide}<div class="rail">
        <ToolRail {editor} onsketches={() => (sketchesOpen = true)} />
      </div>{/if}
    <main
      class="stage"
      class:studying={!!editor.activeStudyId}
      class:dialing={!!editor.rangeDial}
      class:paneled={editor.panel !== null}
    >
      {#if editor.ready}<SketchCanvas {editor} />{/if}
      <div class="topleft">
        <StatusChips {editor} />
        <ReadoutChip {editor} />
      </div>
      <div class="bottom">
        {#if !viewport.wide}
          {#if editor.selection.size === 0}<div class="zoomrow"><ZoomControls {editor} /></div>{/if}
          <!-- Phones: the details sit above the tool card, so the tool's options stay in reach. -->
          <div class="sheetslot"><Inspector {editor} onsweep={openSweep} /></div>
        {/if}
        <div class="toolcard"><ToolOptions {editor} /></div>
      </div>
      {#if viewport.wide}<div class="inspector"><Inspector {editor} onsweep={openSweep} /></div>{/if}
      <div class="drawer"><Drawer {editor} /></div>
      <div class="study"><StudyPanel {editor} /></div>
      <div class="range-dial"><RangeDial {editor} /></div>
      {#if stepWarning}
        <div class="step-warning" role="status" data-testid="canvas-step-warning">⚠ {stepWarning}</div>
      {/if}
      <ContextMenu {editor} onsweep={openSweep} />
      {#if editor.notice && !sketchesOpen && !settingsOpen}<div class="notice"><Notice {editor} /></div>{/if}
    </main>
  </div>

  {#if !viewport.wide}<div class="bar">
      <ToolRail {editor} onsketches={() => (sketchesOpen = true)} />
    </div>{/if}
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
<SettingsSheet {editor} open={settingsOpen} onclose={() => closeSheet('settings')} />
<SketchesSheet
  {editor}
  open={sketchesOpen}
  toSamples={sketchesToSamples}
  onclose={() => {
    sketchesToSamples = false;
    closeSheet('sketches');
  }}
/>
<HelpSheet open={helpOpen} onclose={() => (helpOpen = false)} />
<WelcomeSheet
  {editor}
  open={welcomeOpen}
  onclose={closeWelcome}
  onsamples={() => {
    closeWelcome();
    sketchesToSamples = true;
    sketchesOpen = true;
  }}
/>

<style>
  .shell {
    display: grid;
    grid-template-rows: auto 1fr auto;
    /* No row may push the page wider than the screen (a long title truncates instead). */
    grid-template-columns: minmax(0, 1fr);
    height: 100%;
    padding-top: env(safe-area-inset-top);
    background: var(--paper);
  }
  .top {
    display: flex;
    align-items: center;
    gap: 2px;
    height: var(--bar-h);
    padding: 0 6px 0 8px;
    background: var(--sheet);
    border-bottom: 1px solid var(--rule);
  }
  .title {
    flex: 0 1 auto;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    min-width: 0;
    max-width: 60vw;
    padding: 0 8px;
    border-color: transparent;
    background: transparent;
    text-align: left;
  }
  .title .name {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--text-md);
    font-weight: 650;
  }
  .title .sub {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
    color: var(--ink-3);
  }
  .title .sub.warn {
    color: var(--warn);
    font-weight: 600;
  }
  .spacer {
    flex: 1;
  }
  .vsep {
    width: 1px;
    height: 24px;
    margin: 0 6px;
    background: var(--rule);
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
  }
  .icon.on {
    background: var(--paper-sunk);
  }
  .body {
    position: relative;
    display: flex;
    min-height: 0;
  }
  .rail {
    flex: none;
    display: flex;
    align-items: center;
    padding: 8px 0 8px 8px;
    z-index: 2;
    /* A very short screen scrolls the tools rather than cutting them off. */
    max-height: 100%;
    overflow-y: auto;
  }
  .stage {
    position: relative;
    flex: 1;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }
  .topleft {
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
  .bottom {
    position: absolute;
    left: 8px;
    right: 8px;
    bottom: 8px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    pointer-events: none;
  }
  .zoomrow {
    align-self: flex-end;
  }
  .toolcard {
    max-width: 100%;
  }
  .sheetslot {
    width: 100%;
    pointer-events: auto;
  }
  .sheetslot:empty {
    display: none;
  }
  .bar {
    padding: 4px 8px calc(8px + env(safe-area-inset-bottom));
    background: var(--paper);
  }
  .drawer {
    position: absolute;
    top: 8px;
    right: 8px;
    bottom: 8px;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    pointer-events: none;
    z-index: 3;
  }
  .drawer > :global(*) {
    pointer-events: auto;
  }
  .study {
    position: absolute;
    left: 8px;
    bottom: 8px;
    z-index: 3;
  }
  .inspector,
  .range-dial {
    position: absolute;
    right: 8px;
    bottom: 8px;
    z-index: 4;
  }
  /* The range dial takes the inspector's and the motion panel's place while it is open. */
  .dialing .inspector,
  .dialing .study {
    display: none;
  }
  /* Phones: sheets take the bottom; the tool card waits under them. */
  @media (max-width: 719px) {
    .range-dial {
      left: 8px;
    }
    .study {
      right: 8px;
    }
    .studying .bottom,
    .dialing .bottom {
      display: none;
    }
    /* The panel opened from the header goes over the details. */
    .drawer {
      z-index: 5;
    }
  }
  /* Wide screens: the details float as a docked panel on the right, full height. */
  @media (min-width: 720px) {
    /* The tool card stays usable beside the motion panel (420 px at the left), not under it. */
    .studying .bottom {
      left: 440px;
    }
    .inspector {
      top: 8px;
      display: flex;
      flex-direction: column;
      justify-content: flex-start;
      pointer-events: none;
    }
    .inspector > :global(*) {
      pointer-events: auto;
    }
    /* With the panel open, the details dock beside it. */
    .paneled .inspector,
    .paneled .range-dial {
      right: 356px;
    }
  }
  .notice {
    position: absolute;
    top: 52px;
    left: 50%;
    transform: translateX(-50%);
    width: min(520px, calc(100% - 16px));
    border-radius: var(--radius);
    box-shadow: var(--shadow-2);
    z-index: 6;
  }
  .step-warning {
    position: absolute;
    top: 8px;
    right: 8px;
    max-width: min(60%, 360px);
    padding: 6px 12px;
    border-radius: 999px;
    background: var(--warn-bg);
    color: var(--warn);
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
