import { afterEach, describe, expect, it } from 'vitest';
import { applyEink, einkDetected, einkOn } from '../src/lib/eink.ts';

/** E Ink display profile (plan §13.4): when it is on. The look itself is checked end to end. */

type G = { matchMedia?: (q: string) => { matches: boolean }; SketcherNative?: unknown };
const g = globalThis as G;

afterEach(() => {
  delete g.matchMedia;
  delete g.SketcherNative;
});

describe('E Ink mode', () => {
  it('Automatic follows the screen; On and Off override it', () => {
    expect(einkOn('auto', true)).toBe(true);
    expect(einkOn('auto', false)).toBe(false);
    expect(einkOn('on', false)).toBe(true);
    expect(einkOn('off', true)).toBe(false);
  });

  it('is detected in the Supernote app and on a screen that reports slow updates', () => {
    expect(einkDetected()).toBe(false);
    g.matchMedia = (q) => ({ matches: q === '(update: slow)' });
    expect(einkDetected()).toBe(true);
    g.matchMedia = () => ({ matches: false });
    expect(einkDetected()).toBe(false);
    g.SketcherNative = { setInk() {}, inkDone() {}, stats: () => '' };
    expect(einkDetected()).toBe(true);
  });

  it('a browser without the media query counts as not E Ink', () => {
    g.matchMedia = () => {
      throw new Error('unsupported');
    };
    expect(einkDetected()).toBe(false);
  });

  it('marks and unmarks the page', () => {
    const attrs = new Set<string>();
    const root = {
      setAttribute: (n: string) => attrs.add(n),
      removeAttribute: (n: string) => attrs.delete(n),
    } as unknown as HTMLElement;
    applyEink(true, root);
    expect(attrs.has('data-eink')).toBe(true);
    applyEink(false, root);
    expect(attrs.has('data-eink')).toBe(false);
  });
});
