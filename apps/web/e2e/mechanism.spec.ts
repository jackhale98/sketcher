import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { details, gesture, line, savedDoc, tap, tool, jointMode } from './helpers';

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
  await jointMode(page, 'pin');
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
  await jointMode(page, 'pin');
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
  await page.keyboard.press('Escape'); // phones: the open details cover the crank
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

test('M5 plots: velocity, angular velocity and acceleration over a motion, stacked; time axis; tap a plot to go there', async ({
  page,
}, info) => {
  await fourBar(page);
  await tool(page, 'measure');
  await page.locator('[data-measure-mode="position"]').click();
  await tap(page, 165, 220);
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
  await page.getByTestId('motion-steps').fill('72');
  await page.getByTestId('motion-apply').click();
  const add = page.getByTestId('plot-add');
  const labels = await add.locator('option').allTextContents();
  // With no other measurement, the point's speed is plotted first.
  await expect(page.getByTestId('plot-title').first()).toContainText(/ speed/);
  await add.selectOption({ label: 'Part 1 angular velocity' });
  await add.selectOption({ label: labels.find((l) => / acceleration$/.test(l) && !l.startsWith('Part'))! });
  await expect(page.getByTestId('plot')).toHaveCount(3);
  // The crank turns at the input speed: 60 rpm = 360°/s, at every step.
  const crank = page.getByTestId('plot-title').filter({ hasText: 'Part 1 angular velocity' });
  await expect(crank).toContainText('360 °/s');
  await page.getByTestId('plot-speed').fill('30');
  await expect(crank).toContainText('180 °/s');
  // Against time: one turn at 30 rpm takes 2 s.
  await page.getByTestId('plot-time').click();
  await expect(page.getByTestId('plot').first()).toContainText('2 s');
  // Tap the middle of a plot: the model goes to about half-way.
  await page.getByTestId('plot').nth(1).scrollIntoViewIfNeeded();
  const box = (await page.getByTestId('plot').nth(1).boundingBox())!;
  await page.mouse.click(box.x + 58 + (box.width - 68) / 2, box.y + 40);
  await expect(page.getByTestId('study-position')).toContainText('37/73');
  await page.getByTestId('study-panel').evaluate((el) => (el.scrollTop = 0));
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-plots.png` });

  // CSV: read back by Python's csv module (an external reader), every row the same width.
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-csv').click()]);
  expect(file.suggestedFilename()).toBe('Untitled sketch - Motion 1.csv');
  const path = info.outputPath('probes.csv');
  await file.saveAs(path);
  const out = JSON.parse(
    execFileSync('python3', [
      '-c',
      `import csv,json,sys
rows=[r for r in csv.reader(open(sys.argv[1],newline='',encoding='utf-8')) if r and not r[0].startswith('#')]
head=rows[0]; data=rows[1:]
w=head.index('Part 1 angular velocity (°/s)')
print(json.dumps({'n':len(data),'widths':sorted({len(r) for r in data}),'cols':len(head),'w':[float(r[w]) for r in data],'time':head[3]}))`,
      path,
    ]).toString(),
  );
  expect(out.n).toBe(73);
  expect(out.widths).toEqual([out.cols]);
  expect(out.time).toBe('time (s)');
  for (const w of out.w) expect(w).toBeCloseTo(180, 6);

  // SVG and PDF with the coupler point's path and the links at 8 steps, read by outside tools.
  await page.getByTestId('open-settings').click();
  const s = page.getByTestId('settings');
  await expect(s.getByTestId('export-traces')).toBeChecked();
  await s.getByTestId('export-positions').check();
  await s.getByTestId('export-positions').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-export-options.png` });
  const [svgFile] = await Promise.all([page.waitForEvent('download'), s.getByTestId('export-svg').click()]);
  const svgPath = info.outputPath('motion.svg');
  await svgFile.saveAs(svgPath);
  const counts = JSON.parse(
    execFileSync('python3', [
      '-c',
      `import sys,json,xml.etree.ElementTree as E
r=E.parse(sys.argv[1]).getroot()
print(json.dumps({c: sum(1 for e in r.iter() if e.get('class')==c) for c in ('trace','ghost')}))`,
      svgPath,
    ]).toString(),
  );
  // One closed coupler curve; three moving links (segments) at 8 steps.
  expect(counts).toEqual({ trace: 1, ghost: 24 });
  execFileSync('rsvg-convert', ['-w', '700', '-o', info.outputPath('motion-svg.png'), svgPath]);
  const [pdfFile] = await Promise.all([page.waitForEvent('download'), s.getByTestId('export-pdf').click()]);
  const pdfPath = info.outputPath('motion.pdf');
  await pdfFile.saveAs(pdfPath);
  execFileSync('qpdf', ['--check', pdfPath]);
  const text = execFileSync('pdftotext', ['-layout', pdfPath, '-']).toString();
  expect(text).toContain('Motion 1, step 37 of 73');
  expect(text).toContain('red: point paths');
  expect(text).toContain('grey: moving parts at 8 steps');
  execFileSync('pdftoppm', ['-png', '-r', '60', '-singlefile', pdfPath, info.outputPath('motion-pdf')]);
});
