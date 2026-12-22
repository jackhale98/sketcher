import { describe, expect, it } from 'vitest';
import type { PointerSample } from '@mechsketch/app-core';
import { inkSyncer, installNativeInk, strokeSamples, type NativeBridge } from '../src/lib/native-ink.ts';

/** Android wrapper bridge (ADR-010): native strokes go through the ordinary input router. */

type G = { __sketcherHit?: (x: number, y: number) => boolean; __sketcherInk?: (s: unknown) => void };

function setup(active = true) {
  const calls: string[] = [];
  const done: number[] = [];
  const moves: PointerSample[][] = [];
  const bridge: NativeBridge = { setInk: () => {}, inkDone: (id) => done.push(id) };
  const inside = { id: 'canvas' };
  const host = {
    getBoundingClientRect: () => ({ left: 10, top: 50 }),
    contains: (el: unknown) => el === inside,
  } as unknown as HTMLElement;
  const router = {
    down: (p: PointerSample) => calls.push(`down ${p.x},${p.y} ${p.kind}`),
    move: (p: PointerSample, c?: PointerSample[]) => {
      calls.push('move');
      moves.push(c ?? [p]);
    },
    up: (p: PointerSample) => calls.push(`up ${p.x},${p.y}`),
    notePen: (_t: number, held: boolean) => calls.push(`pen ${held ? 'held' : 'up'}`),
  };
  const remove = installNativeInk({
    bridge,
    host,
    router,
    active: () => active,
    dpr: () => 2,
    now: () => 5000,
    shown: (f) => f(),
    hitTest: (x, y) => (x >= 10 && y >= 50 ? (inside as unknown as Element) : null),
  });
  return { calls, done, moves, remove, g: globalThis as G };
}

describe('native ink bridge', () => {
  it('converts device px to canvas CSS px and the page clock', () => {
    const s = strokeSamples(
      {
        id: 3,
        samples: [
          [40, 120, 100, 0.2],
          [60, 140, 110, 0],
        ],
      },
      { left: 10, top: 50, dpr: 2, now: 5000 },
    );
    expect(s.map((p) => [p.x, p.y, p.t, p.pressure, p.kind])).toEqual([
      [10, 10, 4990, 0.2, 'pen'],
      [20, 20, 5000, 0.5, 'pen'],
    ]);
  });

  it('a stroke is one down, the moves and one up, then the wrapper is told it is drawn', () => {
    const t = setup();
    t.g.__sketcherInk!(
      JSON.stringify({
        id: 7,
        samples: [
          [40, 120, 0, 0.3],
          [50, 130, 5, 0.3],
          [60, 140, 9, 0.3],
        ],
      }),
    );
    expect(t.calls).toEqual(['down 10,10 pen', 'move', 'up 20,20']);
    expect(t.moves[0]!.map((p) => p.x)).toEqual([15, 20]);
    expect(t.done).toEqual([7]);
    t.remove();
    expect(t.g.__sketcherInk).toBeUndefined();
  });

  it('a stroke that could not be drawn is still taken off the wrapper', () => {
    const t = setup();
    expect(() => t.g.__sketcherInk!({ id: 8, samples: null })).toThrow();
    expect(t.done).toEqual([8]);
    t.remove();
  });

  it('pen-down is native only on the drawing with the pen tool and native ink on', () => {
    const on = setup(true);
    expect(on.g.__sketcherHit!(40, 120)).toBe(true);
    expect(on.g.__sketcherHit!(4, 4)).toBe(false); // a toolbar: the WebView gets the events
    on.remove();
    const off = setup(false);
    expect(off.g.__sketcherHit!(40, 120)).toBe(false);
    // Every pen-down is reported, so the hand resting meanwhile is not taken for a finger; one
    // the WebView gets is not held, or fingers would be ignored until the hold runs out.
    expect(on.calls).toEqual(['pen held', 'pen held', 'pen up']);
    expect(off.calls).toEqual(['pen held', 'pen up']);
    off.remove();
  });

  it('tells the wrapper the mode and drawing area only when they change', () => {
    const sent: unknown[][] = [];
    const sync = inkSyncer({ setInk: (...a) => sent.push(a), inkDone: () => {} });
    const r = { left: 72.4, top: 48, right: 1200, bottom: 760 } as DOMRectReadOnly;
    sync('firmware', 2, r);
    sync('firmware', 2, r);
    sync('off', 2, r);
    expect(sent).toEqual([
      ['firmware', 2, 72, 48, 1200, 760],
      ['off', 2, 72, 48, 1200, 760],
    ]);
  });
});
