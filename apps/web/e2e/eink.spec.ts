import { expect, test, type Page } from '@playwright/test';
import { details, gesture, jointMode, line, tap, tool } from './helpers';

/**
 * E Ink display profile (plan §13.4, M7): black on white, no animation, motion in steps, readouts
 * when a stroke ends, throttled redraws, and a black-then-white flash that clears ghosting.
 */

async function settings(page: Page) {
  await page.getByTestId('open-settings').click();
  return page.getByTestId('settings');
}

async function einkMode(page: Page, value: 'auto' | 'on' | 'off') {
  const s = await settings(page);
  await s.getByTestId('eink-mode').selectOption(value);
  return s;
}

/**
 * Pixels of the drawing that carry colour (any channel differing from the others by more than a
 * hair), with their bounds in canvas px, so a failure says where they are.
 */
async function colour(page: Page): Promise<{ n: number; box: number[] }> {
  return page.evaluate(() => {
    const c = document.querySelector('canvas')!;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i]!;
      const g = d[i + 1]!;
      const b = d[i + 2]!;
      if (Math.max(r, g, b) - Math.min(r, g, b) <= 6) continue;
      n++;
      const x = (i / 4) % c.width;
      const y = Math.floor(i / 4 / c.width);
      box[0] = Math.min(box[0]!, x);
      box[1] = Math.min(box[1]!, y);
      box[2] = Math.max(box[2]!, x);
      box[3] = Math.max(box[3]!, y);
    }
    return { n, box: n ? box : [] };
  });
}
const colouredPixels = async (page: Page) => (await colour(page)).n;
const NO_COLOUR = { n: 0, box: [] };

/** A crank, coupler and rocker pinned to each other and the ground, with the crank driven. */
async function drivenFourBar(page: Page) {
  await tool(page, 'line');
  await gesture(page, line([100, 300], [100, 240]), { kind: 'mouse', id: 1 });
  await gesture(page, line([100, 240], [230, 200]), { kind: 'mouse', id: 1 });
  await gesture(page, line([230, 200], [260, 300]), { kind: 'mouse', id: 1 });
  for (const [x, y] of [
    [100, 270],
    [165, 220],
    [245, 250],
  ] as const) {
    await tool(page, 'select');
    await page.keyboard.press('Escape');
    await tap(page, x, y);
    await details(page);
    await page.getByTestId('make-part').click();
  }
  await tool(page, 'joint');
  await jointMode(page, 'pin');
  for (const [x, y] of [
    [100, 300],
    [100, 240],
    [230, 200],
    [260, 300],
  ] as const)
    await tap(page, x, y);
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await tap(page, 100, 270);
  await details(page);
  await page
    .getByTestId('part-joints')
    .getByRole('listitem')
    .filter({ hasText: 'Pin to ground' })
    .getByTestId('drive-joint')
    .click();
  await expect(page.getByTestId('study-panel')).toContainText('Motion 1');
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
});

test('E Ink mode: black on white, motion in steps only, and the screen cleans on demand and after a sheet closes', async ({
  page,
}, info) => {
  // Off by default in a desktop browser (no slow-update screen, no Supernote app).
  await expect(page.locator('html')).not.toHaveAttribute('data-eink', '');
  await drivenFourBar(page);
  await expect(page.getByTestId('study-play')).toBeVisible();
  expect(await colouredPixels(page)).toBeGreaterThan(0);

  const s = await einkMode(page, 'on');
  await expect(page.locator('html')).toHaveAttribute('data-eink', '');
  await expect(s.getByTestId('eink-auto-clean')).toBeChecked();
  // Readouts wait for the end of a stroke.
  await expect(s.getByRole('combobox', { name: 'Readout timing' })).toHaveValue('strokeEnd');
  await expect(s.getByRole('combobox', { name: 'Readout timing' })).toBeDisabled();
  await s.getByTestId('eink-mode').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-eink-settings.png` });
  await s.getByTestId('eink-clean-now').click();
  await expect(page.getByTestId('eink-clean')).toHaveCount(1);
  // The flash covers the open sheet too, not just the page around it.
  expect(
    await s.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const flash = document.querySelector<HTMLElement>('[data-testid="eink-clean"]')!;
      flash.style.pointerEvents = 'auto'; // to be found where it is drawn
      const f = flash.getBoundingClientRect();
      return (
        document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === flash &&
        f.width === innerWidth &&
        f.height === innerHeight
      );
    }),
  ).toBe(true);
  await expect(page.getByTestId('eink-clean')).toHaveCount(0);
  // Closing the sheet is a big change: the screen flashes clean by itself.
  await s.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('eink-clean')).toHaveCount(1);
  await expect(page.getByTestId('eink-clean')).toHaveCount(0);

  // The page is white; the drawing has no colour at all (black, white and their edges only).
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(
    'rgb(255, 255, 255)',
  );
  await expect.poll(() => colour(page)).toEqual(NO_COLOUR);

  // Motion: stepped, never played.
  await expect(page.getByTestId('study-play')).toHaveCount(0);
  await page.getByTestId('study-next').click();
  await page.getByTestId('study-next').click();
  await expect(page.getByTestId('study-position')).toContainText('3/');
  await expect.poll(() => colour(page)).toEqual(NO_COLOUR);
  // The larger step buttons still leave the step and its value in view.
  const fit = await page.getByTestId('study-panel').evaluate((el) => ({
    scroll: el.scrollWidth,
    client: el.clientWidth,
    gap:
      el.getBoundingClientRect().right -
      el.querySelector('[data-testid="study-position"]')!.getBoundingClientRect().right,
  }));
  expect(fit.scroll).toBeLessThanOrEqual(fit.client);
  expect(fit.gap).toBeGreaterThanOrEqual(10);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-eink-motion.png` });

  // The header's clean button.
  await page.getByTestId('eink-clean-screen').click();
  await expect(page.getByTestId('eink-clean')).toHaveCount(1);
  await expect(page.getByTestId('eink-clean')).toHaveCount(0);
});

test('E Ink mode is remembered across a reload, and Off brings the colours back', async ({ page }) => {
  await tool(page, 'line');
  await gesture(page, line([80, 200], [260, 160]), { kind: 'mouse', id: 1 });
  let s = await einkMode(page, 'on');
  await s.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-eink', '');
  await page.reload();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
  await expect(page.locator('html')).toHaveAttribute('data-eink', '');
  await expect(page.getByTestId('eink-clean-screen')).toBeVisible();
  s = await einkMode(page, 'off');
  await expect(page.locator('html')).not.toHaveAttribute('data-eink', '');
  await expect(s.getByTestId('eink-auto-clean')).toHaveCount(0);
  await s.getByRole('button', { name: 'Close' }).click();
  // No flash once the mode is off.
  await expect(page.getByTestId('eink-clean')).toHaveCount(0);
  await expect(page.getByTestId('eink-clean-screen')).toHaveCount(0);
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe(
    'rgb(255, 255, 255)',
  );
});
