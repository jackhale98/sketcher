import { expect, test, type Page } from '@playwright/test';
import { details, gesture, tap, tool } from './helpers';

/**
 * Screenshots for the landing page (public/about). Not a test: run with LANDING_SHOTS=1, then
 * `python3 scripts/landing_images.py` converts them. Real app, real solver, nothing staged.
 */
test.skip(!process.env.LANDING_SHOTS, 'landing page screenshots only');

const wobble = (a: [number, number], b: [number, number], amp = 2): [number, number][] =>
  Array.from({ length: 15 }, (_, k) => {
    const t = k / 14;
    const n = k === 0 || k === 14 ? 0 : amp * Math.sin(k * 1.9);
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy);
    return [a[0] + dx * t - (dy / l) * n, a[1] + dy * t + (dx / l) * n];
  });

async function makePartAt(page: Page, x: number, y: number) {
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await tap(page, x, y);
  await details(page);
  await page.getByTestId('make-part').click();
}

test('a hand-drawn six-bar: crank-rocker driving a slider, pinned, traced and driven', async ({
  page,
}, info) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
  // A sketch drawn at full size, so lengths read true (no "~" for an unknown scale).
  await page.getByTestId('open-settings').click();
  await page.getByLabel('Scale for the new sketch').selectOption({ label: 'Drawn at 1:1' });
  await page.getByTestId('new-sketch').click();
  await page.getByTestId('open-settings').click();
  const title = page.getByTestId('settings').getByRole('textbox', { name: 'Title' });
  await title.fill('Pump linkage');
  await title.press('Tab');
  await page.getByRole('button', { name: 'Close' }).click();
  const phone = info.project.name === 'phone';
  const k = phone ? 1 : 1.7;
  const cw = (await page.getByTestId('sketch-canvas').boundingBox())!.width;
  const ox = phone ? 0 : cw / 2 + 40 - k * 190;
  const oy = phone ? 0 : 330 - k * 320;
  const p = (x: number, y: number): [number, number] => [ox + k * x, oy + k * y];
  // Ground pivots A, B; crank 40, coupler 150, rocker 120 (Grashof: the crank turns fully);
  // a rod of 120 from the rocker's tip to a block sliding on a guide.
  const A = p(60, 380);
  const B = p(200, 380);
  const C1 = p(60, 340);
  const d = Math.hypot(B[0] - C1[0], B[1] - C1[1]);
  const [cl, rl, rod] = [150 * k, 120 * k, 120 * k];
  const a = (cl ** 2 - rl ** 2 + d * d) / (2 * d);
  const h = Math.sqrt(cl ** 2 - a * a);
  const ux = (B[0] - C1[0]) / d;
  const uy = (B[1] - C1[1]) / d;
  const C2: [number, number] = [C1[0] + a * ux + h * uy, C1[1] + a * uy - h * ux];
  const gy = oy + k * 280;
  const S: [number, number] = [C2[0] + Math.sqrt(rod ** 2 - (gy - C2[1]) ** 2), gy];
  await tool(page, 'pen');
  await gesture(page, wobble(p(30, 394), p(230, 394), 1), { kind: 'pen', id: 3 }); // the frame
  await gesture(page, wobble(A, C1), { kind: 'pen', id: 3 });
  await gesture(page, wobble(C1, C2), { kind: 'pen', id: 3 });
  await gesture(page, wobble(C2, B), { kind: 'pen', id: 3 });
  await gesture(page, wobble(C2, S), { kind: 'pen', id: 3 });
  await tool(page, 'line');
  await gesture(
    page,
    [
      [S[0] - 50 * k, gy + 14 * k],
      [S[0] + 50 * k, gy + 14 * k],
    ],
    { kind: 'pen', id: 3, alt: true },
  );
  await tool(page, 'circle');
  await gesture(page, [S, [S[0] + 12 * k, S[1]]], { kind: 'pen', id: 3, alt: true });
  const mid = (u: [number, number], v: [number, number]): [number, number] => [
    (u[0] + v[0]) / 2,
    (u[1] + v[1]) / 2,
  ];
  await makePartAt(page, ...mid(A, C1));
  await makePartAt(page, ...mid(C1, C2));
  await makePartAt(page, ...mid(C2, B));
  await makePartAt(page, ...mid(C2, S));
  await makePartAt(page, S[0], S[1] + 12 * k);
  await tool(page, 'joint');
  await page.locator('[data-joint-mode="pin"]').click();
  for (const q of [A, C1, C2, B, S]) await tap(page, ...q);
  await page.locator('[data-joint-mode="slider"]').click();
  await tap(page, S[0] + 12 * k, S[1]);
  await tap(page, S[0] + 40 * k, gy + 14 * k);
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
  // A point on the coupler: its curve is traced.
  await tool(page, 'measure');
  await page.locator('[data-measure-mode="position"]').click();
  await tap(page, ...mid(C1, C2));
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await tap(page, ...mid(A, C1));
  await details(page);
  await page
    .getByTestId('part-joints')
    .getByRole('listitem')
    .filter({ hasText: 'Pin to ground' })
    .getByTestId('drive-joint')
    .click();
  await page.getByTestId('motion-from').fill('0');
  await page.getByTestId('motion-to').fill('360');
  await page.getByTestId('motion-apply').click();
  await expect(page.getByTestId('study-stop')).toHaveCount(0);
  await page.getByTestId('study-slider').fill('20');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `test-results/landing/${info.project.name}-six-bar.png` });

  // The range dial on the crank's pin.
  await page.getByTestId('study-panel').getByRole('button', { name: 'Close motion' }).click();
  await tap(page, ...mid(A, C1));
  await details(page);
  await page
    .getByTestId('part-joints')
    .getByRole('listitem')
    .filter({ hasText: 'Pin to ground' })
    .getByTestId('joint-range')
    .click();
  await page.getByTestId('range-max').fill('150');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `test-results/landing/${info.project.name}-range-dial.png` });
});
