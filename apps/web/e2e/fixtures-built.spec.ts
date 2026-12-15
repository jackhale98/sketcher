import { expect, test, type Page } from '@playwright/test';
import { details, gesture, line, tap, tool } from './helpers';

/**
 * M4 exit: the reference mechanisms (plan §9.10, fixtures/mechanisms) built and driven through
 * the app at every screen size, the way the owner would. Numbers are checked against independent
 * values in the solver fixtures; here the point is the workflow and that failures are visible.
 * Coordinates are canvas CSS px (0.25 mm per px uncalibrated).
 */

async function lines(page: Page, segs: [[number, number], [number, number]][]) {
  await tool(page, 'line');
  for (const [a, b] of segs) await gesture(page, line(a, b), { kind: 'mouse', id: 1 });
}

async function circle(page: Page, c: [number, number], r: number) {
  await tool(page, 'circle');
  await gesture(page, line(c, [c[0] + r, c[1]]), { kind: 'mouse', id: 1 });
}

async function makePart(page: Page, x: number, y: number) {
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await tap(page, x, y);
  await details(page);
  await page.getByTestId('make-part').click();
}

async function joint(page: Page, mode: string, taps: [number, number][]) {
  await tool(page, 'joint');
  await page.locator(`[data-joint-mode="${mode}"]`).click();
  for (const [x, y] of taps) await tap(page, x, y);
}

/** Select a part, Drive its pin to ground, and run a full turn in 36 steps. */
async function driveFullTurn(page: Page, part: [number, number]) {
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await tap(page, ...part);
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
  await expect(page.getByTestId('study-position')).toContainText('/37');
}

async function runsClean(page: Page) {
  await page.getByTestId('study-slider').fill('36');
  await expect(page.getByTestId('study-position')).toHaveText('37/37 · 360.0°');
  await expect(page.getByTestId('study-stop')).toHaveCount(0);
  await expect(page.getByTestId('study-limits')).toHaveCount(0);
  await expect(page.getByTestId('mechanism-status')).toHaveText('Driven');
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
});

test('slider-crank: crank, rod, block on a guide; a full turn', async ({ page }, info) => {
  await lines(page, [
    [
      [100, 300],
      [100, 260],
    ],
    [
      [100, 260],
      [220, 300],
    ],
    [
      [160, 330],
      [320, 330],
    ], // guide (loose ink is ground)
  ]);
  await circle(page, [220, 300], 16);
  await makePart(page, 100, 280);
  await makePart(page, 160, 280);
  await makePart(page, 220, 284);
  await joint(page, 'pin', [
    [100, 300],
    [100, 260],
    [220, 300],
  ]);
  await joint(page, 'slider', [
    [236, 300],
    [300, 330],
  ]);
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
  await driveFullTurn(page, [100, 280]);
  await runsClean(page);
  await page.getByTestId('study-slider').fill('9');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-built-slider-crank.png` });
});

test('external gear pair: two touching pitch circles; driving one turns both', async ({ page }, info) => {
  await circle(page, [120, 300], 40);
  await circle(page, [200, 300], 40);
  await makePart(page, 120, 260);
  await makePart(page, 200, 260);
  await joint(page, 'gear', [
    [120, 260],
    [200, 260],
  ]);
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
  await driveFullTurn(page, [120, 260]);
  await runsClean(page);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-built-gears.png` });
});

test('quick-return: a crank pin in a slotted lever; a full turn', async ({ page }, info) => {
  await lines(page, [
    [
      [180, 380],
      [180, 180],
    ], // lever, pivoted at its foot
    [
      [140, 300],
      [180, 300],
    ], // crank, its tip on the lever
    [
      [140, 300],
      [118, 322],
    ], // ground mark at the crank pivot (loose)
  ]);
  await makePart(page, 180, 340);
  await makePart(page, 160, 300);
  await joint(page, 'pin', [
    [180, 380],
    [140, 300],
  ]);
  await joint(page, 'slot', [
    [180, 300],
    [180, 220],
  ]);
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
  await driveFullTurn(page, [160, 300]);
  await runsClean(page);
  await page.getByTestId('study-slider').fill('12');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-built-quick-return.png` });
});

test('parallelogram four-bar: the change point stops the motion, visibly, not with a jump', async ({
  page,
}, info) => {
  await lines(page, [
    [
      [100, 300],
      [100, 260],
    ],
    [
      [100, 260],
      [260, 260],
    ],
    [
      [260, 260],
      [260, 300],
    ],
  ]);
  await makePart(page, 100, 280);
  await makePart(page, 180, 260);
  await makePart(page, 260, 280);
  await joint(page, 'pin', [
    [100, 300],
    [100, 260],
    [260, 260],
    [260, 300],
  ]);
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
  await driveFullTurn(page, [100, 280]);
  // Stopped at the change point, or on passing it (where it could go two ways): either way, said.
  await expect(page.getByTestId('study-stop')).toContainText(
    /Locks at step \d+ of \d+ .*: the links line up there/,
  );
  await expect(page.getByTestId('study-stop')).toContainText('singular position'); // under Why
  await page.getByTestId('study-slider').fill('36');
  await expect(page.getByTestId('canvas-step-warning')).toContainText('Motion stopped before this step');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-built-change-point.png` });
});

test('parallel cranks: a third crank is redundant, and the status says so', async ({ page }) => {
  await lines(page, [
    [
      [100, 300],
      [100, 260],
    ],
    [
      [180, 300],
      [180, 260],
    ],
    [
      [260, 300],
      [260, 260],
    ],
    [
      [100, 260],
      [260, 260],
    ],
  ]);
  await makePart(page, 100, 280);
  await makePart(page, 180, 280);
  await makePart(page, 260, 280);
  await makePart(page, 140, 260);
  await joint(page, 'pin', [
    [100, 300],
    [180, 300],
    [260, 300],
    [100, 260],
    [180, 260],
    [260, 260],
  ]);
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF · 1 redundant');
});

test('crossed belt between two pulleys; driving one turns the other the opposite way (ADR-014)', async ({
  page,
}, info) => {
  await circle(page, [100, 300], 40);
  await circle(page, [260, 300], 20);
  await makePart(page, 100, 260);
  await makePart(page, 260, 280);
  await joint(page, 'crossed', [
    [100, 260],
    [260, 280],
  ]);
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
  await driveFullTurn(page, [100, 260]);
  await runsClean(page);
  await page.getByTestId('study-slider').fill('6');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-built-belt.png` });
});

test('rack and pinion: pitch circle and a rack line on its own part; the rack slides (ADR-014)', async ({
  page,
}, info) => {
  await circle(page, [180, 260], 40);
  await tool(page, 'line');
  await gesture(page, line([60, 300], [320, 300], 6), { kind: 'mouse', id: 1, alt: true });
  await gesture(page, line([60, 316], [320, 316], 6), { kind: 'mouse', id: 1, alt: true });
  await makePart(page, 180, 220);
  // The rack: both lines, one part.
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await gesture(page, [[90, 300]], { kind: 'mouse', id: 1 });
  await gesture(page, [[90, 316]], { kind: 'mouse', id: 1, shift: true });
  await details(page);
  await page.getByTestId('make-part').click();
  await joint(page, 'rack', [
    [180, 220],
    [270, 300],
  ]);
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
  await driveFullTurn(page, [180, 220]);
  // A whole turn of a 40 px pinion runs the rack 2π·r: well past its drawn length is fine.
  await runsClean(page);
  await page.getByTestId('study-slider').fill('6');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-built-rack.png` });
});
