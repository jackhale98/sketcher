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

test('four-bar with a drawn base: floating is flagged, Joint → Ground fixes the base', async ({
  page,
}, info) => {
  // Base (100,340)→(300,340), crank, coupler, rocker: all made parts, pinned at the four corners.
  // Pen strokes (no length snapping), as drawn by hand.
  await tool(page, 'pen');
  await gesture(page, line([100, 340], [300, 340]), { kind: 'mouse', id: 1 });
  await gesture(page, line([100, 340], [130, 260]), { kind: 'mouse', id: 1 });
  await gesture(page, line([130, 260], [270, 240]), { kind: 'mouse', id: 1 });
  await gesture(page, line([270, 240], [300, 340]), { kind: 'mouse', id: 1 });
  await makePartAt(page, 200, 340);
  await makePartAt(page, 115, 300);
  await makePartAt(page, 200, 250);
  await makePartAt(page, 285, 290);
  await tool(page, 'joint');
  for (const [x, y] of [
    [100, 340],
    [130, 260],
    [270, 240],
    [300, 340],
  ] as const)
    await tap(page, x, y);
  const status = page.getByTestId('mechanism-status');
  await expect(status).toHaveAttribute('title', /Nothing ties .* to the ground.*Joint → Ground/);
  await page.locator('[data-joint-mode="ground"]').click();
  await expect(page.getByTestId('status-hint')).toContainText('Tap the part that stays still');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-joint-ground-mode.png` });
  await tap(page, 200, 340);
  await expect(status).toHaveText('1 DOF');
  await expect(status).not.toHaveAttribute('title', /Nothing ties/);
  const d = await doc(page);
  expect(d.model.joints.filter((j) => j.kind === 'fixed' && j.bodyA === d.model.groundBodyId)).toHaveLength(
    1,
  );
});

test('a triangle of links is locked: the status says so and Drive explains instead of failing', async ({
  page,
}) => {
  await tool(page, 'pen');
  await gesture(page, line([100, 340], [300, 340]), { kind: 'mouse', id: 1 });
  await gesture(page, line([100, 340], [150, 260]), { kind: 'mouse', id: 1 });
  await gesture(page, line([150, 260], [300, 340]), { kind: 'mouse', id: 1 });
  await makePartAt(page, 200, 340);
  await makePartAt(page, 125, 300);
  await makePartAt(page, 225, 300);
  await tool(page, 'joint');
  for (const [x, y] of [
    [100, 340],
    [150, 260],
    [300, 340],
  ] as const)
    await tap(page, x, y);
  await page.locator('[data-joint-mode="ground"]').click();
  await tap(page, 200, 340);
  const status = page.getByTestId('mechanism-status');
  await expect(status).toHaveText('0 DOF · locked');
  await expect(status).toHaveAttribute('title', /needs four: base, crank, coupler and rocker/);
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await tap(page, 125, 300);
  await details(page);
  await page.getByTestId('part-joints').getByRole('listitem').first().getByTestId('drive-joint').click();
  await expect(page.getByRole('alert')).toContainText('This joint cannot turn');
});
