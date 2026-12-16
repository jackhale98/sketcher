import { expect, test, type Page } from '@playwright/test';
import { details, gesture, jointMode, line, savedDoc, tap, tool } from './helpers';

/**
 * Design pass (2026-12, owner-approved mockups): the bottom bar keeps six full-size slots on
 * phones, the joint picker shows six families, the Cam family sets up a follower, and settings and
 * the sketch library are separate screens. Screenshots at every size.
 */

type Doc = { model: { joints: { kind: string }[] } };
const shot = (page: Page, name: string, project: string) =>
  page.screenshot({ path: `test-results/screenshots/${project}-design-${name}.png` });

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
});

test('tools never shrink below a touch target; shapes and rare tools sit behind a slot on phones', async ({
  page,
}, info) => {
  const sizes = await page.locator('[data-tool], [data-group]').evaluateAll((els) =>
    els
      .filter((e) => (e as HTMLElement).offsetParent !== null)
      .map((e) => e.getBoundingClientRect())
      .map((r) => ({ w: r.width, h: r.height })),
  );
  expect(sizes.length).toBeGreaterThanOrEqual(6);
  for (const s of sizes) {
    expect(s.w).toBeGreaterThanOrEqual(44);
    expect(s.h).toBeGreaterThanOrEqual(44);
  }
  await tool(page, 'circle');
  await expect(
    page.locator('[data-tool="circle"]').or(page.locator('[data-group="shapes"]')).first(),
  ).toHaveAttribute('aria-pressed', 'true');
  await tool(page, 'joint');
  await expect(page.getByTestId('joint-family')).toContainText('Pin');
  await expect(page.getByTestId('status-hint')).toContainText('Tap where two parts pin together');
  await shot(page, 'joint-tool', info.project.name);
  await page.getByTestId('joint-family').click();
  const picker = page.getByTestId('joint-picker');
  await expect(picker.locator('[data-joint-family]')).toHaveCount(6);
  await shot(page, 'joint-picker', info.project.name);
  await picker.locator('[data-joint-family="drive"]').click();
  await expect(picker).toBeHidden();
  await expect(page.locator('[data-joint-mode="gear"]')).toHaveAttribute('aria-checked', 'true');
  await page.locator('[data-joint-mode="rack"]').click();
  await expect(page.getByTestId('status-hint')).toContainText('Step 1 of 2');
  await expect(page.getByTestId('status-hint')).toContainText("pinion's pitch circle");
});

test('Cam: tap the follower, then the cam; a free follower is guided toward the cam', async ({
  page,
}, info) => {
  // Cam: circle centre (200,330) r 60. Follower: a rod standing on its top edge.
  await tool(page, 'circle');
  await gesture(page, line([200, 330], [260, 330]), { kind: 'mouse', id: 1 });
  await tool(page, 'line');
  await gesture(page, line([200, 270], [200, 170]), { kind: 'mouse', id: 1, alt: true });
  for (const [x, y] of [
    [140, 330],
    [200, 210],
  ] as const) {
    await tool(page, 'select');
    await page.keyboard.press('Escape');
    await tap(page, x, y);
    await details(page);
    await page.getByTestId('make-part').click();
  }
  await tool(page, 'joint');
  await jointMode(page, 'pin');
  await tap(page, 200, 330); // the cam turns about its centre
  await jointMode(page, 'cam');
  await expect(page.getByTestId('status-hint')).toContainText('Step 1 of 2');
  await tap(page, 200, 270); // the follower's tip
  await expect(page.getByTestId('status-hint')).toContainText("cam's edge");
  await tap(page, 260, 330); // the cam's edge
  await expect(page.getByTestId('cam-offer')).toBeVisible();
  await shot(page, 'cam-offer', info.project.name);
  await page.getByTestId('cam-guide').click();
  await expect(page.getByTestId('cam-offer')).toBeHidden();
  await expect
    .poll(async () => ((await savedDoc(page)) as unknown as Doc).model.joints.map((j) => j.kind))
    .toEqual(['revolute', 'pinOnPath', 'prismatic']);
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
});

test('settings and the sketch library are their own screens', async ({ page }, info) => {
  await tool(page, 'pen');
  await gesture(page, line([120, 260], [260, 220]), { kind: 'pen' });
  await page.getByTestId('open-settings').click();
  const s = page.getByTestId('settings');
  await expect(s.locator('[data-show="ink"]')).toBeChecked();
  await expect(s.getByTestId('sketch-list')).toHaveCount(0);
  await shot(page, 'settings', info.project.name);
  await s.getByRole('button', { name: 'Close' }).click();
  await page.getByTestId('doc-title').click();
  const lib = page.getByTestId('sketches');
  await expect(lib.getByTestId('sketch-list').getByRole('listitem')).toHaveCount(1);
  await expect(lib.getByTestId('sketch-list')).toContainText('Open now');
  await shot(page, 'library', info.project.name);
  await lib.getByTestId('find-sketch').fill('zzz');
  await expect(lib).toContainText('No sketch is called that.');
});

test('part details: Make it move first, joints and actions as rows; right-click pins at the spot', async ({
  page,
}, info) => {
  // A crank: a line pinned to the ground at its left end.
  await tool(page, 'line');
  await gesture(page, line([120, 300], [220, 240]), { kind: 'mouse', id: 1, alt: true });
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await tap(page, 170, 270);
  await details(page);
  await page.getByTestId('make-part').click();
  const b = (await page.getByTestId('sketch-canvas').boundingBox())!;
  if (info.project.name === 'desktop') {
    await page.mouse.click(b.x + 120, b.y + 300, { button: 'right' });
    const menu = page.getByTestId('context-menu');
    await expect(menu.getByRole('menuitem', { name: /^Pin here/ })).toBeVisible();
    await page.screenshot({ path: `test-results/screenshots/${info.project.name}-design-part-menu.png` });
    await menu.getByRole('menuitem', { name: /^Pin here/ }).click();
    await expect
      .poll(async () => ((await savedDoc(page)) as unknown as Doc).model.joints.map((j) => j.kind))
      .toEqual(['revolute']);
  } else {
    await tool(page, 'joint');
    await tap(page, 120, 300);
  }
  await tool(page, 'select');
  await tap(page, 170, 270);
  await details(page);
  const insp = page.getByTestId('inspector');
  await expect(insp).toContainText('Held by the ground · 1 joint');
  await expect(insp.getByTestId('sweep')).toHaveText(/Make it move/);
  await expect(insp.getByTestId('part-joints')).toContainText('Pin to ground');
  await shot(page, 'part-details', info.project.name);
});

test('Select: no card; hold the button for box or lasso, and a tap keeps the last one', async ({
  page,
}, info) => {
  await tool(page, 'select');
  await expect(page.getByTestId('tool-card')).toHaveCount(0);
  const sel = page.locator('[data-tool="select"]');
  // Holding it must not select text (iOS would start a text selection).
  expect(await sel.evaluate((e) => getComputedStyle(e).userSelect)).toBe('none');
  // Hold (a long press) offers the choice.
  const b = (await sel.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.up();
  await expect(page.locator('[data-select-area="lasso"]')).toBeVisible();
  await shot(page, 'select-hold', info.project.name);
  await page.locator('[data-select-area="lasso"]').click();
  await expect(page.locator('[data-select-area]')).toHaveCount(0);
  await expect(sel).toContainText('Lasso');
  await tool(page, 'pen');
  await sel.click();
  await expect(sel).toHaveAttribute('aria-pressed', 'true');
  await expect(sel).toContainText('Lasso');
  await sel.click({ button: 'right' });
  await page.locator('[data-select-area="box"]').click();
  await expect(sel).toContainText('Select');
});

test('any sketch can be renamed from the library', async ({ page }) => {
  await tool(page, 'pen');
  await gesture(page, line([120, 260], [260, 220]), { kind: 'pen' });
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
  await page.getByTestId('doc-title').click();
  const lib = page.getByTestId('sketches');
  await lib.getByTestId('new-sketch').click();
  await expect(lib).toBeHidden();
  await gesture(page, line([100, 200], [200, 200]), { kind: 'pen' });
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
  await page.getByTestId('doc-title').click();
  const list = lib.getByTestId('sketch-list');
  await expect(list.getByRole('listitem')).toHaveCount(2);
  // The older sketch (not open): renamed in storage.
  const old = list.getByRole('listitem').filter({ hasNotText: 'Open now' });
  await old.getByRole('button', { name: /^More for/ }).click();
  await old.getByTestId('rename-sketch').click();
  // While renaming, the card holds the name field (one at a time).
  await list.getByTestId('rename-input').fill('Bracket');
  await list.getByTestId('rename-input').press('Enter');
  await expect(list).toContainText('Bracket');
  // The open one: an undoable edit.
  const cur = list.getByRole('listitem').filter({ hasText: 'Open now' });
  await cur.getByRole('button', { name: /^More for/ }).click();
  await cur.getByTestId('rename-sketch').click();
  await list.getByTestId('rename-input').fill('Gripper');
  await list.getByTestId('rename-input').press('Enter');
  await expect(page.getByTestId('doc-title')).toContainText('Gripper');
  await lib.getByRole('button', { name: 'Close' }).click();
  await page.reload();
  await page.getByTestId('doc-title').click();
  await expect(lib.getByTestId('sketch-list')).toContainText('Bracket');
  await expect(lib.getByTestId('sketch-list')).toContainText('Gripper');
});

test('the motion panel shrinks to its play controls', async ({ page }, info) => {
  await tool(page, 'line');
  await gesture(page, line([120, 300], [220, 240]), { kind: 'mouse', id: 1, alt: true });
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await tap(page, 170, 270);
  await details(page);
  await page.getByTestId('make-part').click();
  await tool(page, 'joint');
  await tap(page, 120, 300);
  await tool(page, 'select');
  await tap(page, 170, 270);
  await details(page);
  await page.getByTestId('part-joints').getByTestId('drive-joint').first().click();
  const panel = page.getByTestId('study-panel');
  await expect(panel.getByTestId('motion-from')).toBeVisible();
  const tall = (await panel.boundingBox())!.height;
  await panel.getByTestId('study-fold').click();
  await expect(panel.getByTestId('motion-from')).toBeHidden();
  await expect(panel.getByTestId('study-play')).toBeVisible();
  expect((await panel.boundingBox())!.height).toBeLessThan(tall / 2);
  await shot(page, 'motion-folded', info.project.name);
  await panel.getByTestId('study-fold').click();
  await expect(panel.getByTestId('motion-from')).toBeVisible();
});

test('duplicate a part; switch a pin to a weld and back', async ({ page }, info) => {
  await tool(page, 'line');
  await gesture(page, line([120, 300], [220, 240]), { kind: 'mouse', id: 1, alt: true });
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await tap(page, 170, 270);
  await details(page);
  await page.getByTestId('make-part').click();
  await tool(page, 'joint');
  await tap(page, 120, 300);
  await tool(page, 'select');
  await tap(page, 170, 270);
  await details(page);
  const insp = page.getByTestId('inspector');
  // Pin → weld → pin, in place.
  await insp.getByTestId('switch-joint').click();
  await expect
    .poll(async () => ((await savedDoc(page)) as unknown as Doc).model.joints.map((j) => j.kind))
    .toEqual(['fixed']);
  await expect(insp.getByTestId('switch-joint')).toHaveText('Pin instead');
  await shot(page, 'joint-switch', info.project.name);
  await insp.getByTestId('switch-joint').click();
  await expect
    .poll(async () => ((await savedDoc(page)) as unknown as Doc).model.joints.map((j) => j.kind))
    .toEqual(['revolute']);
  // Duplicate: a free copy, selected.
  await insp.getByTestId('duplicate-part').click();
  await expect(insp).toContainText('Part 1 copy');
  await expect(insp).toContainText('No joints yet');
  type D = { model: { bodies: { name: string }[]; joints: unknown[] } };
  await expect
    .poll(async () => ((await savedDoc(page)) as unknown as D).model.bodies.map((b) => b.name))
    .toContain('Part 1 copy');
  if (info.project.name === 'desktop') {
    await page.keyboard.press('Control+d');
    await expect(insp).toContainText('Part 1 copy copy');
  }
  expect(((await savedDoc(page)) as unknown as D).model.joints).toHaveLength(1);
  await page.keyboard.press('Control+z');
  await expect(insp).toBeHidden();
});

test('Make part folds the details to one line, so the next line stays in reach', async ({ page }, info) => {
  await tool(page, 'line');
  await gesture(page, line([120, 300], [220, 240]), { kind: 'mouse', id: 1, alt: true });
  await gesture(page, line([240, 300], [330, 250]), { kind: 'mouse', id: 1, alt: true });
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await tap(page, 170, 270);
  await details(page);
  await page.getByTestId('make-part').click();
  const insp = page.getByTestId('inspector');
  await expect(insp).toContainText('Part 1');
  await expect(insp.getByTestId('sweep')).toBeHidden(); // folded: no body
  const h = (await insp.boundingBox())!.height;
  expect(h).toBeLessThan(110);
  await shot(page, 'made-part-folded', info.project.name);
  // The next line: its quick action makes it a part without opening anything.
  await tap(page, 285, 275);
  await page.getByTestId('quick-make-part').click();
  await expect(insp).toContainText('Part 2');
  await expect(insp.getByTestId('sweep')).toBeHidden();
  await details(page);
  await expect(insp.getByTestId('sweep')).toBeVisible();
});
