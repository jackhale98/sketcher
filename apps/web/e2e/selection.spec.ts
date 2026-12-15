import { expect, test, type Page } from '@playwright/test';
import { gesture, line, tap, tool } from './helpers';

/** Owner feedback: CAD-style selection boxes, and a quick Make part on phones. */

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
});

/** Three lines: one inside the box (100..200, 250..350), one crossing it, one far away. */
async function scene(page: Page) {
  await tool(page, 'line');
  await gesture(page, line([120, 300], [180, 300]), { kind: 'mouse', id: 1 });
  await gesture(page, line([60, 330], [300, 330]), { kind: 'mouse', id: 1 });
  await gesture(page, line([120, 420], [180, 460]), { kind: 'mouse', id: 1 });
  await tool(page, 'select');
}

async function dragBox(page: Page, from: [number, number], to: [number, number], shot?: string) {
  const b = (await page.getByTestId('sketch-canvas').boundingBox())!;
  await page.mouse.move(b.x + from[0], b.y + from[1]);
  await page.mouse.down();
  await page.mouse.move(b.x + (from[0] + to[0]) / 2, b.y + (from[1] + to[1]) / 2, { steps: 4 });
  await page.mouse.move(b.x + to[0], b.y + to[1], { steps: 4 });
  if (shot) await page.screenshot({ path: shot });
  await page.mouse.up();
}

test('left to right: a window selects only what it encloses', async ({ page }, info) => {
  await scene(page);
  await dragBox(page, [100, 250], [200, 350], `test-results/screenshots/${info.project.name}-window.png`);
  await expect(page.getByTestId('inspector').getByRole('heading')).toHaveText('Line');
});

test('right to left: a crossing box selects everything it touches', async ({ page }, info) => {
  await scene(page);
  await dragBox(page, [200, 250], [100, 350], `test-results/screenshots/${info.project.name}-crossing.png`);
  await expect(page.getByTestId('inspector').getByRole('heading')).toHaveText('2 items');
});

test('phone: tap a line, then Make part straight from the collapsed sheet', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'phone layout');
  await tool(page, 'line');
  await gesture(page, line([100, 300], [250, 300]), { kind: 'mouse', id: 1 });
  await tool(page, 'select');
  await tap(page, 170, 300);
  await expect(page.getByTestId('inspector-toggle')).toHaveAttribute('aria-expanded', 'false');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-quick-make-part.png` });
  await page.getByTestId('quick-make-part').click();
  await expect(page.getByTestId('inspector').getByRole('heading')).toHaveText('Part 1');
  await expect(page.getByTestId('quick-make-part')).toHaveCount(0);
});
