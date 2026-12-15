import { expect, test, type Page } from '@playwright/test';
import { gesture, line, savedDoc, tap, tool, details } from './helpers';

/** Joint tool (M4): pins, weld to ground, slider. Coordinates are canvas CSS px. */

type Doc = { model: { groundBodyId: string; joints: { kind: string; bodyA: string; bodyB: string }[] } };
const doc = async (page: Page) => (await savedDoc(page)) as unknown as Doc;

async function makePartAt(page: Page, x: number, y: number) {
  await tool(page, 'select');
  await page.keyboard.press('Escape'); // a tap inside a selected part's box keeps that part
  await tap(page, x, y);
  await details(page);
  await page.getByTestId('make-part').click();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
});

test('pin a crank to ground and a rod to the crank; slide the rod end on a guide', async ({ page }, info) => {
  // Crank (100,300)→(160,260), rod (160,260)→(300,300), slider block circle at (300,300) r 24, guide line.
  await tool(page, 'line');
  await gesture(page, line([100, 300], [160, 260]), { kind: 'mouse', id: 1 });
  await gesture(page, line([160, 260], [300, 300]), { kind: 'mouse', id: 1 });
  await gesture(page, line([220, 320], [360, 320]), { kind: 'mouse', id: 1 }); // guide (stays loose: ground)
  await tool(page, 'circle');
  await gesture(page, line([300, 300], [324, 300]), { kind: 'mouse', id: 1 }); // r 24 px: clear of the rod-end snap
  await makePartAt(page, 130, 280);
  await makePartAt(page, 230, 280);
  await makePartAt(page, 300, 276);

  await tool(page, 'joint');
  await page.locator('[data-joint-mode="pin"]').click();
  await expect(page.getByTestId('status-hint')).toContainText('Tap where two parts pin together');
  await tap(page, 100, 300); // crank end alone: pinned to ground
  await tap(page, 160, 260); // crank–rod
  await tap(page, 300, 300); // rod–block (centre snaps)
  await page.locator('[data-joint-mode="slider"]').click();
  await tap(page, 324, 300); // the block
  await expect(page.getByTestId('status-hint')).toContainText('straight line it slides along');
  await tap(page, 340, 320); // the guide
  await expect
    .poll(async () => (await doc(page)).model.joints.map((j) => j.kind))
    .toEqual(['revolute', 'revolute', 'revolute', 'prismatic']);
  const d = await doc(page);
  expect(d.model.joints[0]!.bodyA).toBe(d.model.groundBodyId);
  expect(d.model.joints[3]!.bodyA).toBe(d.model.groundBodyId);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-joints.png` });

  // The inspector lists a part's joints; one can be deleted (and undone).
  await tool(page, 'select');
  await tap(page, 230, 280);
  await details(page);
  const list = page.getByTestId('part-joints');
  await expect(list).toContainText('Pin to Part 1');
  await expect(list).toContainText('Pin to Part 3');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-joints-inspector.png` });
  await details(page);
  await list.getByRole('button', { name: 'Delete joint: Pin to Part 3' }).click();
  await expect(list).not.toContainText('Pin to Part 3');
  await page.keyboard.press('Control+z');
  await expect(list).toContainText('Pin to Part 3');
});

test('fix a part to the ground from the inspector', async ({ page }) => {
  await tool(page, 'line');
  await gesture(page, line([100, 300], [200, 300]), { kind: 'mouse', id: 1 });
  await makePartAt(page, 150, 300);
  await details(page);
  await page.getByTestId('fix-to-ground').click();
  await details(page);
  await expect(page.getByTestId('part-joints')).toContainText('Weld to ground');
  await details(page);
  await page.getByTestId('fix-to-ground').click();
  await expect(page.getByRole('alert')).toContainText('already fixed');
});
