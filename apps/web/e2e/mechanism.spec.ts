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

test('a four-bar sketched freehand with the pen, ends not quite meeting: pinned, 1 DOF, driven through a full turn', async ({
  page,
}, info) => {
  // Wobbly pen strokes, as drawn by hand: A (100,300) → C1 (100,240) → C2 (230,200) → B (260,300).
  const wobble = (a: [number, number], b: [number, number]): [number, number][] =>
    Array.from({ length: 13 }, (_, k) => {
      const t = k / 12;
      const n = k === 0 || k === 12 ? 0 : 2.5 * Math.sin(k * 1.7);
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const l = Math.hypot(dx, dy);
      return [a[0] + dx * t - (dy / l) * n, a[1] + dy * t + (dx / l) * n];
    });
  await tool(page, 'pen');
  // Ends that nearly meet, as by hand (a few px apart).
  await gesture(page, wobble([100, 300], [100, 240]), { kind: 'pen', id: 3 });
  await gesture(page, wobble([104, 242], [228, 203]), { kind: 'pen', id: 3 });
  await gesture(page, wobble([232, 198], [260, 300]), { kind: 'pen', id: 3 });
  await makePartAt(page, 100, 270);
  await makePartAt(page, 165, 220);
  await makePartAt(page, 245, 250);
  await tool(page, 'joint');
  await page.locator('[data-joint-mode="pin"]').click();
  // Taps a little off the ends: each pin goes where the two ends meet.
  for (const [x, y] of [
    [101, 302],
    [103, 239],
    [231, 202],
    [258, 301],
  ] as const)
    await tap(page, x, y);
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await tap(page, 100, 270);
  await details(page);
  await page
    .getByTestId('part-joints')
    .getByRole('listitem')
    .filter({ hasText: 'Pin to ground' })
    .getByTestId('drive-joint')
    .click();
  await page.getByTestId('motion-from').fill('0');
  await page.getByTestId('motion-to').fill('360');
  await page.getByTestId('motion-steps').fill('36');
  await page.getByTestId('motion-apply').click();
  await page.getByTestId('study-slider').fill('12');
  await expect(page.getByTestId('study-position')).toHaveText('13/37 · 120.0°');
  await expect(page.getByTestId('study-stop')).toHaveCount(0);
  await expect(page.getByTestId('study-limits')).toHaveCount(0);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-sketched-mechanism.png` });
});

test('coupler-point trace, a joint range, and out-of-range steps flagged on the canvas', async ({
  page,
}, info) => {
  await fourBar(page);
  // Pin a point on the coupler: its path is traced across the motion.
  await tool(page, 'measure');
  await page.locator('[data-measure-mode="position"]').click();
  await tap(page, 165, 220);
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await tap(page, 100, 270);
  await details(page);
  const crankPin = page.getByTestId('part-joints').getByRole('listitem').filter({ hasText: 'Pin to ground' });
  await crankPin.getByTestId('drive-joint').click();
  await page.getByTestId('motion-from').fill('0');
  await page.getByTestId('motion-to').fill('360');
  await page.getByTestId('motion-steps').fill('36');
  await page.getByTestId('motion-apply').click();
  await page.getByTestId('study-slider').fill('9');
  await expect(page.getByTestId('canvas-step-warning')).toHaveCount(0);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-trace.png` });

  // Limit the crank to 0–180° (typed in the range dial): the motion follows the range.
  await page.getByTestId('study-panel').getByRole('button', { name: 'Close motion' }).click();
  await tap(page, 100, 270);
  await details(page);
  await crankPin.getByTestId('joint-range').click();
  await expect(page.getByTestId('range-dial')).toBeVisible();
  await page.getByTestId('range-min').fill('0');
  await page.getByTestId('range-max').fill('180');
  await page.getByTestId('range-apply').click();
  await expect(page.getByTestId('range-dial')).toHaveCount(0);
  await details(page);
  await expect(crankPin.getByTestId('joint-range')).toHaveText('Range ✓');
  await crankPin.getByRole('button', { name: /Driven/ }).click();
  await expect(page.getByTestId('motion-from')).toHaveValue('0');
  await expect(page.getByTestId('motion-to')).toHaveValue('180');
  await expect(page.getByTestId('study-limits')).toHaveCount(0);
  // Driving past the range: the second half of the turn is flagged, step by step.
  await page.getByTestId('motion-to').fill('360');
  await page.getByTestId('motion-apply').click();
  await expect(page.getByTestId('study-limits')).toContainText(/at 1[78] of 37 steps/);
  await page.getByTestId('study-slider').fill('27');
  await expect(page.getByTestId('canvas-step-warning')).toHaveText('⚠ A joint is outside its range here');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-range.png` });
});
