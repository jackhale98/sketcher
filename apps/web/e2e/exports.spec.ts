import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { gesture, line, savedDoc, tap, tool } from './helpers';

/**
 * M5 exports (ADR-011, ADR-007), each opened by a tool outside the app: the SVG by librsvg and
 * Python's XML parser, the PDF by qpdf and poppler, the project file by importing it back.
 */

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
});

async function settings(page: Page) {
  await page.getByTestId('open-settings').click();
  return page.getByTestId('settings');
}

async function sketches(page: Page) {
  await page.getByTestId('doc-title').click();
  return page.getByTestId('sketches');
}

async function save(page: Page, testId: string, path: string) {
  const s = await settings(page);
  const [file] = await Promise.all([page.waitForEvent('download'), s.getByTestId(testId).click()]);
  await file.saveAs(path);
  await page.getByRole('button', { name: 'Close' }).click();
  return file.suggestedFilename();
}

/** A sketch drawn at 1:1 (true scale): a bar, a circle, freehand ink, a distance with a target. */
async function drawing(page: Page) {
  const lib = await sketches(page);
  await lib
    .getByRole('combobox', { name: 'Scale for the new sketch' })
    .selectOption({ label: 'New: drawn at 1:1' });
  await lib.getByTestId('new-sketch').click();
  const t = (await settings(page)).getByRole('textbox', { name: 'Title' });
  await t.fill('Bracket & pin');
  await t.press('Tab');
  await page.getByRole('button', { name: 'Close' }).click();
  await tool(page, 'line');
  await gesture(page, line([120, 300], [320, 300]), { kind: 'mouse', id: 1 });
  await tool(page, 'circle');
  await gesture(page, line([220, 240], [240, 240]), { kind: 'mouse', id: 1 });
  await tool(page, 'pen');
  await gesture(page, line([140, 200], [300, 180], 24), { kind: 'pen' });
  await tool(page, 'measure');
  await page.locator('[data-measure-mode="distance"]').click();
  await tap(page, 120, 300);
  await tap(page, 320, 300);
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
}

test('SVG and PDF of the view open in librsvg, qpdf and poppler, at true scale', async ({ page }, info) => {
  await drawing(page);
  const svgPath = info.outputPath('drawing.svg');
  expect(await save(page, 'export-svg', svgPath)).toBe('Bracket pin.svg');
  const svg = JSON.parse(
    execFileSync('python3', [
      '-c',
      `import sys,json,xml.etree.ElementTree as E
r=E.parse(sys.argv[1]).getroot(); ns='{http://www.w3.org/2000/svg}'
print(json.dumps({'w':r.get('width'),'title':r.find(ns+'title').text,'paths':len(r.findall('.//'+ns+'path')),'lines':len(r.findall('.//'+ns+'polyline')),'circles':len(r.findall('.//'+ns+'circle'))}))`,
      svgPath,
    ]).toString(),
  );
  expect(svg.w).toMatch(/mm$/);
  expect(svg.title).toBe('Bracket & pin');
  expect(svg).toMatchObject({ paths: 1, lines: 1, circles: 1 });
  const png = info.outputPath('drawing.png');
  execFileSync('rsvg-convert', ['-w', '800', '-o', png, svgPath]);
  expect(readFileSync(png).subarray(1, 4).toString()).toBe('PNG');

  const pdfPath = info.outputPath('snapshot.pdf');
  expect(await save(page, 'export-pdf', pdfPath)).toBe('Bracket pin.pdf');
  execFileSync('qpdf', ['--check', pdfPath]);
  const meta = execFileSync('pdfinfo', [pdfPath]).toString();
  expect(meta).toMatch(/Title:\s+Bracket & pin/);
  expect(meta).toMatch(/Producer:\s+Mechanical Sketchbook/);
  expect(meta).toMatch(/Page size:\s+841.89 x 595.28 pts \(A4\)/);
  const text = execFileSync('pdftotext', ['-layout', pdfPath, '-']).toString();
  expect(text).toContain('Bracket & pin');
  expect(text).toContain('Scale 1:1 (declared) on A4');
  expect(text).toMatch(/Distance 1\s+\d+(\.\d+)? mm/);
  execFileSync('pdftoppm', ['-png', '-r', '60', '-singlefile', pdfPath, info.outputPath('snapshot')]);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-exports.png` });
});

test(
  'project file: images embedded, opened back as a copy with its picture',
  { tag: '@browsers' },
  async ({ page }, info) => {
    await drawing(page);
    await page.getByTestId('open-panel').click();
    await page.getByRole('tab', { name: 'Images' }).click();
    await page
      .getByTestId('image-file')
      .setInputFiles({ name: 'plate.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.getByTestId('drawer')).toContainText('plate.png');
    await page.getByTestId('drawer').getByRole('button', { name: 'Close panel' }).click();
    await expect(page.getByTestId('save-status')).toHaveText('Saved');

    const path = info.outputPath('project.mechsketch.json');
    // WebKit writes spaces in a downloaded name as underscores.
    expect((await save(page, 'export-project', path)).replace(/_/g, ' ')).toBe('Bracket pin.mechsketch.json');
    const file = JSON.parse(readFileSync(path, 'utf8'));
    expect(Object.keys(file)[0]).toBe('schemaVersion');
    expect(file.exportedBy).toMatchObject({ app: 'Mechanical Sketchbook' });
    expect(file.underlays[0].source).toEqual({
      kind: 'embedded',
      mediaType: 'image/png',
      data: PNG.toString('base64'),
    });

    const s = await sketches(page);
    await s.getByTestId('import-project').setInputFiles(path);
    await expect(page.getByTestId('sketches')).toBeHidden();
    await expect(page.getByTestId('save-status')).toHaveText('Saved');
    const d = (await savedDoc(page)) as unknown as {
      title: string;
      exportedBy?: unknown;
      underlays: { source: { kind: string; blobId: string } }[];
      measurements: unknown[];
    };
    expect(d.title).toBe('Bracket & pin (copy)');
    expect(d.exportedBy).toBeUndefined();
    expect(d.measurements).toHaveLength(1);
    expect(d.underlays[0]!.source.kind).toBe('blob');
    const stored = await page.evaluate(
      (id) =>
        new Promise<number>((resolve) => {
          const req = indexedDB.open('mechsketch');
          req.onsuccess = () => {
            const g = req.result.transaction('blobs').objectStore('blobs').get(id);
            g.onsuccess = () =>
              resolve(
                (g.result?.data as ArrayBuffer | undefined)?.byteLength ??
                  (g.result?.blob as Blob | undefined)?.size ??
                  0,
              );
          };
        }),
      d.underlays[0]!.source.blobId,
    );
    expect(stored).toBe(PNG.length);

    // Not a project file: said plainly, nothing changes.
    const bad = info.outputPath('notes.json');
    execFileSync('python3', ['-c', `open(${JSON.stringify(bad)},'w').write('{"hello": 1}')`]);
    const s2 = await sketches(page);
    await s2.getByTestId('import-project').setInputFiles(bad);
    await expect(page.getByText(/cannot be opened/)).toBeVisible();
  },
);
