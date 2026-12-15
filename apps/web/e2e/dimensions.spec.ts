import { expect, test, type Page } from '@playwright/test';
import { details, gesture, line, savedDoc, tap, tool } from './helpers';

/** Owner request: change a line's length or a circle's size after it is part of a part. */

type P = { kind: string; start?: { x: number; y: number }; end?: { x: number; y: number }; radius?: number };
const prims = async (page: Page) =>
  ((await savedDoc(page)) as unknown as { sketch: { primitives: P[] } }).sketch.primitives;
const len = (p: P) => Math.hypot(p.end!.x - p.start!.x, p.end!.y - p.start!.y);

async function makePartAt(page: Page, x: number, y: number) {
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await tap(page, x, y);
  await details(page);
  await page.getByTestId('make-part').click();
  await details(page); // phones: the new part's sheet starts collapsed
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
});

test('a part lists its line and circle dimensions; typing one resizes it, one undo', async ({
  page,
}, info) => {
  await tool(page, 'line');
  await gesture(page, line([100, 300], [200, 300]), { kind: 'mouse', id: 1 });
  await tool(page, 'circle');
  await gesture(page, line([300, 300], [330, 300]), { kind: 'mouse', id: 1 });
  await makePartAt(page, 150, 300);

  const inputs = page.getByTestId('dimension-input');
  await expect(inputs).toHaveCount(1);
  const before = len((await prims(page))[0]!);
  const shown = Number(await inputs.first().inputValue());
  await inputs.first().fill(String(shown * 2));
  await inputs.first().press('Enter');
  await expect.poll(async () => len((await prims(page))[0]!) / before).toBeCloseTo(2, 3);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-dimensions.png` });

  await page.keyboard.press('Escape');
  await makePartAt(page, 300, 270);
  await expect(inputs).toHaveCount(1);
  await expect(page.getByTestId('inspector')).toContainText('Circle Ø');
  const r0 = (await prims(page))[1]!.radius!;
  const d0 = Number(await inputs.first().inputValue());
  await inputs.first().fill(String(d0 * 1.5));
  await inputs.first().press('Enter');
  await expect.poll(async () => (await prims(page))[1]!.radius! / r0).toBeCloseTo(1.5, 3);

  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await prims(page))[1]!.radius! / r0).toBeCloseTo(1, 6);
});
