import { expect, test, type Page } from '@playwright/test';
import { details, gesture, savedDoc, tap, tool } from './helpers';

/** Drawing layers (ADR-016): organise, colour, hide, lock, and compare options in the mechanism. */

type Doc = {
  layers?: {
    id: string;
    name: string;
    color?: string;
    visible: boolean;
    inMechanism: boolean;
    alternative?: boolean;
  }[];
  sketch: { primitives: { id: string; layerId?: string; ownerBodyId?: string }[] };
};
const doc = async (page: Page) => (await savedDoc(page)) as unknown as Doc;

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
});

async function panel(page: Page) {
  if (!(await page.getByTestId('layers-panel').isVisible())) {
    await page.getByTestId('open-panel').click();
    await page.getByRole('tab', { name: 'Layers' }).click();
  }
  return page.getByTestId('layers-panel');
}
const closePanel = (page: Page) =>
  page.getByTestId('drawer').getByRole('button', { name: 'Close panel' }).click();
const row = (page: Page, name: string) => page.getByTestId('layer-row').filter({ hasText: name });

/** A crank on the current layer: a line from (x,300) up, made a part, pinned to the ground at its foot. */
async function crank(page: Page, x: number) {
  await tool(page, 'line');
  await gesture(
    page,
    [
      [x, 300],
      [x, 270],
      [x, 240],
    ],
    { kind: 'mouse', id: 1 },
  );
  await tool(page, 'select');
  await tap(page, x, 270);
  await details(page);
  await page.getByTestId('make-part').click();
  await page.keyboard.press('Escape');
  await tool(page, 'joint');
  await page.locator('[data-joint-mode="pin"]').click();
  await tap(page, x, 300);
}

async function rename(page: Page, from: string, to: string) {
  await row(page, from).getByTestId('layer-more').click();
  const name = row(page, from).getByTestId('layer-name');
  await name.fill(to);
  await name.press('Enter');
  await expect(row(page, to)).toHaveCount(1);
}

test('layers: new drawing goes on the active layer; colour, hide (not tappable), and compare two options', async ({
  page,
}, info) => {
  await crank(page, 120);
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
  let p = await panel(page);
  await expect(p).toContainText('One layer holds everything');
  await p.getByTestId('layer-add').click();
  await expect(page.getByTestId('active-layer')).toContainText('Layer 2');
  await rename(page, 'Layer 1', 'Option A');
  await rename(page, 'Layer 2', 'Option B');
  await closePanel(page);

  // Option B's crank lands on Option B (the active layer).
  await crank(page, 220);
  await expect(page.getByTestId('mechanism-status')).toHaveText('2 DOF');
  let d = await doc(page);
  const [la, lb] = d.layers!;
  expect(d.sketch.primitives.map((x) => x.layerId)).toEqual([la!.id, lb!.id]);
  expect(lb!.color).toMatch(/^#/);

  // Colour: Option A in purple.
  p = await panel(page);
  await row(page, 'Option A').getByTestId('layer-colour').click();
  await row(page, 'Option A').getByRole('radio', { name: 'Purple' }).click();
  await expect.poll(async () => (await doc(page)).layers![0]!.color).toBe('#7a4fb0');

  // Compare: both are options, one in use at a time; the other is parked (faint, out of the mechanism).
  await row(page, 'Option A').getByTestId('layer-more').click();
  await row(page, 'Option A').getByTestId('layer-alternative').check();
  await row(page, 'Option B').getByTestId('layer-more').click();
  await row(page, 'Option B').getByTestId('layer-alternative').check();
  await expect(row(page, 'Option B').getByTestId('layer-use')).toHaveText('In use');
  await expect(row(page, 'Option A').getByTestId('layer-use')).toHaveText('Use');
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-layers-panel.png` });
  await row(page, 'Option A').getByTestId('layer-use').click();
  d = await doc(page);
  expect(d.layers!.map((l) => [l.name, l.inMechanism])).toEqual([
    ['Option A', true],
    ['Option B', false],
  ]);
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');

  // Hide Option A: its crank cannot be tapped.
  await row(page, 'Option A').getByTestId('layer-visible').click();
  await closePanel(page);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-layers-compare.png` });
  await tool(page, 'select');
  await tap(page, 120, 270);
  await expect(page.getByTestId('inspector')).toHaveCount(0);
  await tap(page, 220, 270);
  await expect(page.getByTestId('inspector')).toHaveCount(1);

  // One undo brings Option A back into view.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await doc(page)).layers![0]!.visible).toBe(true);
});
