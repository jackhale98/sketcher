import { expect, test } from '@playwright/test';
import { gesture, line, savedDoc, tool } from './helpers';

/** Android wrapper bridge (ADR-010), with a stand-in for the wrapper's `SketcherNative`. */

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { SketcherNative: unknown; __inkCalls: unknown[][]; __inkDone: number[] };
    w.__inkCalls = [];
    w.__inkDone = [];
    w.SketcherNative = {
      setInk: (...a: unknown[]) => w.__inkCalls.push(a),
      inkDone: (id: number) => w.__inkDone.push(id),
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
  // The spike's long diagnostic lines are gone (owner, 2026-12-16).
  await expect(page.getByTestId('native-ink-stats')).toHaveCount(0);
  await expect(page.getByTestId('input-diag')).toHaveCount(0);
  await select.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-native-ink-settings.png` });
  await select.selectOption('app');
  await expect
    .poll(async () => ((await savedDoc(page)) as unknown as { prefs?: unknown }) !== null)
    .toBe(true);
});

test('a finger pans again soon after the pen tapped a tool', async ({ page }) => {
  await tool(page, 'pen');
  const box = (await page.getByTestId('sketch-canvas').boundingBox())!;
  const axes = () =>
    page.evaluate(() => (document.querySelector('canvas') as HTMLCanvasElement).toDataURL().length);
  const rail = (await page.getByRole('button', { name: 'Select' }).first().boundingBox())!;
  expect(
    await page.evaluate(
      ([x, y]) =>
        (window as unknown as { __sketcherHit: (x: number, y: number) => boolean }).__sketcherHit(
          x! * devicePixelRatio,
          y! * devicePixelRatio,
        ),
      [rail.x + rail.width / 2, rail.y + rail.height / 2],
    ),
  ).toBe(false);
  await page.waitForTimeout(700); // the hand may rest a moment longer; not eight seconds
  const before = await axes();
  const mid: [number, number] = [box.width / 2, box.height / 2];
  await gesture(page, line(mid, [mid[0] + 60, mid[1] + 40]), { kind: 'touch', id: 5 });
  await expect.poll(axes).not.toBe(before);
});

test('the wrapper keeps its copy of a stroke until the drawing shows it', async ({ page }) => {
  await tool(page, 'pen');
  const box = (await page.getByTestId('sketch-canvas').boundingBox())!;
  const seen = await page.evaluate(
    async ([x, y]) => {
      const w = window as unknown as {
        __sketcherInk: (s: unknown) => void;
        SketcherNative: { inkDone: (id: number) => void };
      };
      const c = document.querySelector('canvas') as HTMLCanvasElement;
      const at = (i: number) => {
        const r = c.getBoundingClientRect();
        const k = c.width / r.width;
        const d = c
          .getContext('2d')!
          .getImageData((x! + 40 - r.left) * k - 3, (y! + i * 30 - r.top) * k - 3, 7, 7).data;
        return Math.min(...d.filter((_, j) => j % 4 === 0));
      };
      const out: number[] = [];
      const all = new Promise<void>((done) => {
        w.SketcherNative.inkDone = (id) => {
          out.push(at(id));
          if (id === 4) done();
        };
      });
      // Strokes close together: E Ink mode redraws only so often, and each must wait for its own.
      for (let id = 1; id <= 4; id++) {
        const d = devicePixelRatio;
        w.__sketcherInk({
          id,
          samples: Array.from({ length: 21 }, (_, i) => [(x! + i * 4) * d, (y! + id * 30) * d, i * 8, 0.3]),
        });
        await new Promise((r) => setTimeout(r, 30));
      }
      await all;
      return out;
    },
    [box.x + box.width / 2 - 20, box.y + box.height / 3],
  );
  expect(seen).toHaveLength(4);
  for (const darkest of seen) expect(darkest).toBeLessThan(100);
});

test("the device's Back closes what is open, topmost first, and only then leaves the app", async ({
  page,
}) => {
  const back = () =>
    page.evaluate(() => (window as unknown as { __sketcherBack: () => boolean }).__sketcherBack());
  expect(await back()).toBe(false);
  await page.getByTestId('open-panel').click();
  await expect(page.getByTestId('drawer')).toBeVisible();
  await page.getByTestId('open-settings').click();
  await expect(page.getByTestId('settings')).toBeVisible();
  expect(await back()).toBe(true);
  await expect(page.getByTestId('settings')).toBeHidden();
  await expect(page.getByTestId('drawer')).toBeVisible();
  // The sheet told the app it closed: it opens again.
  await page.getByTestId('open-settings').click();
  await expect(page.getByTestId('settings')).toBeVisible();
  expect(await back()).toBe(true);
  expect(await back()).toBe(true);
  await expect(page.getByTestId('drawer')).toBeHidden();
  expect(await back()).toBe(false);
  await page.getByTestId('doc-title').click();
  await page.getByRole('button', { name: 'Open the sample Quick-return' }).click();
  await expect(page.getByTestId('study-panel')).toBeVisible();
  expect(await back()).toBe(true);
  await expect(page.getByTestId('study-panel')).toBeHidden();
  expect(await back()).toBe(false);
});
