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
