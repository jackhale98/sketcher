import { expect, test, type Page } from '@playwright/test';
import { details, gesture, savedDoc, tap, tool } from './helpers';

/**
 * M6 suggestions (ADR-015): a four-bar sketched with the pen on a ground line is offered as
 * parts and pins; each can be picked, accepted, edited or dismissed; Accept all is one undo.
 */

type Doc = {
  sketch: { strokes: { id: string; samples: number[]; ownerBodyId?: string }[] };
  model: { bodies: unknown[]; joints: { kind: string }[] };
};
const doc = async (page: Page) => (await savedDoc(page)) as unknown as Doc;

const wobble = (a: [number, number], b: [number, number]): [number, number][] =>
  Array.from({ length: 17 }, (_, k) => {
    const t = k / 16;
    const n = k === 0 || k === 16 ? 0 : 1.5 * Math.sin(k * 1.7);
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy);
    return [a[0] + dx * t - (dy / l) * n, a[1] + dy * t + (dx / l) * n];
  });

/** A ground line, then crank A (100,300)→C (100,240), coupler C→D (230,200), rocker D→B (260,300). */
async function sketch(page: Page) {
  await tool(page, 'pen');
  await gesture(page, wobble([50, 302], [320, 302]), { kind: 'pen', id: 3 });
  await gesture(page, wobble([100, 300], [100, 241]), { kind: 'pen', id: 3 });
  await gesture(page, wobble([101, 239], [229, 201]), { kind: 'pen', id: 3 });
  await gesture(page, wobble([231, 199], [260, 300]), { kind: 'pen', id: 3 });
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
});

test('Suggest: parts and pins from a pen sketch; pick, accept, weld, dismiss, accept all, one undo', async ({
  page,
}, info) => {
  await sketch(page);
  const ink = (await doc(page)).sketch.strokes.map((s) => s.samples);
  await tool(page, 'suggest');
  await expect(page.getByTestId('suggestion-count')).toHaveText('7 suggestions');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-suggest.png` });

  // Pick the crank–coupler pin: its reason, then accept it (it makes both parts too).
  await tap(page, 100, 240);
  const card = page.getByTestId('suggestion-card');
  await expect(card).toContainText('Pin');
  await expect(card).toContainText(/ends within/);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-suggest-card.png` });
  await page.getByTestId('suggestion-accept').click();
  let d = await doc(page);
  expect(d.model.joints.map((j) => j.kind)).toEqual(['revolute']);
  expect(d.model.bodies).toHaveLength(3);
  await expect(page.getByTestId('suggestion-count')).toHaveText('4 suggestions');

  // Undo takes back the pin and both parts in one step.
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('suggestion-count')).toHaveText('7 suggestions');
  expect((await doc(page)).model.bodies).toHaveLength(1);

  // Dismiss the rocker's ground pin: it is hidden, and can be shown again.
  await tap(page, 260, 300);
  await expect(page.getByTestId('suggestion-card')).toContainText('Pin to the ground');
  await page.getByTestId('suggestion-dismiss').click();
  await expect(page.getByTestId('suggestion-count')).toHaveText('6 suggestions');
  await page.getByRole('button', { name: 'Dismissed (1)' }).click();
  await expect(page.getByTestId('suggestion-count')).toHaveText('7 suggestions');
  await page.getByRole('button', { name: 'Dismissed (1)' }).click();

  // Weld instead: the coupler–rocker pin becomes a weld.
  await tap(page, 230, 200);
  await page.getByTestId('suggestion-weld').click();
  expect((await doc(page)).model.joints.map((j) => j.kind)).toEqual(['fixed']);
  await page.keyboard.press('Control+z');

  // Accept all: three parts, three pins (the dismissed one is left), one undo step.
  await page.getByTestId('suggestion-accept-all').click();
  d = await doc(page);
  expect(d.model.bodies).toHaveLength(4);
  expect(d.model.joints.map((j) => j.kind)).toEqual(['revolute', 'revolute', 'revolute']);
  // The rocker's free end leaves it loose: 3 DOF until its ground pin is accepted too.
  await expect(page.getByTestId('mechanism-status')).toHaveText('3 DOF');
  await page.keyboard.press('Control+z');
  expect((await doc(page)).model.bodies).toHaveLength(1);
  await page.keyboard.press('Control+Shift+z');
  await page.getByRole('button', { name: 'Dismissed (1)' }).click();
  await tap(page, 260, 300);
  await page.getByTestId('suggestion-accept').click();
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
  await expect(page.getByTestId('suggestion-count')).toHaveText(
    'Nothing to suggest: draw links whose ends meet',
  );
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-suggest-accepted.png` });

  // The ink is as drawn: same samples, in world terms.
  d = await doc(page);
  const now = d.sketch.strokes.map((s) => s.samples);
  expect(now.map((s) => s.length)).toEqual(ink.map((s) => s.length));
});

test('Lasso: a loop drawn round two strokes selects them (and not a third it clips)', async ({
  page,
}, info) => {
  await tool(page, 'pen');
  await gesture(page, wobble([120, 200], [180, 200]), { kind: 'pen', id: 3 });
  await gesture(page, wobble([120, 240], [180, 250]), { kind: 'pen', id: 3 });
  await gesture(page, wobble([170, 290], [300, 290]), { kind: 'pen', id: 3 });
  await tool(page, 'select');
  await page.locator('[data-tool="select"]').click({ button: 'right' });
  await page.locator('[data-select-area="lasso"]').click();
  const loop: [number, number][] = Array.from({ length: 25 }, (_, k) => {
    const t = (2 * Math.PI * k) / 24;
    return [150 + 60 * Math.cos(t), 228 + 48 * Math.sin(t)];
  });
  await gesture(page, loop, { kind: 'mouse', id: 1 });
  await details(page);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-lasso.png` });
  await page.getByTestId('make-part').click();
  const d = (await savedDoc(page)) as unknown as Doc;
  expect(d.sketch.strokes.map((s) => !!s.ownerBodyId)).toEqual([true, true, false]);
});

test('Layers: hidden ink is not drawn and cannot be picked; shown again, it can', async ({ page }, info) => {
  await tool(page, 'pen');
  await gesture(page, wobble([120, 220], [260, 220]), { kind: 'pen', id: 3 });
  await tool(page, 'line');
  await gesture(
    page,
    [
      [120, 260],
      [190, 260],
      [260, 260],
    ],
    { kind: 'mouse', id: 1 },
  );
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
  const layer = async (key: string, on: boolean) => {
    await page.getByTestId('open-settings').click();
    await page.locator(`[data-show="${key}"]`).setChecked(on);
    await page.getByRole('button', { name: 'Close' }).click();
  };
  await layer('ink', false);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-layers.png` });
  await tool(page, 'select');
  await tap(page, 190, 220);
  await page.keyboard.press('Delete');
  expect((await doc(page)).sketch.strokes).toHaveLength(1);
  // The line on the geometry layer is still there to pick.
  await tap(page, 190, 260);
  await page.keyboard.press('Delete');
  await expect
    .poll(async () => ((await savedDoc(page)) as { sketch: { primitives: unknown[] } }).sketch.primitives)
    .toHaveLength(0);
  await layer('ink', true);
  await tap(page, 190, 220);
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await doc(page)).sketch.strokes.length).toBe(0);
});

test('Notes: added with Measure → Note, on a part they move with it; edited and deleted from the inspector', async ({
  page,
}, info) => {
  await tool(page, 'line');
  await gesture(
    page,
    [
      [120, 260],
      [190, 260],
      [260, 260],
    ],
    { kind: 'mouse', id: 1 },
  );
  await tool(page, 'select');
  await tap(page, 190, 260);
  await details(page);
  await page.getByTestId('make-part').click();
  await page.keyboard.press('Escape');
  await tool(page, 'measure');
  await page.locator('[data-measure-mode="note"]').click();
  await tap(page, 150, 260);
  await page.getByTestId('note-input').fill('Bearing seat, check the fit');
  await page.getByTestId('note-add').click();
  type NoteDoc = { annotations?: { text: string; ownerBodyId?: string }[] };
  const notes = async () => ((await savedDoc(page)) as NoteDoc).annotations ?? [];
  await expect.poll(async () => (await notes()).length).toBe(1);
  expect((await notes())[0]!.ownerBodyId).toBeTruthy();
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-note.png` });
  // Tap the label: the inspector edits it.
  await tool(page, 'select');
  await tap(page, 190, 244);
  await details(page);
  await expect(page.getByTestId('inspector')).toContainText('Note');
  await page.getByTestId('note-text').fill('Bearing seat');
  await page.getByTestId('note-text').blur();
  await expect.poll(async () => (await notes())[0]?.text).toBe('Bearing seat');
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await notes()).length).toBe(0);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await notes()).length).toBe(1);
});

const ring = (c: [number, number], r: number, from = 0): [number, number][] =>
  Array.from({ length: 41 }, (_, k) => {
    const t = from + (2 * Math.PI * k) / 40;
    const rr = r + 0.6 * Math.sin(k * 1.9);
    return [c[0] + rr * Math.cos(t), c[1] - rr * Math.sin(t)];
  });

test('Suggest: gears from two touching circles, a belt from two circles and two tangent lines', async ({
  page,
}, info) => {
  await tool(page, 'pen');
  // Gears: r 40 at (140,200) and r 25 at (205,200), touching.
  await gesture(page, ring([140, 200], 40), { kind: 'pen', id: 3 });
  await gesture(page, ring([205, 200], 25, 1), { kind: 'pen', id: 3 });
  // Belt: r 20 at (120,320) and (260,320), runs along y 300 and 340.
  await gesture(page, ring([120, 320], 20), { kind: 'pen', id: 3 });
  await gesture(page, ring([260, 320], 20, 2), { kind: 'pen', id: 3 });
  await gesture(page, wobble([120, 300], [260, 300]), { kind: 'pen', id: 3 });
  await gesture(page, wobble([120, 340], [260, 340]), { kind: 'pen', id: 3 });
  await tool(page, 'suggest');
  await expect(page.getByTestId('suggestion-count')).toHaveText('2 suggestions');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-suggest-drives.png` });

  await tap(page, 100, 200);
  await expect(page.getByTestId('suggestion-card')).toContainText('Gears');
  await expect(page.getByTestId('suggestion-card')).toContainText('circles touch outside');
  await page.getByTestId('suggestion-accept').click();
  type J = { model: { joints: { kind: string; crossed?: boolean; mesh?: string }[] } };
  let d = (await savedDoc(page)) as unknown as J;
  expect(d.model.joints.map((j) => j.kind).sort()).toEqual(['gear', 'revolute', 'revolute']);
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');

  await tap(page, 190, 300);
  await expect(page.getByTestId('suggestion-card')).toContainText('Belt');
  await page.getByTestId('suggestion-flip').click();
  d = (await savedDoc(page)) as unknown as J;
  expect(d.model.joints.find((j) => j.kind === 'belt')).toMatchObject({ crossed: true });
  await expect(page.getByTestId('suggestion-count')).toHaveText(
    'Nothing to suggest: draw links whose ends meet',
  );
});

test('Suggest: a cam whose follower rests on it, with the follower guided; locking pins left out', async ({
  page,
}, info) => {
  // An egg-shaped cam turning about (200,300), and a rod standing on its top edge.
  const egg: [number, number][] = Array.from({ length: 49 }, (_, k) => {
    const t = (2 * Math.PI * k) / 48;
    const r = 50 + 16 * Math.sin(t);
    return [200 + r * Math.cos(t), 300 - r * Math.sin(t)];
  });
  await tool(page, 'pen');
  await gesture(page, egg, { kind: 'pen', id: 3 });
  await gesture(page, wobble([200, 300], [200, 340]), { kind: 'pen', id: 3 }); // a spoke at the shaft
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await gesture(page, [[250, 300]], { kind: 'mouse', id: 1 });
  await gesture(page, [[200, 320]], { kind: 'mouse', id: 1, shift: true });
  await details(page);
  await page.getByTestId('make-part').click();
  await tool(page, 'joint');
  await tap(page, 200, 300);
  await tool(page, 'pen');
  await gesture(page, wobble([200, 234], [200, 150]), { kind: 'pen', id: 3 }); // the follower
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
  await tool(page, 'suggest');
  await tap(page, 200, 234); // the C badge, at the follower's tip
  const card = page.getByTestId('suggestion-card');
  await expect(card).toContainText('Cam and guided follower');
  await expect(card.getByTestId('suggestion-no-guide')).toBeVisible();
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-suggest-cam.png` });
  await card.getByTestId('suggestion-accept').click();
  await expect
    .poll(async () => (await doc(page)).model.joints.map((j) => j.kind).sort())
    .toEqual(['pinOnPath', 'prismatic', 'revolute']);
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
});
