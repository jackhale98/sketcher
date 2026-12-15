import { expect, test, type Page } from '@playwright/test';
import { details, gesture, line, savedDoc, tap, tool } from './helpers';

/** Owner feedback (G3): the range dial, and Move/Rotate buttons that move the whole mechanism. */

type Doc = {
  model: {
    joints: { kind: string; limits?: { min?: number; max?: number } }[];
    drivers: { law: { kind: string; start: number; end: number } }[];
    bodies: { name: string; pose: { x: number; y: number; theta: number } }[];
  };
};
const doc = async (page: Page) => (await savedDoc(page)) as unknown as Doc;

/** A crank (100,300)→(100,240) made a part and pinned to the ground at its lower end. */
async function crank(page: Page) {
  await tool(page, 'line');
  await gesture(page, line([100, 300], [100, 240]), { kind: 'mouse', id: 1 });
  await tool(page, 'select');
  await tap(page, 100, 270);
  await details(page);
  await page.getByTestId('make-part').click();
  await tool(page, 'joint');
  await page.locator('[data-joint-mode="pin"]').click();
  await tap(page, 100, 300);
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await tap(page, 100, 270);
  await details(page);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
});

test('drag the Stop handle round the dial; Set saves the range and Drive uses it', async ({ page }, info) => {
  await crank(page);
  await page.getByTestId('part-joints').getByTestId('joint-range').click();
  const dial = page.getByTestId('range-dial');
  await expect(dial).toBeVisible();
  await expect(page.getByTestId('range-min')).toHaveValue('0');
  await expect(page.getByTestId('range-max')).toHaveValue('90');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-range-dial.png` });

  // The arm points up (the crank); Stop sits a quarter turn anticlockwise, on the left. Drag it on
  // round through the bottom to the right: three quarters of a turn.
  const svg = (await dial.locator('svg').boundingBox())!;
  const cx = svg.x + svg.width / 2;
  const cy = svg.y + svg.height / 2;
  const r = (78 / 260) * svg.width;
  const knob = (await page.getByTestId('dial-to').locator('.knob').boundingBox())!;
  await page.mouse.move(knob.x + knob.width / 2, knob.y + knob.height / 2);
  await page.mouse.down();
  for (let a = 180; a <= 360; a += 15) {
    const t = (a * Math.PI) / 180;
    await page.mouse.move(cx + r * Math.cos(t), cy - r * Math.sin(t));
  }
  await expect(page.getByTestId('range-max')).toHaveValue('270');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-range-dial-drag.png` });
  await page.mouse.up();
  await page.getByTestId('range-apply').click();
  await expect(dial).toHaveCount(0);
  await expect
    .poll(async () => (await doc(page)).model.joints[0]!.limits)
    .toEqual({ min: 0, max: expect.closeTo((3 * Math.PI) / 2, 9) });

  await details(page);
  await page.getByTestId('part-joints').getByTestId('drive-joint').click();
  await expect(page.getByTestId('motion-to')).toHaveValue('270');
  const law = (await doc(page)).model.drivers[0]!.law;
  expect(law.start).toBeCloseTo(0, 9);
  expect(law.end).toBeCloseTo((3 * Math.PI) / 2, 9);
});

test('Rotate turns a pinned crank about its pin; Move is stopped by the pin and says so', async ({
  page,
}) => {
  await crank(page);
  await expect(page.getByTestId('inspector')).toContainText('through the mechanism, about its pin');
  await page.getByLabel('Rotate by degrees').fill('90');
  await page.getByRole('button', { name: 'Rotate', exact: true }).click();
  await expect.poll(async () => (await doc(page)).model.bodies[1]!.pose.theta).toBeCloseTo(Math.PI / 2, 2);
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
  await page.getByLabel('Move by x').fill('10');
  await page.getByTestId('move-by').click();
  await expect(page.getByRole('alert')).toContainText('The joints only allow part of that move');
});

test('Check for update says what it found', async ({ page }) => {
  await page.getByTestId('open-settings').click();
  await page.getByTestId('check-update').click();
  await expect(page.getByTestId('update-status')).toHaveText(
    /Up to date|ready|Downloading|not available|cannot install|Could not reach/,
  );
});

test('play runs to the end and back; Stop driving frees the joint', async ({ page }) => {
  await crank(page);
  await page.getByTestId('part-joints').getByTestId('drive-joint').click();
  await page.getByTestId('motion-to').fill('90');
  await page.getByTestId('motion-steps').fill('20');
  await page.getByTestId('motion-apply').click();
  await page.getByTestId('study-slider').fill('18');
  await page.getByTestId('study-play').click();
  await page.waitForTimeout(450);
  await page.getByTestId('study-play').click();
  // From step 19 of 21 it went on to the end and turned back, not round to the start.
  const at = Number((await page.getByTestId('study-position').innerText()).split('/')[0]);
  expect(at).toBeGreaterThan(8);
  expect(at).toBeLessThan(20);

  await page.getByTestId('motion-undrive').click();
  await expect(page.getByTestId('study-panel')).toHaveCount(0);
  await expect.poll(async () => (await doc(page)).model.drivers.length).toBe(0);
  await details(page);
  await expect(page.getByTestId('part-joints').getByTestId('drive-joint')).toBeVisible();
  await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
});
