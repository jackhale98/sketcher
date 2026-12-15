import { expect, test, type Page } from '@playwright/test';
import { details, gesture, savedDoc, tap, tool } from './helpers';

/**
 * Owner case: a pen-drawn pinion with two opposing pen-drawn racks; a link on each rack drives a
 * rocker. Hand-drawn racks are a little off the circle: they mesh where they are drawn.
 */

const ring = (c: [number, number], r: number): [number, number][] =>
  Array.from({ length: 41 }, (_, k) => {
    const t = (2 * Math.PI * k) / 40;
    const rr = r + 0.5 * Math.sin(k * 1.9);
    return [c[0] + rr * Math.cos(t), c[1] - rr * Math.sin(t)];
  });

async function part(page: Page, x: number, y: number) {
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
});

test('two opposing racks on a pen-drawn pinion, each pushing a link and rocker; driven, it runs', async ({
  page,
}, info) => {
  // Pinion r 30 px at (200,250); racks at y 218 (above) and 283 (below), drawn by hand.
  await tool(page, 'pen');
  await gesture(page, ring([200, 250], 30), { kind: 'pen', id: 3 });
  await gesture(
    page,
    [
      [110, 218],
      [200, 219],
      [290, 218],
    ],
    { kind: 'pen', id: 3 },
  );
  await gesture(
    page,
    [
      [110, 283],
      [200, 282],
      [290, 283],
    ],
    { kind: 'pen', id: 3 },
  );
  // A link and a rocker on each rack (Line tool).
  await tool(page, 'line');
  await gesture(
    page,
    [
      [290, 283],
      [310, 310],
      [330, 340],
    ],
    { kind: 'mouse', id: 1 },
  );
  await gesture(
    page,
    [
      [330, 340],
      [345, 340],
      [360, 340],
    ],
    { kind: 'mouse', id: 1 },
  );
  await gesture(
    page,
    [
      [110, 218],
      [90, 190],
      [70, 160],
    ],
    { kind: 'mouse', id: 1 },
  );
  await gesture(
    page,
    [
      [70, 160],
      [55, 160],
      [40, 160],
    ],
    { kind: 'mouse', id: 1 },
  );
  for (const [x, y] of [
    [230, 250],
    [150, 218],
    [150, 283],
    [310, 310],
    [345, 340],
    [90, 190],
    [55, 160],
  ] as const)
    await part(page, x, y);

  await tool(page, 'joint');
  await page.locator('[data-joint-mode="rack"]').click();
  await tap(page, 170, 250); // the pinion's ink (left side)
  await tap(page, 250, 218); // the upper rack
  await tap(page, 230, 250); // the pinion again (right side)
  await tap(page, 250, 283); // the lower rack
  type D = { model: { joints: { kind: string }[] } };
  await expect
    .poll(
      async () =>
        ((await savedDoc(page)) as unknown as D).model.joints.filter((j) => j.kind === 'rackPinion').length,
    )
    .toBe(2);

  // Links pinned to the racks and the rockers; rockers to the ground.
  await page.locator('[data-joint-mode="pin"]').click();
  for (const [x, y] of [
    [290, 283],
    [330, 340],
    [360, 340],
    [110, 218],
    [70, 160],
    [40, 160],
  ] as const)
    await tap(page, x, y);
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');

  // Drive the pinion: both racks slide, both rockers swing, nothing stops.
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await tap(page, 230, 250);
  await details(page);
  await page
    .getByTestId('part-joints')
    .getByRole('listitem')
    .filter({ hasText: 'Pin to ground' })
    .getByTestId('drive-joint')
    .click();
  await page.getByTestId('motion-from').fill('-20');
  await page.getByTestId('motion-to').fill('20');
  await page.getByTestId('motion-steps').fill('20');
  await page.getByTestId('motion-apply').click();
  await expect(page.getByTestId('study-stop')).toHaveCount(0);
  await expect(page.getByTestId('study-limits')).toHaveCount(0);
  await page.getByTestId('study-slider').fill('20');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-two-racks.png` });
});

test('pictures: Ctrl/⌘+V pastes one onto the sheet, and a dropped file is added too', async ({ page }) => {
  const add = (kind: 'paste' | 'drop') =>
    page.evaluate(async (kind) => {
      // A 2×2 PNG made in the page.
      const c = document.createElement('canvas');
      c.width = c.height = 2;
      const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), 'image/png'));
      const dt = new DataTransfer();
      dt.items.add(new File([blob], 'clip.png', { type: 'image/png' }));
      if (kind === 'paste')
        window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
      else window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, kind);
  type D = { underlays: unknown[] };
  await add('paste');
  await expect.poll(async () => ((await savedDoc(page)) as unknown as D).underlays.length).toBe(1);
  await add('drop');
  await expect.poll(async () => ((await savedDoc(page)) as unknown as D).underlays.length).toBe(2);
});
