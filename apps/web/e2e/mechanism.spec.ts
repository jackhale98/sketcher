import { expect, test, type Page } from '@playwright/test';
import { details, gesture, line, savedDoc, tap, tool } from './helpers';

/** Mechanism session (M4): status, drag-to-explore, undo. Coordinates are canvas CSS px. */

type Doc = {
  model: { bodies: { id: string; name: string; pose: { x: number; y: number; theta: number } }[] };
};
const doc = async (page: Page) => (await savedDoc(page)) as unknown as Doc;

async function makePartAt(page: Page, x: number, y: number) {
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await tap(page, x, y);
  await details(page);
  await page.getByTestId('make-part').click();
}

/** Four-bar: ground pivots A (100,300) and B (260,300); crank A→C1 (100,240); coupler C1→C2 (230,200). */
async function fourBar(page: Page) {
  await tool(page, 'line');
  await gesture(page, line([100, 300], [100, 240]), { kind: 'mouse', id: 1 });
  await gesture(page, line([100, 240], [230, 200]), { kind: 'mouse', id: 1 });
  await gesture(page, line([230, 200], [260, 300]), { kind: 'mouse', id: 1 });
  await makePartAt(page, 100, 270);
  await makePartAt(page, 165, 220);
  await makePartAt(page, 245, 250);
  await tool(page, 'joint');
  await page.locator('[data-joint-mode="pin"]').click();
  for (const [x, y] of [
    [100, 300],
    [100, 240],
    [230, 200],
    [260, 300],
  ] as const)
    await tap(page, x, y);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
});

test('a four-bar shows 1 DOF; dragging the coupler moves the linkage; one undo puts it back', async ({
  page,
}, info) => {
  await fourBar(page);
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
  const before = await doc(page);
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await gesture(page, line([165, 220], [140, 170], 16), { kind: 'mouse', id: 1 });
  await expect
    .poll(async () => (await doc(page)).model.bodies.find((b) => b.name === 'Part 1')!.pose.theta)
    .not.toBe(before.model.bodies.find((b) => b.name === 'Part 1')!.pose.theta);
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
  await expect(page.getByRole('button', { name: /Undo Move mechanism/ })).toBeVisible();
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-mechanism-drag.png` });
  await page.keyboard.press('Control+z');
  await expect
    .poll(async () => (await doc(page)).model.bodies.find((b) => b.name === 'Part 1')!.pose.theta)
    .toBe(before.model.bodies.find((b) => b.name === 'Part 1')!.pose.theta);
});

test('Drive the crank: a motion study runs the four-bar; range, steps, play and pause', async ({
  page,
}, info) => {
  await fourBar(page);
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await tap(page, 100, 270);
  await details(page);
  const joints = page.getByTestId('part-joints');
  await joints.getByRole('listitem').filter({ hasText: 'Pin to ground' }).getByTestId('drive-joint').click();
  const panel = page.getByTestId('study-panel');
  await expect(panel).toContainText('Motion 1');
  await expect(page.getByTestId('mechanism-status')).toHaveText('Driven');
  await page.getByTestId('motion-from').fill('0');
  await page.getByTestId('motion-to').fill('360');
  await page.getByTestId('motion-steps').fill('36');
  await page.getByTestId('motion-apply').click();
  await page.getByTestId('study-slider').fill('36');
  await expect(page.getByTestId('study-position')).toHaveText('37/37 · 360.0°');
  await page.getByTestId('study-slider').fill('9');
  await expect(page.getByTestId('study-position')).toHaveText('10/37 · 90.0°');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-motion.png` });
  // A crank-rocker: the full turn solves at every step (no stop, nothing out of range).
  await expect(page.getByTestId('study-stop')).toHaveCount(0);
  await expect(page.getByTestId('study-limits')).toHaveCount(0);
  await page.getByTestId('study-play').click();
  await expect(page.getByTestId('study-play')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => page.getByTestId('study-position').textContent()).not.toContain('10/37');
  await page.getByTestId('study-play').click();
  await expect(page.getByTestId('study-play')).toHaveAttribute('aria-pressed', 'false');
});
