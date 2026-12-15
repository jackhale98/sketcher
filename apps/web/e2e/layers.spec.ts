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

test('planes: a gear train across two layers (weld on a shared shaft), the side view, and a plane conflict', async ({
  page,
}, info) => {
  const circleAt = async (c: [number, number], r: number) => {
    await tool(page, 'circle');
    await gesture(page, [c, [c[0] + r / 2, c[1]], [c[0] + r, c[1]]], { kind: 'mouse', id: 1 });
  };
  const makePart = async (x: number, y: number) => {
    await tool(page, 'select');
    await page.keyboard.press('Escape');
    await tap(page, x, y);
    await details(page);
    await page.getByTestId('make-part').click();
    await page.keyboard.press('Escape');
  };
  const gears = async (a: [number, number], b: [number, number]) => {
    await tool(page, 'joint');
    await page.locator('[data-joint-mode="gear"]').click();
    await tap(page, ...a);
    await tap(page, ...b);
  };
  // Layer 1: A (r 40) meshes B (r 20).
  await circleAt([140, 220], 40);
  await circleAt([200, 220], 20);
  await makePart(100, 220);
  await makePart(220, 220);
  await gears([100, 220], [220, 220]);
  // Layer 2: C (r 40) on B's shaft, D (r 20) meshing C.
  await panel(page);
  await page.getByTestId('layer-add').click();
  await closePanel(page);
  await circleAt([200, 220], 40);
  await circleAt([260, 220], 20);
  await makePart(200, 180);
  await makePart(280, 220);
  await tool(page, 'joint');
  await page.locator('[data-joint-mode="weld"]').click();
  await tap(page, 200, 220);
  await gears([200, 260], [280, 220]);
  type D = { model: { joints: { kind: string }[] } };
  await expect
    .poll(async () => ((await savedDoc(page)) as unknown as D).model.joints.map((j) => j.kind).sort())
    .toEqual(['fixed', 'gear', 'gear', 'revolute', 'revolute', 'revolute']);
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');

  // The side view shows the stack; layer 2 sits on layer 1.
  const p = await panel(page);
  await expect(p.getByTestId('side-view').locator('rect')).not.toHaveCount(0);
  await expect(p).toContainText(/Layer 2.*3.*6 mm/s);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-planes.png` });

  // Move D down to layer 1: it can't mesh with C across planes, and the panel says so.
  await closePanel(page);
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await tap(page, 280, 220);
  await panel(page);
  await row(page, 'Layer 1').getByTestId('layer-more').click();
  await row(page, 'Layer 1').getByTestId('layer-move-here').click();
  await expect(page.getByTestId('plane-conflicts')).toContainText("on planes that don't meet");
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('plane-conflicts')).toHaveCount(0);
});

test('stacked gears on one shaft: the part offers to join them; welding keeps one axle', async ({
  page,
}, info) => {
  const circleAt = async (c: [number, number], r: number) => {
    await tool(page, 'circle');
    await gesture(page, [c, [c[0] + r / 2, c[1]], [c[0] + r, c[1]]], { kind: 'mouse', id: 1 });
  };
  const makePart = async (x: number, y: number) => {
    await tool(page, 'select');
    await page.keyboard.press('Escape');
    await tap(page, x, y);
    await details(page);
    await page.getByTestId('make-part').click();
    await page.keyboard.press('Escape');
  };
  const gears = async (a: [number, number], b: [number, number]) => {
    await tool(page, 'joint');
    await page.locator('[data-joint-mode="gear"]').click();
    await tap(page, ...a);
    await tap(page, ...b);
  };
  // Both gear pairs first, each with its own axles; C on layer 2 sits over B.
  await circleAt([140, 220], 40);
  await circleAt([200, 220], 20);
  await makePart(100, 220);
  await makePart(220, 220);
  await gears([100, 220], [220, 220]);
  await panel(page);
  await page.getByTestId('layer-add').click();
  await closePanel(page);
  await circleAt([200, 220], 40);
  await circleAt([260, 220], 20);
  await makePart(200, 180);
  await makePart(280, 220);
  await gears([200, 260], [280, 220]);
  type D = { model: { joints: { kind: string }[] } };
  const kinds = async () => ((await savedDoc(page)) as unknown as D).model.joints.map((j) => j.kind).sort();
  await expect.poll(kinds).toEqual(['gear', 'gear', 'revolute', 'revolute', 'revolute', 'revolute']);

  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await tap(page, 200, 180); // C
  await details(page);
  const shafts = page.getByTestId('shared-shafts');
  await expect(shafts).toContainText('Layer 1');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-shared-shaft.png` });
  await shafts.getByTestId('shaft-weld').click();
  await expect.poll(kinds).toEqual(['fixed', 'gear', 'gear', 'revolute', 'revolute', 'revolute']);
  await expect(shafts).toContainText('turns with it');
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
});

test('layer rows move up and down the stack', async ({ page }, info) => {
  const p = await panel(page);
  await p.getByTestId('layer-add').click();
  await p.getByTestId('layer-add').click();
  const names = () => p.getByTestId('layer-row').locator('.label').allTextContents();
  await expect.poll(names).toEqual(['Layer 3', 'Layer 2', 'Layer 1']);
  await expect(row(page, 'Layer 3').getByTestId('layer-up')).toBeDisabled();
  await expect(row(page, 'Layer 1').getByTestId('layer-down')).toBeDisabled();
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-layer-order.png` });
  await row(page, 'Layer 1').getByTestId('layer-up').click();
  await expect.poll(names).toEqual(['Layer 3', 'Layer 1', 'Layer 2']);
  await row(page, 'Layer 3').getByTestId('layer-down').click();
  await expect.poll(names).toEqual(['Layer 1', 'Layer 3', 'Layer 2']);
  await page.keyboard.press('Control+z');
  await expect.poll(names).toEqual(['Layer 3', 'Layer 1', 'Layer 2']);
});
