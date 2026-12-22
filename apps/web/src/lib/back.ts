/**
 * The device's Back in the Android wrapper (ADR-010). The wrapper calls `__sketcherBack()`; true
 * means something open was closed, false that Back is the wrapper's (it leaves the app). Without
 * this, Back with a sheet open would close the whole app. Browsers keep their own Back.
 */
type Hooks = { __sketcherBack?: () => boolean };

/** `closeOther`: closes what is open on the drawing (panels, menus); false when nothing is. */
export function installBack(closeOther: () => boolean): () => void {
  const g = globalThis as Hooks;
  g.__sketcherBack = () => {
    const sheet = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].at(-1);
    if (!sheet) return closeOther();
    // What Escape does: the sheet may refuse, else it closes and tells its owner.
    if (sheet.dispatchEvent(new Event('cancel', { cancelable: true }))) sheet.close();
    return true;
  };
  return () => delete g.__sketcherBack;
}
