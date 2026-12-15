import { expect, test } from '@playwright/test';

/** The landing page (public/about): loads clean, its animations run, its links reach the app. */
test('landing page', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/about/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Draw a linkage');
  // The opening sketch moves through its four stages.
  await expect(page.locator('.steps li.on')).toHaveText('Draw');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-about-draw.png` });
  await expect(page.locator('.steps li.on')).toHaveText('Drive', { timeout: 12_000 });
  await page.waitForTimeout(4000);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-about.png` });
  await page.screenshot({
    path: `test-results/screenshots/${info.project.name}-about-full.png`,
    fullPage: true,
  });
  for (const img of await page.locator('img').all()) {
    await img.scrollIntoViewIfNeeded();
    await expect.poll(() => img.evaluate((e) => (e as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  }
  expect(errors).toEqual([]);
  await page.getByRole('link', { name: 'Open the sketchbook' }).first().click();
  await expect(page.getByTestId('sketch-canvas')).toBeVisible();
});
