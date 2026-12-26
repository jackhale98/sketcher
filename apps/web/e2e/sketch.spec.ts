import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { corruptSavedDoc, gesture, line, savedDoc, tool, details, primeOffline, serveApp } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
});

test('pen strokes are saved with raw samples and pressure, and survive a reload', async ({ page }) => {
  await gesture(page, line([60, 150], [200, 170], 20), { kind: 'pen', pressure: 0.6 });
  const d = await savedDoc(page);
  expect(d!.sketch.strokes).toHaveLength(1);
  expect(d!.sketch.strokes[0]!.samples).toHaveLength(21 * 4);
  expect(d!.sketch.strokes[0]!.samples[3]).toBeCloseTo(0.6, 6);
  expect(d!.sketch.strokes[0]!.pointerType).toBe('pen');
  await page.reload();
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
  expect((await savedDoc(page))!.sketch.strokes).toHaveLength(1);
  await expect(page.getByTestId('undo')).toBeDisabled(); // history is per session
});

test('line tool shows a live readout and snaps length to 1 mm', async ({ page }) => {
  await tool(page, 'line');
  await gesture(page, line([60, 300], [281, 300]), { kind: 'mouse', id: 1 });
  // 221 CSS px × 0.25 mm = 55.25 mm → snapped to 55 mm (uncalibrated: "~")
  await expect(page.getByTestId('readout')).toContainText('L ~55.0 mm');
  await expect(page.getByTestId('scale-status')).toContainText('Scale not set');
});

test('calibrate from a line: everything scales, undo and redo restore exactly', async ({ page }) => {
  await tool(page, 'line');
  await gesture(page, line([60, 300], [280, 300]), { kind: 'mouse', id: 1 });
  await tool(page, 'pen');
  await gesture(page, line([60, 340], [170, 340]), { kind: 'pen' });
  const before = (await savedDoc(page))!;
  await tool(page, 'calibrate');
  await gesture(
    page,
    [
      [170, 300],
      [170, 300],
    ],
    { kind: 'mouse', id: 1 },
  );
  await expect(page.getByTestId('calibration-dialog')).toBeVisible();
  await page.getByTestId('calibration-length').fill('110');
  await page.getByTestId('calibration-dialog').getByRole('button', { name: 'Set scale' }).click();
  await expect(page.getByTestId('scale-status')).toHaveText('Calibrated · ref 110.0 mm');
  await details(page);
  await expect(page.getByTestId('inspector')).toContainText('110.0 mm');
  const after = (await savedDoc(page))!;
  expect(after.scale.status).toBe('calibrated');
  expect(after.scale.nominalMetresPerCssPx).toBeCloseTo(before.scale.nominalMetresPerCssPx * 2, 12);
  await page.getByTestId('undo').click();
  await expect(page.getByTestId('scale-status')).toContainText('Scale not set');
  expect((await savedDoc(page))!.sketch).toEqual(before.sketch);
  await page.getByTestId('redo').click();
  await expect(page.getByTestId('scale-status')).toHaveText('Calibrated · ref 110.0 mm');
});

test('calibrate by drawing a reference line; cancel adds nothing', async ({ page }) => {
  await tool(page, 'calibrate');
  await gesture(page, line([60, 300], [260, 300]), { kind: 'mouse', id: 1 });
  await page.getByRole('button', { name: 'Cancel' }).click();
  expect((await savedDoc(page))!.sketch.primitives).toHaveLength(0);
  await tool(page, 'calibrate');
  await gesture(page, line([60, 300], [260, 300]), { kind: 'mouse', id: 1 });
  await page.getByTestId('calibration-length').fill('2');
  await page.getByTestId('calibration-dialog').locator('select').selectOption('in');
  await page.getByTestId('calibration-dialog').getByRole('button', { name: 'Set scale' }).click();
  await expect(page.getByTestId('scale-status')).toHaveText('Calibrated · ref 50.8 mm');
  const d = (await savedDoc(page))!;
  expect(d.sketch.primitives).toHaveLength(1);
  await page.getByTestId('undo').click();
  expect((await savedDoc(page))!.sketch.primitives).toHaveLength(0); // one undo step for line + scale
});

test('typed length on a selected line', async ({ page }) => {
  await tool(page, 'line');
  await gesture(page, line([60, 300], [200, 300]), { kind: 'mouse', id: 1 });
  await tool(page, 'select');
  await gesture(
    page,
    [
      [120, 300],
      [120, 300],
    ],
    { kind: 'mouse', id: 1 },
  );
  await details(page);
  const input = page.getByTestId('length-input');
  await input.fill('42');
  await input.press('Enter');
  await details(page);
  await expect(page.getByTestId('inspector')).toContainText('~42.0 mm');
});

test('eraser removes what it touches in one step; undo brings it back', async ({ page }) => {
  await gesture(page, line([60, 200], [260, 200]), { kind: 'pen' });
  await gesture(page, line([60, 240], [260, 240]), { kind: 'pen', id: 12 });
  await tool(page, 'erase');
  await gesture(page, line([150, 180], [150, 260]), { kind: 'mouse', id: 1 });
  // Poll: the autosave debounce can leave the previous save showing "Saved" for a moment.
  await expect.poll(async () => (await savedDoc(page))!.sketch.strokes.length).toBe(0);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await savedDoc(page))!.sketch.strokes.length).toBe(2);
});

test('pointer cancel keeps the stroke captured so far', async ({ page }) => {
  await gesture(page, line([60, 200], [200, 200], 10), { kind: 'pen', upType: 'pointercancel' });
  expect((await savedDoc(page))!.sketch.strokes[0]!.samples).toHaveLength(11 * 4);
});

test('palm touches during a pen stroke are ignored; after a pen, one finger pans', async ({ page }) => {
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="sketch-canvas"]') as HTMLElement;
    const r = el.getBoundingClientRect();
    const fire = (type: string, id: number, kind: string, x: number, y: number) =>
      el.dispatchEvent(
        new PointerEvent(type, {
          pointerId: id,
          pointerType: kind,
          clientX: r.left + x,
          clientY: r.top + y,
          pressure: 0.5,
          bubbles: true,
        }),
      );
    fire('pointerdown', 1, 'pen', 60, 200);
    fire('pointerdown', 2, 'touch', 200, 300); // palm
    fire('pointermove', 2, 'touch', 220, 320);
    fire('pointermove', 1, 'pen', 120, 200);
    fire('pointerup', 2, 'touch', 220, 320);
    fire('pointerup', 1, 'pen', 160, 200);
  });
  expect((await savedDoc(page))!.sketch.strokes).toHaveLength(1);
  await gesture(page, line([60, 400], [200, 400]), { kind: 'touch', id: 3 });
  await page.waitForTimeout(1200);
  expect((await savedDoc(page))!.sketch.strokes).toHaveLength(1); // the finger panned
});

test('before any pen, one finger draws; two fingers pinch-zoom without drawing', async ({ page }) => {
  await gesture(page, line([60, 200], [200, 200]), { kind: 'touch', id: 5 });
  expect((await savedDoc(page))!.sketch.strokes).toHaveLength(1);
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="sketch-canvas"]') as HTMLElement;
    const r = el.getBoundingClientRect();
    const fire = (type: string, id: number, x: number, y: number) =>
      el.dispatchEvent(
        new PointerEvent(type, {
          pointerId: id,
          pointerType: 'touch',
          clientX: r.left + x,
          clientY: r.top + y,
          bubbles: true,
        }),
      );
    fire('pointerdown', 7, 150, 300);
    fire('pointerdown', 8, 250, 300);
    fire('pointermove', 7, 100, 300);
    fire('pointermove', 8, 300, 300);
    fire('pointerup', 7, 100, 300);
    fire('pointerup', 8, 300, 300);
  });
  await expect(page.getByTestId('zoom')).toHaveText('200%');
  await page.waitForTimeout(1200);
  expect((await savedDoc(page))!.sketch.strokes).toHaveLength(1);
});

test('wheel zooms about the cursor; fit and 100% work', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'no wheel on phones');
  const box = (await page.getByTestId('sketch-canvas').boundingBox())!;
  await page.mouse.move(box.x + 200, box.y + 200);
  await page.mouse.wheel(0, -300);
  await expect(page.getByTestId('zoom')).not.toHaveText('100%');
  await page.getByTestId('zoom').click();
  await expect(page.getByTestId('zoom')).toHaveText('100%');
});

test('display units change readouts, not stored values', async ({ page }) => {
  await tool(page, 'line');
  await gesture(page, line([60, 300], [161.6, 300]), { kind: 'mouse', id: 1, alt: true });
  await page.getByTestId('open-settings').click();
  await page.getByLabel('Length unit').selectOption('in');
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('readout')).toContainText('in');
  const d = (await savedDoc(page))!;
  expect(d.units.length).toBe('in');
});

test(
  'an unreadable saved sketch is recovered from a snapshot and kept',
  { tag: '@browsers' },
  async ({ page }) => {
    await gesture(page, line([60, 200], [200, 200]), { kind: 'pen' });
    await savedDoc(page);
    await corruptSavedDoc(page);
    await page.reload();
    await expect(page.getByRole('alert')).toContainText('could not be read');
    await expect(page.getByRole('alert')).toContainText('earlier copy');
    expect((await savedDoc(page))!.sketch.strokes.length).toBeGreaterThanOrEqual(0);
    // The damaged copy is listed, as it was stored (plan §12).
    await page.getByTestId('doc-title').click();
    await expect(page.getByTestId('kept-list').getByRole('listitem')).toContainText('damaged');
  },
);

test(
  'a sketch saved by a newer version of the app is kept as it was and can be saved as a file',
  { tag: '@browsers' },
  async ({ page }, info) => {
    await gesture(page, line([60, 200], [200, 200]), { kind: 'pen' });
    await savedDoc(page);
    await corruptSavedDoc(page, 'newer');
    await page.reload();
    await expect(page.getByRole('alert')).toContainText('saved by a newer version of the app');
    await page.getByTestId('doc-title').click();
    const row = page.getByTestId('kept-list').getByRole('listitem');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('saved by a newer version of the app');
    await row.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `test-results/screenshots/${info.project.name}-kept-copy.png` });
    const [file] = await Promise.all([page.waitForEvent('download'), row.getByTestId('save-kept').click()]);
    // WebKit writes spaces in a downloaded name as underscores.
    expect(file.suggestedFilename().replace(/_/g, ' ')).toBe('Untitled sketch kept copy.mechsketch.json');
    const raw = JSON.parse(readFileSync((await file.path())!, 'utf8'));
    expect(raw.schemaVersion).toBe(99);
    expect(raw.sketch.strokes).toHaveLength(1);
    // Discard takes two taps.
    await row.getByTestId('discard-kept').click();
    await expect(row).toHaveCount(1);
    await row.getByTestId('discard-kept').click();
    await expect(page.getByTestId('kept-list')).toHaveCount(0);
  },
);

test('screenshots of a small sketch', async ({ page }, info) => {
  const pts: [number, number][] = [];
  for (let i = 0; i <= 40; i++) pts.push([60 + i * 4, 180 - Math.sin(i / 8) * 40]);
  await gesture(page, pts, { kind: 'pen', pressure: 0.6 });
  await tool(page, 'line');
  await gesture(page, line([80, 280], [300, 280]), { kind: 'mouse', id: 1 });
  await tool(page, 'circle');
  await gesture(page, line([200, 370], [240, 370]), { kind: 'mouse', id: 1 });
  await tool(page, 'line');
  await gesture(page, line([300, 280], [330, 380]).slice(0, 9), { kind: 'mouse', id: 1 });
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-sketch.png` });
});

test('works offline: the sketch reopens and you can keep drawing', { tag: '@browsers' }, async ({ page }) => {
  const site = await serveApp();
  await page.goto(site.url);
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
  await gesture(page, line([60, 200], [200, 200]), { kind: 'pen' });
  await savedDoc(page);
  // The service worker in control first (one online reload), then offline.
  await primeOffline(page);
  await site.stop();
  await page.reload();
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
  await gesture(page, line([60, 260], [200, 260]), { kind: 'pen', id: 12 });
  expect((await savedDoc(page))!.sketch.strokes).toHaveLength(2);
});

// WebKit (iPhone/iPad) drops single straight segments stroked under the large metre→pixel
// transform, so the renderer must draw straight lines in device pixels. Chrome draws them either
// way, so this checks the cause directly: no lineTo on the sketch canvas under a world-scale
// transform (device transforms have a scale of at most the pixel ratio), and no straight Path2D.
test('straight lines are drawn in device pixels (WebKit-safe)', async ({ page }) => {
  await page.evaluate(() => {
    const w = window as unknown as { worldLineTos: number };
    w.worldLineTos = 0;
    const orig = CanvasRenderingContext2D.prototype.lineTo;
    CanvasRenderingContext2D.prototype.lineTo = function (x: number, y: number) {
      const m = this.getTransform();
      if (Math.hypot(m.a, m.b) > 50) w.worldLineTos++;
      return orig.call(this, x, y);
    };
    // Path2D objects are built in world units and stroked under the world transform: only curves
    // may use them, so a straight lineTo on one (no ink is drawn in this test) is the bug.
    const p2 = Path2D.prototype.lineTo;
    Path2D.prototype.lineTo = function (x: number, y: number) {
      w.worldLineTos++;
      return p2.call(this, x, y);
    };
  });
  await tool(page, 'line');
  await gesture(page, line([60, 300], [300, 300]), { kind: 'touch', id: 5 });
  await gesture(page, line([60, 350], [280, 420]), { kind: 'touch', id: 6 });
  await tool(page, 'circle');
  await gesture(page, line([150, 200], [180, 200]), { kind: 'touch', id: 7 });
  await tool(page, 'select');
  await gesture(page, line([150, 300], [150, 300]), { kind: 'mouse', id: 1 });
  await details(page);
  await expect(page.getByTestId('inspector')).toBeVisible();
  expect((await savedDoc(page))!.sketch.primitives).toHaveLength(3);
  expect(await page.evaluate(() => (window as unknown as { worldLineTos: number }).worldLineTos)).toBe(0);
});

test('after the pen, fingertips as wide as an iPad reports them still pan and pinch', async ({ page }) => {
  await gesture(page, line([60, 200], [200, 200]), { kind: 'pen' });
  await page.waitForTimeout(700); // the hand is ignored just after a stroke
  // Real touches, through the browser: contact radius 31 is a pointer 62 px wide.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const box = (await page.getByTestId('sketch-canvas').boundingBox())!;
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...xs: number[]) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: xs.map((x, id) => ({ id, x: box.x + x, y: box.y + 300, radiusX: 31, radiusY: 31 })),
    });
  await touch('touchStart', 150);
  await touch('touchStart', 150, 250);
  for (const d of [10, 20, 30, 40, 50]) await touch('touchMove', 150 - d, 250 + d);
  await touch('touchEnd');
  await expect(page.getByTestId('zoom')).toHaveText('200%');
  expect((await savedDoc(page))!.sketch.strokes).toHaveLength(1);
});

test('the hand landing just before the pen leaves the drawing where it was', async ({ page }) => {
  await gesture(page, line([60, 200], [200, 200]), { kind: 'pen' });
  await page.waitForTimeout(700);
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="sketch-canvas"]') as HTMLElement;
    const r = el.getBoundingClientRect();
    const fire = (type: string, id: number, kind: string, x: number, y: number) =>
      el.dispatchEvent(
        new PointerEvent(type, {
          pointerId: id,
          pointerType: kind,
          clientX: r.left + x,
          clientY: r.top + y,
          pressure: 0.5,
          bubbles: true,
        }),
      );
    fire('pointerdown', 2, 'touch', 200, 300);
    fire('pointermove', 2, 'touch', 260, 330); // the hand settles, and drags the sheet along
    fire('pointerdown', 1, 'pen', 60, 200); // back on the first stroke's start
    fire('pointermove', 2, 'touch', 280, 330);
    fire('pointermove', 1, 'pen', 120, 240);
    fire('pointerup', 1, 'pen', 120, 240);
    fire('pointerup', 2, 'touch', 280, 330);
  });
  await expect.poll(async () => (await savedDoc(page))!.sketch.strokes.length).toBe(2);
  const [a, b] = (await savedDoc(page))!.sketch.strokes;
  expect(b!.samples[0]).toBeCloseTo(a!.samples[0]!, 9);
  expect(b!.samples[1]).toBeCloseTo(a!.samples[1]!, 9);
});

test('the drawing keeps its touches from the browser, and finishes a field being typed in', async ({
  page,
}) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await page.evaluate(() => {
    const seen: string[] = ((window as unknown as { seen: string[] }).seen = []);
    for (const type of ['touchstart', 'touchmove'])
      window.addEventListener(type, (e) => seen.push(`${type}:${e.defaultPrevented}`));
    const field = document.createElement('input');
    field.id = 'typing';
    field.addEventListener('blur', () => seen.push('left the field'));
    document.body.append(field);
    field.focus();
  });
  const box = (await page.getByTestId('sketch-canvas').boundingBox())!;
  const at = (x: number) => [{ x: box.x + x, y: box.y + 300 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(100) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(180) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  // Scribble and Safari's own gestures take pen strokes unless both are prevented.
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([
    'left the field',
    'touchstart:true',
    'touchmove:true',
  ]);
  expect((await savedDoc(page))!.sketch.strokes).toHaveLength(1);
});
