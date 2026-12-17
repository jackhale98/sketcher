import { expect, test, type Page } from '@playwright/test';
import { denseSketch } from './perf-doc';

/**
 * Performance regression checks (M8 task 6, plan §14.4). The budgets are for a mid-range phone;
 * here they guard against regressions on the CI machine (headless Chrome, software rendering), and
 * the figures are printed for docs/testing/performance.md. Redraw times are the app's own
 * `sketch:scene` and `sketch:overlay` performance measures; start-up is its `sketcher:ready` mark.
 */

const FRAME_60 = 1000 / 60;
const FRAME_30 = 1000 / 30;

async function openDense(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
  await page.getByTestId('doc-title').click();
  await page
    .getByTestId('sketches')
    .locator('input[type=file]')
    .setInputFiles({
      name: 'dense.mechsketch.json',
      mimeType: 'application/json',
      buffer: Buffer.from(denseSketch()),
    });
  await expect(page.getByTestId('doc-title')).toContainText('Dense sketch', { timeout: 30_000 });
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 30_000 });
}

async function times(
  page: Page,
  name: string,
): Promise<{ n: number; median: number; p95: number; max: number }> {
  const d = await page.evaluate(
    (n) =>
      performance
        .getEntriesByName(n)
        .map((e) => e.duration)
        .sort((a, b) => a - b),
    name,
  );
  const q = (p: number) => d[Math.min(d.length - 1, Math.floor(p * d.length))] ?? Number.NaN;
  return { n: d.length, median: q(0.5), p95: q(0.95), max: d[d.length - 1] ?? Number.NaN };
}
const show = (label: string, t: { n: number; median: number; p95: number; max: number }) =>
  console.log(
    `PERF ${label}: n=${t.n} median ${t.median.toFixed(1)} ms, p95 ${t.p95.toFixed(1)} ms, max ${t.max.toFixed(1)} ms`,
  );

test.describe.configure({ timeout: 120_000 });

test('pan and zoom with 5,000 strokes on screen: 60 fps typical, never under 30', async ({ page }, info) => {
  await openDense(page);
  await page.evaluate(() => performance.clearMeasures('sketch:scene'));
  const c = (await page.getByTestId('sketch-canvas').boundingBox())!;
  const mx = c.x + c.width / 2;
  const my = c.y + c.height / 2;
  await page.mouse.move(mx, my);
  for (let i = 0; i < 40; i++) {
    await page.mouse.wheel(0, i < 20 ? -60 : 60);
    await page.waitForTimeout(30);
  }
  await page.mouse.down({ button: 'middle' });
  for (let i = 0; i < 40; i++) {
    await page.mouse.move(mx + i * 6, my + i * 3);
    await page.waitForTimeout(16);
  }
  await page.mouse.up({ button: 'middle' });
  await page.waitForTimeout(300);
  const t = await times(page, 'sketch:scene');
  show(`${info.project.name} pan/zoom 5,000 strokes`, t);
  expect(t.n).toBeGreaterThan(40);
  expect(t.median, 'typical redraw within a 60 fps frame').toBeLessThan(FRAME_60);
  expect(t.p95, 'slow redraws still at 30 fps or better').toBeLessThan(FRAME_30);
});

test('drawing over 5,000 strokes: the live ink adds no frame', async ({ page }, info) => {
  await openDense(page);
  await page.evaluate(() => {
    performance.clearMeasures('sketch:overlay');
    performance.clearMeasures('sketch:scene');
  });
  // A real stroke, one pointer move per frame (as a hand would give them).
  const c = (await page.getByTestId('sketch-canvas').boundingBox())!;
  await page.mouse.move(c.x + 80, c.y + 200);
  await page.mouse.down();
  for (let i = 1; i <= 60; i++) {
    await page.mouse.move(c.x + 80 + i * 4, c.y + 200 + Math.sin(i / 6) * 40);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  await page.waitForTimeout(200);
  const ink = await times(page, 'sketch:overlay');
  const commit = await times(page, 'sketch:scene');
  show(`${info.project.name} live ink over 5,000 strokes`, ink);
  show(`${info.project.name} stroke commit redraw`, commit);
  expect(ink.n).toBeGreaterThan(10);
  // The live stroke is drawn on its own layer: well inside one frame, every time.
  expect(ink.max, 'live ink inside half a 60 fps frame').toBeLessThan(FRAME_60 / 2);
  expect(commit.max, 'the redraw when the stroke lands').toBeLessThan(FRAME_30);
});

test('cold offline start with a 5,000-stroke sketch open: under 2 s to a drawn sketch', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'one size is enough for start-up');
  await openDense(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId('doc-title')).toContainText('Dense sketch', { timeout: 15_000 });
  await expect
    .poll(() => page.evaluate(() => performance.getEntriesByName('sketch:scene').length))
    .toBeGreaterThan(0);
  const { ready, drawn } = await page.evaluate(() => {
    const r = performance.getEntriesByName('sketcher:ready')[0]!;
    const s = performance.getEntriesByName('sketch:scene')[0]!;
    return { ready: r.startTime, drawn: s.startTime + s.duration };
  });
  console.log(
    `PERF cold offline start, 5,000 strokes: ready ${ready.toFixed(0)} ms, first drawing ${drawn.toFixed(0)} ms`,
  );
  expect(drawn, 'from navigation to the sketch on screen').toBeLessThan(2000);
  await context.setOffline(false);
});
