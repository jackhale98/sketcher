import { readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

/**
 * The update notice (plan §17.4: prompt, never auto-reload). A real update needs a new service
 * worker, and Playwright cannot intercept the browser's own check for one, so this test serves the
 * built app from a server of its own that can "publish" a new build (the same service worker with
 * one more line). The shared preview server is left alone.
 */

const DIST = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

let server: Server;
let origin = '';
let newBuild = false;

test.beforeAll(async () => {
  server = createServer((req, res) => {
    const path = normalize(decodeURIComponent((req.url ?? '/').split('?')[0]!)).replace(/^(\.\.[/\\])+/, '');
    let file = join(DIST, path);
    if (!file.startsWith(DIST) || !statSync(file, { throwIfNoEntry: false })?.isFile())
      file = join(DIST, 'index.html');
    let body = readFileSync(file);
    if (newBuild && file.endsWith('sw.js'))
      body = Buffer.concat([body, Buffer.from('\n// the next build\n')]);
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(body);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const a = server.address();
  origin = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
});
test.afterAll(() => new Promise<void>((r) => server.close(() => r())));

/** Opens the app, then "publishes" a new build and checks for it: the notice appears. */
async function newBuildArrives(page: Page) {
  newBuild = false;
  await page.goto(`${origin}/`);
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  newBuild = true;
  await page.getByTestId('open-settings').click();
  await page.getByTestId('check-update').click();
  await page.getByRole('button', { name: 'Close' }).click();
  const toast = page.getByTestId('update-toast');
  await expect(toast).toBeVisible({ timeout: 15_000 });
  return toast;
}

test('a new build shows a roomy notice at the top, clear of the tool bar; Later hides it', async ({
  page,
}, info) => {
  const toast = await newBuildArrives(page);
  await expect(toast).toContainText('Update ready.');
  // Roomy: both buttons at least a touch target, nothing clipped, clear of the tool bar.
  const view = page.viewportSize()!;
  const box = (await toast.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width);
  for (const id of ['update-later', 'update-reload']) {
    const b = (await page.getByTestId(id).boundingBox())!;
    expect(b.height, id).toBeGreaterThanOrEqual(44);
    expect(b.width, id).toBeGreaterThanOrEqual(80);
    expect(b.x + b.width, id).toBeLessThanOrEqual(box.x + box.width);
  }
  const bar = (await page.locator('[aria-label="Tools"]:visible').first().boundingBox())!;
  const overlaps =
    box.x < bar.x + bar.width &&
    bar.x < box.x + box.width &&
    box.y < bar.y + bar.height &&
    bar.y < box.y + box.height;
  expect(overlaps).toBe(false);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-update-notice.png` });
  await page.getByTestId('update-later').click();
  await expect(toast).toBeHidden();
});

test('Reload in the notice starts the new build', async ({ page }) => {
  const toast = await newBuildArrives(page);
  await page.getByTestId('update-reload').click();
  await page.waitForEvent('load');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await expect(toast).toBeHidden();
  expect(await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting)).toBe(
    false,
  );
});
