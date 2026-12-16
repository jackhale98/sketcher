import { expect, test } from '@playwright/test';

/** The landing page (public/about): loads clean, its recordings load, its links reach the app. */
test('landing page', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/about/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Draw a linkage. Pin it.');
  await expect(page.getByRole('heading', { name: 'When it can’t move, it tells you why' })).toHaveCount(0);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-about.png` });
  for (const img of await page.locator('img').all()) {
    await img.scrollIntoViewIfNeeded();
    await expect.poll(() => img.evaluate((e) => (e as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  }
  // The recordings play while on screen (each loops; none jumps at its seam: see landing_animations.py).
  const videos = await page.locator('video.rec').all();
  expect(videos).toHaveLength(11);
  for (const v of videos) {
    await v.scrollIntoViewIfNeeded();
    await expect
      .poll(() => v.evaluate((e) => (e as HTMLVideoElement).currentTime), { timeout: 10_000 })
      .toBeGreaterThan(0.2);
  }
  await page.screenshot({
    path: `test-results/screenshots/${info.project.name}-about-full.png`,
    fullPage: true,
  });
  expect(errors).toEqual([]);
  await page.getByRole('link', { name: 'Open the sketchbook' }).first().click();
  await expect(page.getByTestId('sketch-canvas')).toBeVisible();
});

test('landing page: reduced motion shows the still pictures', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/about/');
  const hero = page.locator('video.rec').first();
  await page.waitForTimeout(1500);
  expect(await hero.evaluate((e) => (e as HTMLVideoElement).paused)).toBe(true);
  expect(await hero.evaluate((e) => (e as HTMLVideoElement).currentTime)).toBe(0);
});
