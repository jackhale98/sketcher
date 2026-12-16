import { expect, test } from '@playwright/test';
import { gesture, line, tool, type Kind } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
});

for (const kind of ['touch', 'pen'] as Kind[]) {
  test(`crossing box with ${kind} over pen strokes`, async ({ page }) => {
    await tool(page, 'pen');
    await gesture(page, line([120, 300], [180, 300]), { kind, id: 1 });
    await gesture(page, line([60, 330], [300, 330]), { kind, id: 2 });
    await gesture(page, line([120, 420], [180, 460]), { kind, id: 3 });
    await tool(page, 'select');
    await gesture(page, line([200, 250], [100, 350], 20), { kind, id: 4 });
    await expect(page.getByTestId('inspector').getByRole('heading')).toHaveText('2 items');
    await gesture(page, line([100, 250], [200, 350], 20), { kind, id: 5 });
    await expect(page.getByTestId('inspector').getByRole('heading')).toHaveText('Ink stroke');
  });
}

test('Select more: tap strokes into one selection, make a part, then add another stroke to it', async ({
  page,
}, info) => {
  // Folded details (phones, or any size after Make part) show the action in their header.
  const make = () =>
    page.locator('[data-testid="quick-make-part"]:visible, [data-testid="make-part"]:visible').first();
  const heading = page.getByTestId('inspector').getByRole('heading');
  await tool(page, 'pen');
  await gesture(page, line([100, 260], [220, 260]), { kind: 'touch', id: 1 });
  await gesture(page, line([100, 300], [220, 300]), { kind: 'touch', id: 2 });
  await gesture(page, line([100, 340], [220, 340]), { kind: 'touch', id: 3 });
  await gesture(page, line([100, 420], [220, 420]), { kind: 'touch', id: 4 });
  await tool(page, 'select');
  await gesture(page, [[160, 260]], { kind: 'touch', id: 5 });
  await expect(heading).toHaveText('Ink stroke');
  await page.getByTestId('select-more').click();
  await expect(page.getByTestId('select-more')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('status-hint')).toContainText('Selecting more');
  await gesture(page, [[160, 300]], { kind: 'touch', id: 6 });
  await gesture(page, [[160, 340]], { kind: 'touch', id: 7 });
  await expect(heading).toHaveText('3 items');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-select-more.png` });
  await expect(make()).toHaveText('Make part');
  await make().click();
  await expect(heading).toHaveText('Part 1');
  await expect(page.getByTestId('select-more')).toHaveAttribute('aria-pressed', 'false');
  // Tapping the part and then the loose stroke offers to add it to the part.
  await page.getByTestId('select-more').click();
  await gesture(page, [[160, 420]], { kind: 'touch', id: 8 });
  await expect(heading).toHaveText('2 items');
  await expect(make()).toHaveText('Add to Part 1');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-add-to-part.png` });
  await make().click();
  await expect(heading).toHaveText('Part 1');
  await page.keyboard.press('Escape');
  // The fourth stroke now moves with the part: tapping it selects the part.
  await gesture(page, [[160, 420]], { kind: 'touch', id: 9 });
  await expect(heading).toHaveText('Part 1');
});
