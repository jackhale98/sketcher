import { expect, test, type Page } from '@playwright/test';
import { gesture, line, savedDoc, tap, tool, details } from './helpers';

/**
 * Sweeps along a drawn path (ADR-013). Nominal scale 0.25 mm per CSS px (uncalibrated): a 150 px
 * line is about 37.5 mm (the Line tool snaps lengths). Coordinates are canvas CSS px.
 */

type Doc = {
  model: {
    groundBodyId: string;
    joints: { kind: string; orientation?: string; path?: { primitiveIds?: string[]; strokeId?: string } }[];
  };
  studies: { name: string }[];
};
const doc = async (page: Page) => (await savedDoc(page)) as unknown as Doc;

/** A 5 mm circle part centred at (100, 300). */
async function circlePart(page: Page, cx = 100, cy = 300) {
  await tool(page, 'circle');
  await gesture(page, line([cx, cy], [cx + 20, cy]), { kind: 'mouse', id: 1 });
  await tool(page, 'select');
  await tap(page, cx, cy - 20);
  await details(page);
  await page.getByTestId('make-part').click();
}

/** An L-shaped Line-tool path: (100,300) → (250,300) → (250,150): 75 mm with a 90° corner. */
async function lPath(page: Page) {
  await tool(page, 'line');
  await gesture(page, line([100, 300], [250, 300]), { kind: 'mouse', id: 1 });
  await gesture(page, line([250, 300], [250, 150]), { kind: 'mouse', id: 1 });
}

async function openSweep(page: Page, at: [number, number]) {
  await tool(page, 'select');
  await tap(page, ...at);
  await details(page);
  await page.getByTestId('sweep').click();
  await expect(page.getByTestId('sweep-dialog')).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
});

test('sweep along a Line-tool path: the chain is picked whole; a corner needs "stays upright"', async ({
  page,
}, info) => {
  await lPath(page);
  await circlePart(page);
  await openSweep(page, [100, 280]);
  await page.getByTestId('sweep-kind-path').click();
  await page.getByTestId('pick-path').click();
  await expect(page.getByTestId('status-hint')).toContainText('Tap the path to follow');
  await tap(page, 180, 300);
  // 37.5 mm + 37.5 mm, each snapped to whole millimetres by the Line tool.
  await expect(page.getByTestId('sweep-dialog')).toBeVisible();
  await expect(page.getByTestId('sweep-path')).toHaveText(/^2 pieces, ~7\d\.0 mm$/);
  const total = (await page.getByTestId('sweep-path').textContent())!.match(/(\d+)\.0 mm/)![1]!;
  await expect(page.getByTestId('sweep-to')).toHaveValue(total);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-path-sweep-dialog.png` });
  // Following the path's direction round a 90° corner is refused, with the reason.
  await page.getByTestId('orientation-tangent').click();
  await page.getByTestId('run-sweep').click();
  await expect(page.getByTestId('sweep-dialog').getByRole('alert')).toContainText('sharp corner (90°)');
  await page.getByRole('radio', { name: 'Stays upright' }).click();
  await page.getByTestId('run-sweep').click();
  await expect(page.getByTestId('study-panel')).toBeVisible();
  await page.getByTestId('study-slider').fill('40');
  await expect(page.getByTestId('study-position')).toHaveText(`41/41 · ~${total}.0 mm`);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-path-sweep.png` });
  const d = await doc(page);
  const j = d.model.joints.find((x) => x.kind === 'pinOnPath')!;
  expect(j.orientation).toBe('fixed');
  expect(j.path?.primitiveIds).toHaveLength(2);

  // Erasing the path takes the sweep with it, and says so; undo brings both back.
  await page.getByTestId('study-panel').getByRole('button', { name: /close/i }).click();
  await tool(page, 'erase');
  await gesture(page, line([245, 220], [255, 220]), { kind: 'mouse', id: 1 });
  await expect(page.getByRole('alert')).toContainText('Also removed');
  expect((await doc(page)).studies).toHaveLength(0);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await doc(page)).studies.length).toBe(1);
});

test('sweep along a freehand stroke, turning with it', async ({ page }, info) => {
  // A pen arc from (100,300) curving up to (260,170).
  const pts: [number, number][] = [];
  for (let k = 0; k <= 24; k++) {
    const a = (k / 24) * (Math.PI / 2);
    pts.push([100 + 160 * Math.sin(a), 300 - 130 * (1 - Math.cos(a))]);
  }
  await tool(page, 'pen');
  await gesture(page, pts, { kind: 'pen', id: 3 });
  await circlePart(page, 100, 360);
  await openSweep(page, [100, 340]);
  await page.getByTestId('sweep-kind-path').click();
  await page.getByTestId('pick-path').click();
  const mid = pts[12]!;
  await tap(page, mid[0], mid[1]);
  await expect(page.getByTestId('sweep-dialog')).toBeVisible();
  await expect(page.getByTestId('sweep-path')).toContainText('freehand stroke (smoothed)');
  await page.getByTestId('orientation-tangent').click();
  await page.getByTestId('run-sweep').click();
  await expect(page.getByTestId('study-panel')).toBeVisible();
  await page.getByTestId('study-slider').fill('20');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-path-sweep-stroke.png` });
  const d = await doc(page);
  const j = d.model.joints.find((x) => x.kind === 'pinOnPath')!;
  expect(j.orientation).toBe('tangent');
  expect(j.path?.strokeId).toBeTruthy();
});

test('right-click a path: "Sweep a part along this…", then tap the part (desktop)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'mouse only');
  await lPath(page);
  await circlePart(page);
  const b = (await page.getByTestId('sketch-canvas').boundingBox())!;
  await page.mouse.click(b.x + 250, b.y + 220, { button: 'right' });
  await page
    .getByTestId('context-menu')
    .getByRole('menuitem', { name: /Sweep a part along this/ })
    .click();
  await expect(page.getByTestId('status-hint')).toContainText('Tap the part to move');
  await tap(page, 100, 280);
  await expect(page.getByTestId('sweep-dialog')).toBeVisible();
  await expect(page.getByTestId('sweep-kind-path')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('sweep-path')).toHaveText(/^2 pieces, ~7\d\.0 mm$/);
  await page.getByTestId('run-sweep').click();
  await expect(page.getByTestId('study-panel')).toBeVisible();
});

test('running past the end of a path is shown as out of range, step by step', async ({ page }, info) => {
  await lPath(page);
  await circlePart(page);
  await openSweep(page, [100, 280]);
  await page.getByTestId('sweep-kind-path').click();
  await page.getByTestId('pick-path').click();
  await tap(page, 180, 300);
  await expect(page.getByTestId('sweep-dialog')).toBeVisible();
  const total = Number((await page.getByTestId('sweep-to').inputValue()).replace(',', '.'));
  await page.getByTestId('sweep-to').fill(String(total + 20));
  await page.getByTestId('run-sweep').click();
  const limits = page.getByTestId('study-limits');
  await expect(limits).toContainText(/Outside a joint's range at \d+ of 41 steps/);
  await limits.getByRole('button', { name: 'Go to the first' }).click();
  await expect(page.getByTestId('study-step-state')).toHaveText('A joint is outside its range at this step.');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-path-sweep-overrun.png` });
});
