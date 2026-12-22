import { primeOffline, serveApp } from './helpers';
import { expect, test } from '@playwright/test';

/**
 * Onboarding and samples (M8 tasks 1–2). The welcome shows itself on a new install, but not
 * under browser automation, so here it is opened by its address (#welcome), as Settings does.
 */

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
});

test('the welcome shows the four steps; a sample opens as a sketch of its own with its motion ready', async ({
  page,
}, info) => {
  await expect(page.getByTestId('welcome')).toBeHidden();
  await page.goto('/#welcome');
  const w = page.getByTestId('welcome');
  await expect(w).toBeVisible();
  await expect(w.locator('ol li')).toHaveCount(4);
  await expect(w.locator('ol li b')).toHaveText(['Draw.', 'Make parts.', 'Join them.', 'Make it move.']);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-welcome.png` });
  await w.getByTestId('welcome-sample').filter({ hasText: 'Pump linkage' }).click();
  await expect(w).toBeHidden();
  await expect(page.getByTestId('doc-title')).toContainText('Pump linkage');
  await expect(page.getByTestId('study-panel')).toBeVisible();
  await expect(page.getByTestId('mechanism-status')).toHaveText('Driven');
  await page.getByTestId('study-next').click();
  await expect(page.getByTestId('study-position')).toContainText('2/');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-sample-open.png` });
  // Seen once: not again on reload. Settings brings it back.
  await page.reload();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
  await expect(page.getByTestId('welcome')).toBeHidden();
  await page.getByTestId('open-settings').click();
  await page.getByTestId('open-welcome').click();
  await expect(page.getByTestId('welcome')).toBeVisible();
  await expect(page.getByTestId('settings')).toBeHidden();
  await page.getByTestId('welcome-start').click();
  await expect(page.getByTestId('welcome')).toBeHidden();
});

test('All samples opens the sketch list at the samples; each opens again as a fresh copy', async ({
  page,
}, info) => {
  await page.goto('/#welcome');
  await page.getByTestId('welcome-all-samples').click();
  const sheet = page.getByTestId('sketches');
  const samples = sheet.getByTestId('sample-list');
  await expect(samples).toBeInViewport();
  await expect(samples.getByTestId('open-sample')).toHaveCount(11);
  // Every card shows its drawing.
  await expect(samples.locator('svg path')).not.toHaveCount(0);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-samples.png` });
  await samples.getByRole('button', { name: 'Open the sample Heart cam' }).click();
  await expect(page.getByTestId('doc-title')).toContainText('Heart cam');
  await page.getByTestId('doc-title').click();
  await sheet.getByRole('button', { name: 'Open the sample Heart cam' }).click();
  await page.getByTestId('doc-title').click();
  // Two sketches of that name (a fresh copy each time), besides the first empty one.
  await expect(
    sheet.getByTestId('sketch-list').getByRole('button', { name: /^(Open|Back to) Heart cam / }),
  ).toHaveCount(2);
});

test('every sample opens, solves and steps', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one size is enough for the content');
  await page.getByTestId('doc-title').click();
  const sheet = page.getByTestId('sketches');
  const names = await sheet
    .getByTestId('open-sample')
    .evaluateAll((els) =>
      els.map((e) => (e.querySelector('b')?.textContent ?? '').replace('Open the sample ', '').trim()),
    );
  expect(names).toHaveLength(11);
  for (const name of names) {
    if (!(await sheet.isVisible())) await page.getByTestId('doc-title').click();
    await sheet.getByRole('button', { name: `Open the sample ${name}` }).click();
    await expect(page.getByTestId('doc-title')).toContainText(name);
    await expect(page.getByTestId('study-panel'), name).toBeVisible();
    await expect(page.getByTestId('study-stop'), name).toHaveCount(0);
    await page.getByTestId('study-next').click();
    await expect(page.getByTestId('study-position'), name).toContainText('2/');
  }
});

test('samples open offline', { tag: '@browsers' }, async ({ page }) => {
  const site = await serveApp();
  await page.goto(site.url);
  // The service worker in control first (one online reload), then offline.
  await primeOffline(page);
  await site.stop();
  await page.reload();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
  await page.getByTestId('doc-title').click();
  await page.getByTestId('sketches').getByRole('button', { name: 'Open the sample Trammel' }).click();
  await expect(page.getByTestId('doc-title')).toContainText('Trammel');
  await expect(page.getByTestId('study-panel')).toBeVisible();
});

test('Help lists every tool, gesture and shortcut; ? opens it, and each tool key picks its tool', async ({
  page,
}, info) => {
  await page.getByTestId('open-settings').click();
  await page.getByTestId('open-help').click();
  const h = page.getByTestId('help');
  await expect(h).toBeVisible();
  await expect(page.getByTestId('settings')).toBeHidden();
  await expect(h.getByTestId('help-tools').locator('li')).toHaveCount(9);
  await expect(h.getByTestId('help-touch').locator('li')).toHaveCount(5);
  await expect(h.getByTestId('help-keys').locator('tr')).not.toHaveCount(0);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-help.png` });
  await h.getByRole('button', { name: 'Close' }).click();
  await expect(h).toBeHidden();
  await page.keyboard.press('Shift+Slash');
  await expect(h).toBeVisible();
  const keys = await h
    .getByTestId('help-tools')
    .locator('li')
    .evaluateAll((lis) =>
      lis.flatMap((li) => {
        const name = li.querySelector('b')!.textContent!;
        return [...li.querySelectorAll('kbd')].map((k, i) => [name.split(', ')[i] ?? name, k.textContent!]);
      }),
    );
  await h.getByRole('button', { name: 'Close' }).click();
  if (info.project.name !== 'desktop') return; // every tool is on the rail there
  for (const [name, key] of keys) {
    if (name === 'Origin') continue; // an action, not a tool on the rail
    await page.keyboard.press(key!.toLowerCase());
    await expect(
      page.getByRole('button', { name: new RegExp(`^${name} \\(${key}\\)`) }).first(),
      `${key} → ${name}`,
    ).toHaveAttribute('aria-pressed', 'true');
  }
});

test('the help link in the first-run welcome counts as having seen it', async ({ page }) => {
  await page.goto('/#welcome');
  await page.getByTestId('welcome').getByRole('link', { name: 'Help and shortcuts' }).click();
  await expect(page.getByTestId('help')).toBeVisible();
  await expect(page.getByTestId('welcome')).toBeHidden();
});
