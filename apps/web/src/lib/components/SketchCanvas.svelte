<script lang="ts">
  import { partHandles, type PointerKind, type PointerSample } from '@mechsketch/app-core';
  import type { Editor } from '../editor.svelte.ts';
  import {
    drawOverlay,
    drawScene,
    readPalette,
    sizeCanvas,
    type Palette,
  } from '../render/sketch-renderer.ts';
  import { inkSyncer, installNativeInk, nativeBridge } from '../native-ink.ts';
  import { applyEink, EINK_FRAME_MS } from '../eink.ts';

  let { editor }: { editor: Editor } = $props();

  let host: HTMLDivElement;
  let scene: HTMLCanvasElement;
  let overlay: HTMLCanvasElement;
  let dpr = 1;
  let palette: Palette | null = null;
  let sceneDirty = true;
  let overlayDirty = true;
  let pending = false;
  /** When the last redraw ran (E Ink: redraws are at least EINK_FRAME_MS apart). */
  let lastDraw = -Infinity;
  let destroyed = false;
  /** To run once the drawing on screen shows what has changed so far (see `whenShown`). */
  let awaitingDraw: (() => void)[] = [];

  /** Rotate handle of the single selected part, when the select tool is active and nothing is moving. */
  function handles() {
    if (editor.toolName !== 'select' || editor.selection.size !== 1 || editor.activeStudyId) return null;
    const id = [...editor.selection][0]!;
    if (!editor.displayDoc.model.bodies.some((b) => b.id === id && b.id !== editor.doc.model.groundBodyId))
      return null;
    const ctx = { doc: editor.displayDoc, view: editor.view, pivotFor: (b: string) => editor.pivotFor(b) };
    const h = partHandles(ctx, id);
    return h ? { ...h, bodyId: id } : null;
  }

  function request(sceneToo: boolean) {
    if (sceneToo) sceneDirty = true;
    overlayDirty = true;
    if (pending) return;
    pending = true;
    // E Ink: each redraw is a panel refresh, so a drag or pan redraws about ten times a second
    // rather than every frame; the last state is always drawn.
    const wait = editor.eink ? lastDraw + EINK_FRAME_MS - performance.now() : 0;
    if (wait > 0) setTimeout(() => requestAnimationFrame(render), wait);
    else requestAnimationFrame(render);
  }

  /** Runs `f` in the frame after the next redraw, when that redraw is on screen. */
  function whenShown(f: () => void) {
    awaitingDraw.push(f);
    request(true);
  }

  /**
   * How long each redraw of the drawing took, as standard performance measures (DevTools shows them;
   * the performance tests read them, plan §14.4). Old ones are cleared so they cannot pile up.
   */
  let measured = 0;
  function timed(name: string, start: number) {
    try {
      performance.measure(name, { start, end: performance.now() });
      if (++measured > 2000) {
        performance.clearMeasures(name);
        measured = 0;
      }
    } catch {
      // Older browsers without measure options: nothing to record.
    }
  }

  function render() {
    pending = false;
    const shown = awaitingDraw;
    awaitingDraw = [];
    if (shown.length) requestAnimationFrame(() => shown.forEach((f) => f()));
    if (destroyed) return;
    lastDraw = performance.now();
    const v = editor.view;
    if (!v.width || !palette) return;
    if (sceneDirty) {
      sceneDirty = false;
      const ctx = scene.getContext('2d', { alpha: false });
      const t0 = performance.now();
      if (ctx)
        drawScene(ctx, {
          doc: editor.doc,
          display: editor.displayDoc,
          index: editor.index,
          view: v,
          dpr,
          selection: editor.selection,
          hidden: editor.hidden,
          palette,
          eink: editor.eink,
          images: editor.images,
          evaluated: editor.evaluated,
          handles: handles(),
          study: editor.studyResult ? { result: editor.studyResult, index: editor.studyIndex } : null,
          show: editor.prefs.show,
          suggestions:
            editor.toolName === 'suggest'
              ? { list: editor.suggestions, selected: editor.selectedSuggestion }
              : undefined,
        });
      timed('sketch:scene', t0);
    }
    if (overlayDirty) {
      overlayDirty = false;
      const ctx = overlay.getContext('2d', { desynchronized: true });
      const t0 = performance.now();
      if (ctx)
        drawOverlay(ctx, {
          view: v,
          dpr,
          preview: editor.tool.preview,
          snap: editor.tool.snap,
          palette,
          eink: editor.eink,
          units: editor.doc.units,
          doc: editor.doc,
        });
      timed('sketch:overlay', t0);
    }
  }

  // Redraw the scene when the document, view, selection or hidden set change.
  $effect(() => {
    void editor.displayDoc;
    void editor.view;
    void editor.selection;
    void editor.hidden;
    void editor.images;
    void editor.pivots;
    void editor.toolName;
    void editor.studyResult;
    void editor.studyIndex;
    void editor.suggestions;
    void editor.layersTick;
    void editor.selectedSuggestion;
    request(true);
  });
  // Android wrapper (ADR-010): the wrapper shows pen ink quickly and hands strokes in.
  const bridge = nativeBridge();
  const inkMode = () => (editor.toolName === 'pen' ? editor.prefs.nativeInk : 'off');
  $effect(() => {
    if (!bridge) return;
    // Palm rules as they were set for the Supernote: the hand lands there while the pen hovers.
    editor.router.palmSizePx = 32;
    editor.router.pinchNearPen = false;
    return installNativeInk({
      bridge,
      host,
      router: editor.router,
      active: () => inkMode() !== 'off',
      shown: whenShown,
    });
  });
  const syncInk = bridge ? inkSyncer(bridge) : null;
  $effect(() => {
    void editor.view; // the drawing's area changes with the layout
    syncInk?.(inkMode(), editor.prefs.inkWidthPx, host.getBoundingClientRect());
  });
  // E Ink on or off: the page's colours change, so read them again and redraw.
  $effect(() => {
    applyEink(editor.eink);
    palette = readPalette(host);
    request(true);
  });
  // Redraw the overlay on every tool update.
  $effect(() => {
    void editor.overlayTick;
    request(false);
  });

  $effect(() => {
    palette = readPalette(host);
    const ro = new ResizeObserver(([e]) => {
      if (!e) return;
      dpr = window.devicePixelRatio || 1;
      const { width, height } = e.contentRect;
      sizeCanvas(scene, width, height, dpr);
      sizeCanvas(overlay, width, height, dpr);
      editor.resize(width, height);
      request(true);
    });
    ro.observe(host);
    // Non-passive so preventDefault stops the browser's own zoom/scroll.
    host.addEventListener('wheel', onWheel, { passive: false });
    host.addEventListener('touchstart', keepTouch, { passive: false });
    host.addEventListener('touchmove', keepTouch, { passive: false });
    return () => {
      host.removeEventListener('wheel', onWheel);
      host.removeEventListener('touchstart', keepTouch);
      host.removeEventListener('touchmove', keepTouch);
      ro.disconnect();
      destroyed = true;
    };
  });

  /** Desktop right-click opens the context menu. Touch long-press also fires `contextmenu`, so
   *  only a mouse opens it; on touch devices drawing is never interrupted. */
  let lastPointer = 'mouse';
  function onContextMenu(e: MouseEvent) {
    e.preventDefault();
    if (lastPointer !== 'mouse') return;
    const r = host.getBoundingClientRect();
    editor.openMenu(e.clientX - r.left, e.clientY - r.top);
  }

  /**
   * The drawing takes every touch itself. Without this, Safari on iPad keeps some for its own
   * gestures (Scribble handwriting, double-tap and pinch zoom of the page, the text magnifier),
   * and quick pen strokes never arrive, whatever `touch-action` says. Pointer events still come.
   */
  function keepTouch(e: TouchEvent) {
    if (e.cancelable) e.preventDefault();
  }

  /** Finish the field being typed in: the browser leaves it focused, as its handling is prevented. */
  function leaveField() {
    const el = document.activeElement;
    if (el instanceof HTMLElement && el.matches('input, textarea, select')) el.blur();
  }

  function sample(e: PointerEvent, r = host.getBoundingClientRect()): PointerSample {
    lastPointer = e.pointerType;
    return {
      id: e.pointerId,
      kind: (e.pointerType === 'pen' || e.pointerType === 'touch' ? e.pointerType : 'mouse') as PointerKind,
      x: e.clientX - r.left,
      y: e.clientY - r.top,
      t: e.timeStamp,
      pressure: e.pressure,
      button: e.button,
      // Touch "Select more" acts like Shift for the select tool.
      shift: e.shiftKey || (editor.multiSelect && editor.toolName === 'select'),
      alt: e.altKey,
      meta: e.metaKey || e.ctrlKey,
      size: Math.max(e.width || 0, e.height || 0),
    };
  }

  function onDown(e: PointerEvent) {
    if (e.pointerType === 'mouse' && e.button === 2) return;
    leaveField();
    try {
      host.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic events have no capturable pointer */
    }
    editor.router.down(sample(e));
    e.preventDefault();
  }

  function onMove(e: PointerEvent) {
    const list = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    const r = host.getBoundingClientRect();
    editor.router.move(sample(e, r), list.length ? list.map((c) => sample(c, r)) : undefined);
  }

  function onUp(e: PointerEvent) {
    editor.router.up(sample(e));
  }

  function onCancel(e: PointerEvent) {
    editor.router.cancel({ id: e.pointerId, t: sample(e).t });
  }

  function onWheel(e: WheelEvent) {
    e.preventDefault();
    const r = host.getBoundingClientRect();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    // Trackpad pinch arrives as wheel + ctrlKey with small deltas: zoom more per unit.
    const k = e.ctrlKey ? 0.01 : 0.0015;
    editor.zoomBy(Math.exp(-e.deltaY * unit * k), e.clientX - r.left, e.clientY - r.top);
  }

  const cursor = $derived(
    editor.toolName === 'select' ? 'default' : editor.toolName === 'erase' ? 'cell' : 'crosshair',
  );

  // For screen readers: what is drawn, in words (the canvases themselves are hidden from them).
  const TOOL_WORDS: Record<string, string> = { calibrate: 'set scale' };
  const summary = $derived.by(() => {
    const d = editor.doc;
    const n = (k: number, one: string, many = `${one}s`) => (k ? `${k} ${k === 1 ? one : many}` : '');
    const parts = [
      n(d.model.bodies.filter((b) => b.id !== d.model.groundBodyId).length, 'part'),
      n(d.model.joints.length, 'joint'),
      n(d.sketch.strokes.length, 'stroke'),
      n(d.sketch.primitives.length, 'shape'),
      n(d.measurements.length, 'measurement'),
    ].filter(Boolean);
    const tool = TOOL_WORDS[editor.toolName] ?? editor.toolName;
    return `Sketch: ${parts.length ? parts.join(', ') : 'empty'}. Tool: ${tool}.`;
  });
</script>

<div
  class="host"
  bind:this={host}
  style:cursor
  role="application"
  aria-label={summary}
  onpointerdown={onDown}
  onpointermove={onMove}
  onpointerup={onUp}
  onpointercancel={onCancel}
  onlostpointercapture={onCancel}
  oncontextmenu={onContextMenu}
  data-testid="sketch-canvas"
>
  <canvas bind:this={scene} aria-hidden="true"></canvas>
  <canvas bind:this={overlay} aria-hidden="true"></canvas>
</div>

<style>
  .host {
    position: absolute;
    inset: 0;
    overflow: hidden;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
</style>
