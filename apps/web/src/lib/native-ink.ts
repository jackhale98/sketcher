/**
 * Native ink bridge for the Android wrapper (ADR-010, option 2). The wrapper draws the pen
 * stroke on its own surface, so ink shows without the browser's delay, and hands each finished
 * stroke here. The stroke then goes through the same input router as a browser pen stroke, so
 * commands, undo and the stored ink are identical. Nothing here runs in a plain browser.
 *
 * The wrapper exposes `window.SketcherNative`; this module exposes two functions to it:
 * - `__sketcherHit(x, y)`: whether a pen-down at that point (device px in the WebView) lands on
 *   the drawing with native ink on. If not, the wrapper hands the events to the WebView instead.
 * - `__sketcherInk(json)`: a finished stroke, `{ id, samples: [x, y, t, pressure][] }`.
 *
 * (`__sketcherBack()`, for the device's Back, is in back.ts.)
 */
import type { PointerSample } from '@mechsketch/app-core';

/** Who draws the pen stroke while it is being drawn: Supernote's firmware pen overlay, the
 *  wrapper's own view, or the browser as usual. */
export type NativeInkMode = 'firmware' | 'app' | 'off';

export const NATIVE_INK_LABELS: Record<NativeInkMode, string> = {
  firmware: 'Supernote pen (firmware)',
  app: 'Wrapper draws',
  off: 'Browser draws',
};

export interface NativeBridge {
  /** Mode, ink width and the drawing's area (CSS px in the WebView) for the wrapper. */
  setInk(
    mode: NativeInkMode,
    widthCssPx: number,
    left: number,
    top: number,
    right: number,
    bottom: number,
  ): void;
  /** The web drawing now shows stroke `id`: the wrapper can drop its own copy. */
  inkDone(id: number): void;
}

export interface NativeStroke {
  id: number;
  /** Device px relative to the WebView, event time (ms, any clock), pressure 0–1. */
  samples: [number, number, number, number][];
}

interface Router {
  down(p: PointerSample): void;
  move(p: PointerSample, coalesced?: PointerSample[]): void;
  up(p: PointerSample): void;
  /** The pen is down (held) or up, drawn by the wrapper: for palm rejection. */
  notePen(t: number, held: boolean): void;
}

export interface NativeInkOptions {
  bridge: NativeBridge;
  host: HTMLElement;
  router: Router;
  /** Pen tool chosen and a native ink mode on. */
  active: () => boolean;
  dpr?: () => number;
  now?: () => number;
  /** Runs `f` once the drawing on screen shows what was just drawn. */
  shown: (f: () => void) => void;
  hitTest?: (x: number, y: number) => Element | null;
}

/** Pointer ids for native strokes: clear of the browser's own ids. */
const ID_BASE = 1_000_000;

type Hooks = {
  SketcherNative?: NativeBridge;
  __sketcherHit?: (x: number, y: number) => boolean;
  __sketcherInk?: (stroke: NativeStroke | string) => void;
};

export function nativeBridge(): NativeBridge | null {
  return (globalThis as Hooks).SketcherNative ?? null;
}

/** Converts a native stroke into router samples (canvas CSS px, page clock). */
export function strokeSamples(
  s: NativeStroke,
  o: { left: number; top: number; dpr: number; now: number },
): PointerSample[] {
  const last = s.samples[s.samples.length - 1];
  if (!last) return [];
  const shift = o.now - last[2];
  return s.samples.map(([x, y, t, p]) => ({
    id: ID_BASE + s.id,
    kind: 'pen',
    x: x / o.dpr - o.left,
    y: y / o.dpr - o.top,
    t: t + shift,
    pressure: p > 0 ? p : 0.5,
    button: 0,
  }));
}

/** Installs the hooks; returns a function that removes them. */
export function installNativeInk(o: NativeInkOptions): () => void {
  const g = globalThis as Hooks;
  const dpr = o.dpr ?? (() => globalThis.devicePixelRatio || 1);
  const now = o.now ?? (() => performance.now());
  const hitTest = o.hitTest ?? ((x, y) => document.elementFromPoint(x, y));

  g.__sketcherHit = (x, y) => {
    // The wrapper asks at every pen-down: the hand resting meanwhile is not a pan.
    o.router.notePen(now(), true);
    const el = o.active() ? hitTest(x / dpr(), y / dpr()) : null;
    const native = !!el && o.host.contains(el);
    // A toolbar or panel gets the pen itself, and the drawing never hears it lift.
    if (!native) o.router.notePen(now(), false);
    return native;
  };
  g.__sketcherInk = (raw) => {
    const s: NativeStroke = typeof raw === 'string' ? JSON.parse(raw) : raw;
    try {
      const r = o.host.getBoundingClientRect();
      const samples = strokeSamples(s, { left: r.left, top: r.top, dpr: dpr(), now: now() });
      const first = samples[0];
      const end = samples[samples.length - 1];
      if (first && end) {
        o.router.down(first);
        const rest = samples.slice(1);
        if (rest.length) o.router.move(end, rest);
        o.router.up(end);
      }
    } finally {
      // Even if drawing it failed: the wrapper's copy must not stay as ink that is not in the sketch.
      o.shown(() => o.bridge.inkDone(s.id));
    }
  };
  return () => {
    delete g.__sketcherHit;
    delete g.__sketcherInk;
  };
}

/** Tells the wrapper the mode, width and drawing area, only when they change. */
export function inkSyncer(
  bridge: NativeBridge,
): (mode: NativeInkMode, width: number, r: DOMRectReadOnly) => void {
  let last = '';
  return (mode, width, r) => {
    const box = [r.left, r.top, r.right, r.bottom].map((v) => Math.round(v));
    const key = `${mode} ${width} ${box.join(' ')}`;
    if (key === last) return;
    last = key;
    bridge.setInk(mode, width, box[0]!, box[1]!, box[2]!, box[3]!);
  };
}
