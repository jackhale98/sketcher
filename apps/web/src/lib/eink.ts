/**
 * E Ink display profile (plan §13.4, M7). E Ink panels refresh slowly, show greys poorly (and not
 * at all in their fast two-level mode), and keep faint ghosts of what was shown before. The
 * profile therefore draws in pure black on white, turns shadows into crisp outlines, drops
 * animation, steps motion instead of playing it, redraws the drawing at most every 100 ms, and
 * can flash the screen black then white to clear the ghosts after big changes.
 *
 * It switches itself on in the Supernote app (the Android wrapper, ADR-010) and on browsers that
 * report a slow-updating screen (`@media (update: slow)`); a setting overrides either way.
 */
import { nativeBridge } from './native-ink.ts';

export type EinkPref = 'auto' | 'on' | 'off';

export const EINK_LABELS: Record<EinkPref, string> = {
  auto: 'Automatic',
  on: 'On',
  off: 'Off',
};

/** Shortest gap between two redraws of the drawing on E Ink. */
export const EINK_FRAME_MS = 100;

/** What "Automatic" picks: the Supernote app, or a screen that says it updates slowly. */
export function einkDetected(): boolean {
  if (nativeBridge()) return true;
  try {
    return typeof matchMedia === 'function' && matchMedia('(update: slow)').matches;
  } catch {
    return false;
  }
}

export function einkOn(pref: EinkPref, detected: boolean): boolean {
  return pref === 'on' || (pref === 'auto' && detected);
}

/** Marks the page so the E Ink tokens and rules in app.css apply. */
export function applyEink(on: boolean, root: HTMLElement = document.documentElement): void {
  if (on) root.setAttribute('data-eink', '');
  else root.removeAttribute('data-eink');
}

let cleaning: Promise<void> | null = null;

/**
 * Clears E Ink ghosting the way readers do on a page turn: the whole screen goes black, then
 * white, then back to the page, so every pixel is driven fully to each end. Each colour is held
 * long enough for a slow panel to show it. Calls during a flash join it. An open sheet is above
 * everything in the page, so the flash goes inside it to cover it too.
 */
export function cleanScreen(holdMs = 160): Promise<void> {
  if (cleaning) return cleaning;
  const el = document.createElement('div');
  el.setAttribute('data-testid', 'eink-clean');
  el.setAttribute('aria-hidden', 'true');
  el.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#000;pointer-events:none';
  ([...document.querySelectorAll('dialog:modal')].at(-1) ?? document.body).appendChild(el);
  const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  cleaning = (async () => {
    try {
      await wait(holdMs);
      el.style.background = '#fff';
      await wait(holdMs);
    } finally {
      el.remove();
      cleaning = null;
    }
  })();
  return cleaning;
}
