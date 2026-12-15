import { expect, test } from '@playwright/test';
import { gesture, line, tap, tool } from './helpers';

/** Phones: the selection inspector is a bottom sheet, collapsed to one row until expanded. */

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'phone layout only');
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
});

test('collapsed by default with a one-line summary; tap or swipe the handle to expand and collapse', async ({
  page,
}, info) => {
  await tool(page, 'line');
  await gesture(page, line([100, 300], [300, 300]), { kind: 'mouse', id: 1 });
  await tool(page, 'select');
  await tap(page, 200, 300);
  const sheet = page.getByTestId('inspector');
  const toggle = page.getByTestId('inspector-toggle');
  await expect(sheet).toContainText(/L ~\d+\.\d mm/);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('length-input')).toBeHidden();
  const collapsed = (await sheet.boundingBox())!;
  expect(collapsed.height).toBeLessThan(110);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-sheet-collapsed.png` });

  await toggle.click();
  await expect(page.getByTestId('length-input')).toBeVisible();
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-sheet-expanded.png` });

  // Swipe down on the handle collapses; swipe up expands.
  const h = (await toggle.boundingBox())!;
  const swipe = async (dy: number) => {
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2 + dy, { steps: 4 });
    await page.mouse.up();
  };
  await swipe(60);
  await expect(page.getByTestId('length-input')).toBeHidden();
  const h2 = (await toggle.boundingBox())!;
  await page.mouse.move(h2.x + h2.width / 2, h2.y + h2.height / 2);
  await page.mouse.down();
  await page.mouse.move(h2.x + h2.width / 2, h2.y - 60, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId('length-input')).toBeVisible();
  // A new selection starts collapsed, so a tap never covers the drawing.
  await page.keyboard.press('Escape');
  await tap(page, 200, 300);
  await expect(page.getByTestId('length-input')).toBeHidden();
});

test('the whole top row swipes and taps; a double tap on the item opens it', async ({ page }) => {
  await tool(page, 'line');
  await gesture(page, line([100, 300], [300, 300]), { kind: 'mouse', id: 1 });
  await tool(page, 'select');
  await tap(page, 200, 300);
  const title = page.getByTestId('inspector').getByRole('heading');
  const b = (await title.boundingBox())!;
  await page.mouse.move(b.x + 10, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + 10, b.y - 80, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByTestId('length-input')).toBeVisible();
  await title.click(); // a tap on the row collapses it again
  await expect(page.getByTestId('length-input')).toBeHidden();
  await page.keyboard.press('Escape');
  await tap(page, 200, 300);
  await tap(page, 200, 300);
  await expect(page.getByTestId('length-input')).toBeVisible();
});

test('the sheet steps aside while a part is dragged', async ({ page }) => {
  await tool(page, 'line');
  await gesture(page, line([100, 300], [300, 300]), { kind: 'mouse', id: 1 });
  await tool(page, 'select');
  await tap(page, 200, 300);
  await page.getByTestId('quick-make-part').click();
  const sheet = page.getByTestId('inspector');
  await expect(sheet).toBeVisible();
  const c = (await page.getByTestId('sketch-canvas').boundingBox())!;
  await page.mouse.move(c.x + 200, c.y + 300);
  await page.mouse.down();
  await page.mouse.move(c.x + 220, c.y + 380, { steps: 5 });
  await expect(sheet).toBeHidden();
  await page.mouse.up();
  await expect(sheet).toBeVisible();
});
