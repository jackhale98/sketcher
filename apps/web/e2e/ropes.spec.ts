import { expect, test, type Page } from '@playwright/test';
import { details, gesture, line, savedDoc, tap, tool, jointMode } from './helpers';

/** Ropes (owner request): Joint → Rope, tapping pulleys on the side the rope passes. */

type J = { kind: string; stops?: { side: string; radius: number; drum?: unknown }[] };
const joints = async (page: Page) =>
  ((await savedDoc(page)) as unknown as { model: { joints: J[] } }).model.joints;

async function draw(page: Page, kind: 'line' | 'circle', a: [number, number], b: [number, number]) {
  await tool(page, kind);
  await gesture(page, line(a, b), { kind: 'mouse', id: 1 });
}
async function makePart(page: Page, x: number, y: number) {
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await tap(page, x, y);
  await details(page);
  await page.getByTestId('make-part').click();
  await page.keyboard.press('Escape');
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
  // A block pulley (a part), a ceiling pulley (loose: the ground), a hand bar on a guide.
  await draw(page, 'circle', [340, 400], [380, 400]);
  await draw(page, 'circle', [420, 200], [460, 200]);
  await draw(page, 'line', [440, 540], [480, 540]);
  await draw(page, 'line', [520, 450], [520, 650]);
  await makePart(page, 380, 400);
  await makePart(page, 460, 540);
  await tool(page, 'joint');
  await jointMode(page, 'slider');
  await tap(page, 460, 540);
  await tap(page, 520, 600);
  await expect.poll(async () => (await joints(page)).map((j) => j.kind)).toEqual(['prismatic']);
  await jointMode(page, 'rope');
});

test('a 2:1 tackle: anchor, under the block, over the ceiling pulley, tied to the hand; then guide the block', async ({
  page,
}, info) => {
  await tap(page, 300, 200); // anchor on the ground
  await tap(page, 300, 400); // the block pulley's left side
  await tap(page, 380, 200); // the ceiling pulley's left side
  await tap(page, 460, 540); // tied to the hand
  await expect.poll(async () => (await joints(page)).map((j) => j.kind)).toEqual(['prismatic', 'rope']);
  const rope = (await joints(page)).find((j) => j.kind === 'rope')!;
  expect(rope.stops!.map((s) => s.side)).toEqual(['ccw', 'ccw', 'cw', 'ccw']);
  const offer = page.getByTestId('rope-offer');
  await expect(offer).toContainText('swings freely');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-rope-offer.png` });
  await offer.getByTestId('rope-guide').click();
  await expect(offer).toBeHidden();
  await expect
    .poll(async () => (await joints(page)).map((j) => j.kind))
    .toEqual(['prismatic', 'rope', 'prismatic']);
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-rope.png` });
  // One undo removes the guide; another the rope.
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await joints(page)).map((j) => j.kind)).toEqual(['prismatic']);
});

test('a cable can end on a drum', async ({ page }) => {
  await tap(page, 300, 200);
  await expect(page.getByTestId('rope-finish-drum')).toBeHidden(); // one stop, an anchor
  await tap(page, 300, 400);
  await expect(page.getByTestId('rope-finish-drum')).toBeVisible(); // a circle last: it could be the drum
  await tap(page, 380, 200); // the ceiling pulley: last tapped, so it can be the drum
  await page.getByTestId('rope-finish-drum').click();
  await expect.poll(async () => (await joints(page)).map((j) => j.kind)).toEqual(['prismatic', 'rope']);
  const rope = (await joints(page)).find((j) => j.kind === 'rope')!;
  expect(rope.stops!.map((s) => !!s.drum)).toEqual([false, false, true]);
});

test('a pulley drawn with the pen on the ground is a pulley, not a tie point', async ({ page }) => {
  // A second ceiling pulley, drawn with the pen and left on the ground, right of the first.
  await tool(page, 'pen');
  const ring: [number, number][] = Array.from({ length: 49 }, (_, k) => {
    const t = (2 * Math.PI * k) / 48;
    return [620 + 30 * Math.cos(t) + 0.6 * Math.sin(k * 1.7), 200 - 30 * Math.sin(t)];
  });
  await gesture(page, ring, { kind: 'pen', id: 3 });
  await tool(page, 'joint');
  await jointMode(page, 'rope');
  await tap(page, 300, 200); // anchor
  await tap(page, 300, 400); // under the block
  await tap(page, 590, 200); // over the pen-drawn pulley (its left side)
  await tap(page, 460, 540); // to the hand
  await expect.poll(async () => (await joints(page)).map((j) => j.kind)).toEqual(['prismatic', 'rope']);
  const rope = (await joints(page)).find((j) => j.kind === 'rope')!;
  expect(rope.stops!.map((s) => s.radius > 0)).toEqual([false, true, true, false]);
  expect(rope.stops![2]!.side).toBe('cw');
});
