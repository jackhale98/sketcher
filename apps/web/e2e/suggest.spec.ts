import { expect, test, type Page } from '@playwright/test';
import { gesture, savedDoc, tap, tool } from './helpers';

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
