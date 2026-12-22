import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';

export type Kind = 'pen' | 'touch' | 'mouse';

/** Dispatch a pointer gesture on the sketch canvas at CSS-pixel points relative to its top-left. */
export async function gesture(
  page: Page,
  points: [number, number][],
  opts: {
    kind?: Kind;
    id?: number;
    pressure?: number;
    alt?: boolean;
    shift?: boolean;
    upType?: 'pointerup' | 'pointercancel';
  } = {},
): Promise<void> {
  await page.evaluate(
    ({ points, kind, id, pressure, alt, shift, upType }) => {
      const el = document.querySelector('[data-testid="sketch-canvas"]') as HTMLElement;
      const r = el.getBoundingClientRect();
      const fire = (type: string, [x, y]: [number, number], buttons: number) =>
        el.dispatchEvent(
          new PointerEvent(type, {
            pointerId: id,
            pointerType: kind,
            isPrimary: true,
            clientX: r.left + x,
            clientY: r.top + y,
            pressure: type === 'pointerup' ? 0 : pressure,
            button: type === 'pointermove' ? -1 : 0,
            buttons,
            altKey: alt,
            shiftKey: shift,
            bubbles: true,
            cancelable: true,
          }),
        );
      fire('pointerdown', points[0]!, 1);
      for (const p of points.slice(1)) fire('pointermove', p, 1);
      fire(upType, points[points.length - 1]!, 0);
    },
    {
      points,
      kind: opts.kind ?? 'pen',
      id: opts.id ?? 11,
      pressure: opts.pressure ?? 0.5,
      alt: opts.alt ?? false,
      shift: opts.shift ?? false,
      upType: opts.upType ?? 'pointerup',
    },
  );
}

export function line(a: [number, number], b: [number, number], n = 12): [number, number][] {
  return Array.from({ length: n + 1 }, (_, i) => [
    a[0] + ((b[0] - a[0]) * i) / n,
    a[1] + ((b[1] - a[1]) * i) / n,
  ]);
}

/** Tools behind a slot of the phone's bottom bar (design pass); wide screens show every tool. */
const TOOL_GROUP: Record<string, string> = {
  line: 'shapes',
  circle: 'shapes',
  arc: 'shapes',
  erase: 'more',
  suggest: 'more',
  calibrate: 'more',
};

export async function tool(page: Page, name: string): Promise<void> {
  const t = page.locator(`[data-tool="${name}"]`);
  if (!(await t.isVisible()) && TOOL_GROUP[name])
    await page.locator(`[data-group="${TOOL_GROUP[name]}"]`).click();
  await t.click();
}

/** Opens the phone's More menu when needed, then clicks the item (Set origin, All sketches). */
export async function moreItem(page: Page, testId: string): Promise<void> {
  const t = page.getByTestId(testId);
  if (!(await t.isVisible())) await page.locator('[data-group="more"]').click();
  await t.click();
}

const JOINT_FAMILY: Record<string, string> = {
  pin: 'pin',
  weld: 'pin',
  ground: 'ground',
  slider: 'slide',
  slot: 'slide',
  curved: 'slide',
  cam: 'cam',
  gear: 'drive',
  belt: 'drive',
  crossed: 'drive',
  rack: 'drive',
  rope: 'rope',
};

/** Choose a kind of joint (the Joint tool must be on): family in the picker, then the variant. */
export async function jointMode(page: Page, mode: string): Promise<void> {
  const variant = page.locator(`[data-joint-mode="${mode}"]`);
  if (await variant.isVisible()) {
    await variant.click();
    return;
  }
  await page.getByTestId('joint-family').click();
  await page.locator(`[data-joint-family="${JOINT_FAMILY[mode]}"]`).click();
  if (await variant.isVisible()) await variant.click();
}

export async function canvasSize(page: Page): Promise<{ w: number; h: number }> {
  const b = (await page.getByTestId('sketch-canvas').boundingBox())!;
  return { w: b.width, h: b.height };
}

/** The current document as saved in IndexedDB (after waiting for autosave). */
export async function savedDoc(page: Page): Promise<{
  scale: { status: string; nominalMetresPerCssPx: number };
  sketch: { strokes: { samples: number[]; pointerType?: string }[]; primitives: { kind: string }[] };
  units: { length: string };
  title: string;
} | null> {
  await page
    .getByTestId('save-status')
    .filter({ hasText: /^Saved$/ })
    .waitFor({ timeout: 10_000 });
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('mechsketch');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(['meta', 'documents'], 'readonly');
          const m = tx.objectStore('meta').get('currentDocId');
          m.onsuccess = () => {
            const id = (m.result as { value?: string } | undefined)?.value;
            if (!id) return resolve(null);
            const d = tx.objectStore('documents').get(id);
            d.onsuccess = () => {
              resolve(((d.result as { doc?: unknown } | undefined)?.doc ?? null) as never);
              db.close();
            };
          };
        };
      }),
  );
}

/** Spoil the stored current sketch: `damaged` (its sketch is not one) or `newer` (a future format). */
export async function corruptSavedDoc(page: Page, how: 'damaged' | 'newer' = 'damaged'): Promise<void> {
  await page.evaluate(
    (how) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('mechsketch');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(['meta', 'documents'], 'readwrite');
          const m = tx.objectStore('meta').get('currentDocId');
          m.onsuccess = () => {
            const id = (m.result as { value: string }).value;
            const store = tx.objectStore('documents');
            const g = store.get(id);
            g.onsuccess = () => {
              const row = g.result as { doc: Record<string, unknown> };
              row.doc =
                how === 'newer' ? { ...row.doc, schemaVersion: 99 } : { ...row.doc, sketch: 'broken' };
              store.put(row);
            };
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
        };
      }),
    how,
  );
}

export const tap = (page: Page, x: number, y: number, o: { shift?: boolean } = {}) =>
  gesture(
    page,
    [
      [x, y],
      [x, y],
    ],
    { kind: 'mouse', id: 1, ...o },
  );

/** Phones: expand the inspector bottom sheet (collapsed by default). No-op on wider screens. */
export async function details(page: Page): Promise<void> {
  const t = page.getByTestId('inspector-toggle');
  await t.waitFor({ state: 'attached', timeout: 5_000 }).catch(() => undefined);
  if ((await t.isVisible()) && (await t.getAttribute('aria-expanded')) === 'false') await t.click();
  // Wide screens: the details can be folded (Make part folds them).
  const f = page.getByTestId('inspector-fold');
  if ((await f.isVisible()) && (await f.getAttribute('aria-expanded')) === 'false') await f.click();
}

/**
 * Get ready to go offline: the service worker installed, and this page under its control (one
 * online reload). WebKit will not reload offline a page its service worker did not load.
 */
export async function primeOffline(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, undefined, { timeout: 15_000 });
}

/**
 * The built app on a server of the test's own. Stopping it is being offline as every browser
 * sees it: nothing answers, so only what the service worker kept can load. (WebKit under
 * Playwright can do neither of the usual ways: its offline switch crashes the reload, and a
 * reload with requests refused by routing is blocked before the service worker is asked.)
 */
export async function serveApp(): Promise<{ url: string; stop: () => Promise<void> }> {
  const dist = fileURLToPath(new URL('../dist/', import.meta.url));
  const types: Record<string, string> = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.webmanifest': 'application/manifest+json',
    '.wasm': 'application/wasm',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
  };
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
    const file = normalize(join(dist, path.endsWith('/') ? `${path}index.html` : path));
    readFile(file)
      .then((body) => {
        if (!file.startsWith(dist)) throw new Error('outside the app');
        res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' });
        res.end(body);
      })
      .catch(() => res.writeHead(404).end());
  });
  await new Promise<void>((done) => server.listen(0, 'localhost', done));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://localhost:${port}/`,
    stop: () =>
      new Promise((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}
