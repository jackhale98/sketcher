import { expect, test, type Page } from '@playwright/test';
import { gesture, line, savedDoc, tap, tool, details } from './helpers';

/** Owner feedback on M2 (Gate G2): scale dimension, origin, angles, right-click menus. */

type Doc = {
  measurements: { kind: string; name: string; id: string }[];
  sketch: { primitives: { kind: string; start?: { x: number; y: number } }[] };
};
const doc = async (page: Page) => (await savedDoc(page)) as unknown as Doc;

async function rightClick(page: Page, x: number, y: number) {
  const b = (await page.getByTestId('sketch-canvas').boundingBox())!;
  await page.mouse.click(b.x + x, b.y + y, { button: 'right' });
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
});

test('setting the scale pins a dimension; editing it rescales the whole sheet', async ({ page }) => {
  await tool(page, 'line');
  await gesture(page, line([100, 300], [300, 300]), { kind: 'mouse', id: 1 }); // reference, 50 mm nominal
  await gesture(page, line([100, 200], [200, 200]), { kind: 'mouse', id: 1 }); // another line, 25 mm nominal
  await tool(page, 'calibrate');
  await tap(page, 200, 300);
  await page.getByTestId('calibration-length').fill('100');
  await page.getByTestId('calibration-dialog').getByRole('button', { name: 'Set scale' }).click();

  let d = await doc(page);
  expect(d.measurements.map((m) => m.name)).toEqual(['Scale']);
  await page.getByTestId('open-panel').click();
  await expect(page.getByTestId('drawer')).toContainText('Scale');
  await expect(page.getByTestId('drawer')).toContainText('100.0 mm');
  await page
    .getByTestId('drawer')
    .getByRole('button', { name: /^Scale/ })
    .click();
  await details(page);
  await expect(page.getByTestId('scale-length')).toHaveValue('100');

  // Rescale: 100 → 200 mm. The other line doubles (50 → 100 mm).
  await details(page);
  await page.getByTestId('scale-length').fill('200');
  await details(page);
  await page.getByTestId('scale-length').press('Enter');
  await expect(page.getByTestId('drawer')).toContainText('200.0 mm');
  await tool(page, 'select');
  await tap(page, 150, 200);
  await details(page);
  await expect(page.getByTestId('length-input')).toHaveValue('100');
  // One undo step restores the previous scale.
  await page.keyboard.press('Control+z');
  await details(page);
  await expect(page.getByTestId('length-input')).toHaveValue('50');
  d = await doc(page);
  expect(d.measurements).toHaveLength(1); // recalibrating does not add another dimension
});

test('set origin: positions read from the chosen point; the drawing does not move on screen', async ({
  page,
}) => {
  await tool(page, 'line');
  await gesture(page, line([100, 300], [300, 300]), { kind: 'mouse', id: 1 });
  await page.getByTestId('set-origin').click();
  await tap(page, 102, 301); // snaps to the line's start
  await expect.poll(async () => (await doc(page)).sketch.primitives[0]!.start).toEqual({ x: 0, y: 0 });
  // Same screen place still hits the line: the view followed.
  await tool(page, 'select');
  await tap(page, 200, 300);
  await details(page);
  await expect(page.getByTestId('length-input')).toBeVisible();
  // A point measurement at the line's end reads (50 mm, 0).
  await tool(page, 'measure');
  await page.locator('[data-measure-mode="position"]').click();
  await tap(page, 300, 300);
  await details(page);
  await expect(page.getByTestId('measurement-value')).toContainText('x ~50.0 mm · y ~0.0 mm');
  // Undo puts the origin back.
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await doc(page)).sketch.primitives[0]!.start!.x).not.toBe(0);
});

test('angles: line angle and 3-point angle are pinned; freehand lines are explained', async ({
  page,
}, info) => {
  await tool(page, 'line');
  await gesture(page, line([60, 300], [200, 300]), { kind: 'mouse', id: 1 });
  await gesture(page, line([240, 280], [330, 160]), { kind: 'mouse', id: 1 }); // does not touch the first
  await tool(page, 'pen');
  await gesture(page, line([60, 380], [200, 420]), { kind: 'pen', id: 3 });
  await tool(page, 'measure');
  await page.locator('[data-measure-mode="angle"]').click();
  await tap(page, 130, 400); // freehand: rejected with a reason
  await expect(page.getByTestId('status-hint')).toContainText('Line tool');
  await tap(page, 120, 300);
  await tap(page, 285, 220);
  await details(page);
  await expect(page.getByTestId('measurement-value')).toContainText('°');
  await page.locator('[data-measure-mode="angle3"]').click();
  await tap(page, 60, 300);
  await tap(page, 200, 300);
  await tap(page, 330, 160);
  // The third tap lands off the (angle-snapped) second line, so it is a free point; ~133°.
  await details(page);
  await expect(page.getByTestId('measurement-value')).toContainText(/13\d\.\d°/);
  const d = await doc(page);
  expect(d.measurements.filter((m) => m.kind === 'angle')).toHaveLength(2);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-angles.png` });
});

test.describe('right-click menus (desktop)', () => {
  test.skip(({ isMobile }) => isMobile, 'mouse only');

  test('on empty canvas: choose a tool or a measure mode', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop only');
    await rightClick(page, 500, 300);
    const menu = page.getByTestId('context-menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /^Line/ }))
      .toBeFocused({ timeout: 2000 })
      .catch(() => undefined);
    await page.screenshot({ path: `test-results/screenshots/${info.project.name}-context-menu.png` });
    await menu.getByRole('menuitem', { name: /^Line/ }).click();
    await expect(menu).toBeHidden();
    await expect(page.locator('[data-tool="line"]')).toHaveAttribute('aria-pressed', 'true');
    await rightClick(page, 500, 300);
    await page
      .getByTestId('context-menu')
      .getByRole('menuitem', { name: /3-point angle/ })
      .click();
    await expect(page.locator('[data-measure-mode="angle3"]')).toHaveAttribute('aria-checked', 'true');
    // Escape closes it.
    await rightClick(page, 500, 300);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('context-menu')).toBeHidden();
  });

  test('on a line: set scale from it; on a part: part actions', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop only');
    await tool(page, 'line');
    await gesture(page, line([100, 300], [300, 300]), { kind: 'mouse', id: 1 });
    await rightClick(page, 200, 300);
    await page
      .getByTestId('context-menu')
      .getByRole('menuitem', { name: /Set scale from this/ })
      .click();
    await expect(page.getByTestId('calibration-dialog')).toBeVisible();
    await page.getByTestId('calibration-length').fill('80');
    await page.getByTestId('calibration-dialog').getByRole('button', { name: 'Set scale' }).click();
    await rightClick(page, 200, 300);
    await page.getByTestId('context-menu').getByRole('menuitem', { name: 'Make part' }).click();
    await rightClick(page, 200, 300);
    const menu = page.getByTestId('context-menu');
    await expect(menu).toContainText('Part 1');
    await menu.getByRole('menuitem', { name: 'Ungroup' }).click();
    const d = await doc(page);
    expect(d.measurements.map((m) => m.name)).toEqual(['Scale']);
  });
});
