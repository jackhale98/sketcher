import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { canvasSize, details, gesture, line, tap, tool } from './helpers';

/**
 * Owner request (G3): trace one of Brown's plates the way a user would — the 1868 drawing of
 * movement 100 (quick-return crank, public domain) as an image under the sketch — then join and
 * drive it. Coordinates are plate pixels, mapped to where the app places a new image.
 */
const PLATE = readFileSync(join(import.meta.dirname, 'assets/brown-100.png'));
const W = 342;
const H = 299;

async function plate(page: Page) {
  await page.getByTestId('open-panel').click();
  await page.getByRole('tab', { name: 'Images' }).click();
  await page
    .getByTestId('image-file')
    .setInputFiles({ name: 'brown-100.png', mimeType: 'image/png', buffer: PLATE });
  await expect(page.getByTestId('drawer')).toContainText('brown-100.png');
  await page.getByTestId('drawer').getByRole('button', { name: 'Close panel' }).click();
  const { w, h } = await canvasSize(page);
  const fit = Math.min((0.6 * w) / W, (0.6 * h) / H);
  return (ix: number, iy: number): [number, number] => [
    w / 2 + (ix - W / 2) * fit,
    h / 2 + (iy - H / 2) * fit,
  ];
}

test('trace plate 100, join it and drive it', async ({ page }, info) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
  const at = await plate(page);
  // The slotted lever: its slot's centre line, through the pivot, out to the rod end.
  const pivot: [number, number] = [240, 160];
  const dir = [180, 57] as const;
  const onLever = (x: number): [number, number] => [x, pivot[1] + ((x - pivot[0]) * dir[1]) / dir[0]];
  const crankCentre: [number, number] = [105, 182];
  const crankPin = onLever(86);
  await tool(page, 'line');
  await gesture(page, line(at(...onLever(30)), at(...onLever(330))), { kind: 'mouse', id: 1, alt: true });
  await gesture(page, line(at(...crankCentre), at(...crankPin)), { kind: 'mouse', id: 1, alt: true });
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-brown-100-traced.png` });

  for (const p of [onLever(300), [95, 155] as [number, number]]) {
    await tool(page, 'select');
    await page.keyboard.press('Escape');
    await tap(page, ...at(...p));
    await details(page);
    await page.getByTestId('make-part').click();
  }
  await tool(page, 'joint');
  await page.locator('[data-joint-mode="pin"]').click();
  await tap(page, ...at(...crankCentre));
  await tap(page, ...at(...pivot));
  await page.locator('[data-joint-mode="slot"]').click();
  await tap(page, ...at(...crankPin));
  await tap(page, ...at(...onLever(150)));
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');

  // Trace the rod end, then drive the crank a full turn.
  await tool(page, 'measure');
  await page.locator('[data-measure-mode="position"]').click();
  await tap(page, ...at(...onLever(330)));
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await tap(page, ...at(95, 155));
  await details(page);
  await page
    .getByTestId('part-joints')
    .getByRole('listitem')
    .filter({ hasText: 'Pin to ground' })
    .getByTestId('drive-joint')
    .click();
  await page.getByTestId('motion-from').fill('0');
  await page.getByTestId('motion-to').fill('360');
  await page.getByTestId('motion-apply').click();
  await expect(page.getByTestId('study-stop')).toHaveCount(0);
  await page.getByTestId('study-slider').fill('24');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-brown-100-driven.png` });
});
