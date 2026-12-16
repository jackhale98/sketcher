import { expect, test } from '@playwright/test';
import { savedDoc, tool } from './helpers';

/** Android wrapper bridge (ADR-010), with a stand-in for the wrapper's `SketcherNative`. */

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { SketcherNative: unknown; __inkCalls: unknown[][]; __inkDone: number[] };
    w.__inkCalls = [];
    w.__inkDone = [];
    w.SketcherNative = {
      setInk: (...a: unknown[]) => w.__inkCalls.push(a),
      inkDone: (id: number) => w.__inkDone.push(id),
      stats: () => 'Mode: firmware (firmware drawing). Firmware pen: on.',
    };
  });
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
});

test('the wrapper hears the pen mode and area; its strokes become ink with one undo each', async ({
  page,
}) => {
  type W = {
    __inkCalls: [string, number, number, number, number, number][];
    __inkDone: number[];
    __sketcherHit: (x: number, y: number) => boolean;
    __sketcherInk: (s: unknown) => void;
  };
  const last = () => page.evaluate(() => (window as unknown as W).__inkCalls.at(-1));
  await tool(page, 'pen');
  await expect.poll(last).toEqual(expect.arrayContaining(['firmware', 2]));
  const [, , left, top, right, bottom] = (await last())!;
  const box = (await page.getByTestId('sketch-canvas').boundingBox())!;
  expect(right - left).toBeGreaterThan(200);
  expect(bottom - top).toBeGreaterThan(200);
  expect(Math.abs(left - box.x)).toBeLessThan(2);

  // A pen-down on the drawing is the wrapper's; one on the tool bar is the WebView's.
  const dpr = await page.evaluate(() => devicePixelRatio);
  const cx = (left + right) / 2;
  const cy = (top + bottom) / 2;
  expect(
    await page.evaluate(([x, y]) => (window as unknown as W).__sketcherHit(x!, y!), [cx * dpr, cy * dpr]),
  ).toBe(true);
  const rail = (await page.getByRole('button', { name: 'Select' }).first().boundingBox())!;
  const railHit = [(rail.x + rail.width / 2) * dpr, (rail.y + rail.height / 2) * dpr];
  expect(await page.evaluate(([x, y]) => (window as unknown as W).__sketcherHit(x!, y!), railHit)).toBe(
    false,
  );

  await page.evaluate(
    ([x, y, d]) =>
      (window as unknown as W).__sketcherInk({
        id: 1,
        samples: Array.from({ length: 12 }, (_, i) => [
          (x! + i * 8) * d!,
          (y! + i * 3) * d!,
          1000 + i * 8,
          0.3,
        ]),
      }),
    [cx - 40, cy, dpr],
  );
  await expect
    .poll(
      async () =>
        ((await savedDoc(page)) as unknown as { sketch: { strokes: unknown[] } }).sketch.strokes.length,
    )
    .toBe(1);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__inkDone)).toEqual([1]);
  await page.keyboard.press('Control+z');
  await expect
    .poll(
      async () =>
        ((await savedDoc(page)) as unknown as { sketch: { strokes: unknown[] } }).sketch.strokes.length,
    )
    .toBe(0);

  // Another tool: the wrapper stops drawing.
  await tool(page, 'select');
  await expect.poll(async () => (await last())![0]).toBe('off');
  expect(
    await page.evaluate(([x, y]) => (window as unknown as W).__sketcherHit(x!, y!), [cx * dpr, cy * dpr]),
  ).toBe(false);
});

test('settings offer the three pen ink modes only inside the wrapper', async ({ page }, info) => {
  await page
    .getByRole('button', { name: /menu|settings/i })
    .last()
    .click();
  const select = page.getByTestId('native-ink');
  await expect(select).toBeVisible();
  await expect(select.locator('option')).toHaveText([
    'Supernote pen (firmware)',
    'Wrapper draws',
    'Browser draws',
  ]);
  await expect(page.getByTestId('native-ink-stats')).toContainText('Firmware pen: on');
  // What reached the page (for taps that do not act on the device).
  await expect(page.getByTestId('input-diag')).toContainText('Page input:');
  await select.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-native-ink-settings.png` });
  await select.selectOption('app');
  await expect
    .poll(async () => ((await savedDoc(page)) as unknown as { prefs?: unknown }) !== null)
    .toBe(true);
});
