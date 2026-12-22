import { deflateSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { canvasSize, gesture, line, savedDoc, tap, tool, details } from './helpers';

/**
 * Milestone 2 exit flow (plan §15 M2): draw → calibrate → pin → group → move → sweep → read minimum
 * clearance. Nominal scale is 0.25 mm per CSS px; the 200 px bottom line is calibrated to 100 mm, so
 * 1 px = 0.5 mm afterwards. Every expected value below is worked out by hand from that.
 *
 *   L part: bottom line (100,300)→(300,300), upright (300,300)→(300,160)
 *   Pin part: circle centre (200,250), radius 20 px = 10 mm
 *   pin ↔ bottom line: 50 px − 20 px = 30 px = 15 mm
 */

type Doc = {
  model: { groundBodyId: string; bodies: { id: string; name: string }[] };
  measurements: { kind: string; name: string; target?: { op: string; value: number } }[];
  studies: { name: string; steps: number }[];
  underlays: {
    name?: string;
    calibrated?: boolean;
    transform: { metresPerImagePx: number };
    source: { blobId: string };
  }[];
};
const doc = async (page: Page) => (await savedDoc(page)) as unknown as Doc;

async function drawPinAndBracket(page: Page) {
  await tool(page, 'line');
  await gesture(page, line([100, 300], [300, 300]), { kind: 'mouse', id: 1 });
  await gesture(page, line([300, 300], [300, 160]), { kind: 'mouse', id: 1 });
  await tool(page, 'circle');
  await gesture(page, line([200, 250], [220, 250]), { kind: 'mouse', id: 1 });
}

async function group(page: Page) {
  await tool(page, 'select');
  await tap(page, 150, 300);
  await tap(page, 300, 220, { shift: true });
  await details(page);
  await page.getByTestId('make-part').click();
  await tap(page, 220, 250);
  await details(page);
  await page.getByTestId('make-part').click();
}

async function calibrate(page: Page) {
  await tool(page, 'calibrate');
  await tap(page, 150, 300);
  await page.getByTestId('calibration-length').fill('100');
  await page.getByTestId('calibration-dialog').getByRole('button', { name: 'Set scale' }).click();
  await expect(page.getByTestId('calibration-dialog')).toBeHidden();
}

async function pinClearance(page: Page) {
  await tool(page, 'measure');
  await page.locator('[data-measure-mode="clearance"]').click();
  await tap(page, 220, 250);
  await tap(page, 300, 220);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
});

test('M2 exit flow: draw → calibrate → group → pin → move → sweep → minimum clearance', async ({ page }) => {
  await drawPinAndBracket(page);
  await calibrate(page);
  await group(page);
  await pinClearance(page);
  await details(page);
  await expect(page.getByTestId('measurement-value')).toContainText('15.0 mm');

  // A target the current pose misses…
  await details(page);
  await page.getByTestId('target-op').selectOption('>=');
  await details(page);
  await page.getByTestId('target-value').fill('20');
  await details(page);
  await page.getByTestId('target-value').press('Enter');
  await details(page);
  await expect(page.getByTestId('measurement-value')).toContainText('misses target');

  // …met after moving the pin 10 mm up by typed value.
  await tool(page, 'select');
  await tap(page, 220, 250);
  await details(page);
  await page.getByLabel('Move by y').fill('10');
  await details(page);
  await page.getByTestId('move-by').click();
  await page.getByTestId('open-panel').click();
  await expect(page.getByTestId('drawer')).toContainText('25.0 mm ✓');
  await page.getByTestId('drawer').getByRole('button', { name: 'Close panel' }).click();

  // Sweep the pin 40 mm straight up. Clearance: bottom line gives 25 + t; the upright is 100 px away
  // (40 mm) until the pin passes its top end (y = 160 px), then √(100² + 10²) px − 20 px ≈ 40.3 mm at
  // t = 40. So the minimum is 25 mm at the start, and the maximum 40.3 mm at the end.
  await page.keyboard.press('Escape'); // phones: the open details cover the pin
  await tap(page, 220, 230);
  await details(page);
  await page.getByTestId('sweep').click();
  await page.getByRole('button', { name: '90 degrees' }).click();
  await page.getByTestId('sweep-from').fill('0');
  await page.getByTestId('sweep-to').fill('40');
  await page.getByTestId('run-sweep').click();
  const panel = page.getByTestId('study-panel');
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('min-clearance')).toContainText('Minimum clearance 25.0 mm at 0.0 mm');
  await expect(panel.getByRole('row', { name: /Clearance 1/ })).toContainText('40.3 mm');

  // Step mode: slider and buttons move through poses; the probe follows.
  await page.getByTestId('study-slider').fill('10');
  await expect(page.getByTestId('study-position')).toHaveText('11/41 · 10.0 mm');
  await expect(
    panel
      .getByRole('row', { name: /Clearance 1/ })
      .getByRole('cell')
      .nth(1),
  ).toHaveText('35.0 mm');
  await page.getByTestId('study-next').click();
  await expect(page.getByTestId('study-position')).toHaveText('12/41 · 11.0 mm');
  await page.getByTestId('study-prev').click();
  await page.getByTestId('study-prev').click();
  await expect(page.getByTestId('study-position')).toHaveText('10/41 · 9.0 mm');
  await page.getByTestId('study-slider').fill('2');
  await expect(
    panel
      .getByRole('row', { name: /Clearance 1/ })
      .getByRole('cell')
      .nth(1),
  ).toHaveText('27.0 mm');

  // Stepping is a view, not an edit: the stored pose is unchanged and nothing was added to history.
  const before = await doc(page);
  expect(before.model.bodies.filter((b) => b.id !== before.model.groundBodyId)).toHaveLength(2);
  // Setting the scale pins a "Scale" dimension; the clearance comes after it.
  expect(before.measurements.map((m) => m.name)).toEqual(['Scale', 'Clearance 1']);
  expect(before.studies).toHaveLength(1);
  expect(before.measurements[1]!.target).toMatchObject({ op: '>=' });

  // Save and reload preserves parts, measurement, target and sweep.
  await page.reload();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
  const after = await doc(page);
  expect(after.model.bodies).toEqual(before.model.bodies);
  expect(after.measurements).toEqual(before.measurements);
  expect(after.studies).toEqual(before.studies);
  await page.getByTestId('open-panel').click();
  await expect(page.getByTestId('drawer')).toContainText('25.0 mm ✓');
  await page.getByRole('tab', { name: 'Studies' }).click();
  await page
    .getByTestId('drawer')
    .getByRole('button', { name: /^Part 2 slide 1/ })
    .click();
  await expect(page.getByTestId('min-clearance')).toContainText('Minimum clearance 25.0 mm at 0.0 mm');
});

test('a measurement on a deleted part shows as broken and can be reattached', async ({ page }) => {
  await drawPinAndBracket(page);
  await group(page);
  await tool(page, 'measure');
  await page.locator('[data-measure-mode="distance"]').click();
  await tap(page, 200, 250); // pin centre
  await tap(page, 100, 300); // bracket end
  await details(page);
  await expect(page.getByTestId('measurement-value')).toContainText('mm');

  await tool(page, 'select');
  await tap(page, 220, 250);
  await page.keyboard.press('Delete');
  await page.getByTestId('open-panel').click();
  await expect(page.getByTestId('drawer')).toContainText('broken');
  await page
    .getByTestId('drawer')
    .getByRole('button', { name: /Distance 1/ })
    .click();
  await details(page);
  await expect(page.getByTestId('inspector')).toContainText('Broken');

  // Undo brings the part back and the measurement with it.
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('drawer')).not.toContainText('broken');
});

/** A plain PNG, RGB, filled with a light grey grid — enough to load as an <img>. */
function png(w: number, h: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(8 + data.length + 4);
    out.writeUInt32BE(data.length, 0);
    t.copy(out, 4);
    out.writeUInt32BE(crc(t), 8 + data.length);
    return out;
  };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      raw.fill(
        x % 40 === 0 || y % 40 === 0 ? 120 : 235,
        y * (w * 3 + 1) + 1 + x * 3,
        y * (w * 3 + 1) + 4 + x * 3,
      );
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('image underlay: import, calibrate from a known length, survive reload', async ({ page }) => {
  await page.getByTestId('open-panel').click();
  await page.getByRole('tab', { name: 'Images' }).click();
  await page
    .getByTestId('image-file')
    .setInputFiles({ name: 'bracket.png', mimeType: 'image/png', buffer: png(400, 300) });
  await expect(page.getByTestId('drawer')).toContainText('bracket.png');
  await page.getByTestId('drawer').getByRole('button', { name: 'Close panel' }).click();
  const u0 = (await doc(page)).underlays[0]!;

  // Two taps 100 px apart across the image's middle: 25 mm at nominal scale; call it 50 mm.
  const { w, h } = await canvasSize(page);
  await details(page);
  await page.getByTestId('calibrate-image').click();
  await tap(page, w / 2 - 50, h / 2);
  await tap(page, w / 2 + 50, h / 2);
  await expect(page.getByTestId('calibration-dialog')).toContainText('Calibrate image');
  await page.getByTestId('calibration-length').fill('50');
  await page.getByTestId('calibration-dialog').getByRole('button', { name: 'Calibrate' }).click();
  await details(page);
  await expect(page.getByTestId('inspector')).toContainText('alibrated');

  const u1 = (await doc(page)).underlays[0]!;
  expect(u1.calibrated).toBe(true);
  expect(u1.transform.metresPerImagePx / u0.transform.metresPerImagePx).toBeCloseTo(2, 6);

  // The picture itself is kept in the browser's database, so it is still there after reload.
  await page.reload();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
  const blobOk = await page.evaluate(
    (id) =>
      new Promise<boolean>((resolve) => {
        const req = indexedDB.open('mechsketch');
        req.onsuccess = () => {
          const g = req.result.transaction('blobs').objectStore('blobs').get(id);
          g.onsuccess = () => resolve(!!g.result);
        };
      }),
    u1.source.blobId,
  );
  expect(blobOk).toBe(true);
  await page.getByTestId('open-panel').click();
  await page.getByRole('tab', { name: 'Images' }).click();
  await expect(page.getByTestId('drawer')).toContainText('calibrated');
});
