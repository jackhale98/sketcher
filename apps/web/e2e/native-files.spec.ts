import { expect, test, type Page } from '@playwright/test';
import { gesture, line, tool } from './helpers';

/**
 * Project files in the Supernote app (ADR-010, M7 task 7), with a stand-in for the wrapper's file
 * calls: exports land in the synced folder, and project files on the device open from a list.
 */

type Saved = { name: string; text: string };
type W = { __saved: Saved[]; __device: Record<string, { name: string; folder: string; text: string }> };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as W & { SketcherNative: unknown };
    w.__saved = [];
    w.__device = {};
    const decode = (b64: string) =>
      new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    w.SketcherNative = {
      setInk: () => {},
      inkDone: () => {},
      saveFile: (name: string, b64: string) => {
        const text = decode(b64);
        w.__saved.push({ name, text });
        w.__device[`/sdcard/EXPORT/Sketcher/${name}`] = { name, folder: 'EXPORT/Sketcher', text };
        return JSON.stringify({ ok: true, path: 'EXPORT/Sketcher' });
      },
      listFiles: () =>
        JSON.stringify({
          ok: true,
          files: Object.entries(w.__device).map(([path, f], i) => ({
            path,
            name: f.name,
            folder: f.folder,
            size: f.text.length,
            modified: Date.UTC(2026, 11, 16, 14, i),
          })),
        }),
      readFile: (path: string) =>
        w.__device[path]
          ? JSON.stringify({ ok: true, text: w.__device[path].text })
          : JSON.stringify({ ok: false, message: 'That file is gone.' }),
    };
  });
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
});

async function exportProject(page: Page) {
  await page.getByTestId('open-settings').click();
  const s = page.getByTestId('settings');
  await s.getByTestId('export-project').click();
  return s;
}

test('in the Supernote app, Export writes the project file into the synced folder and says so', async ({
  page,
}, info) => {
  await tool(page, 'line');
  await gesture(page, line([80, 200], [260, 160]), { kind: 'mouse', id: 1 });
  const s = await exportProject(page);
  await expect(s.getByTestId('export-result')).toHaveText(
    'Saved Untitled sketch.mechsketch.json in EXPORT/Sketcher.',
  );
  const saved = await page.evaluate(() => (window as unknown as W).__saved);
  expect(saved).toHaveLength(1);
  expect(JSON.parse(saved[0]!.text).sketch.primitives).toHaveLength(1);
  // SVG and PDF go the same way (no browser download in the app).
  await s.getByTestId('export-svg').click();
  await s.getByTestId('export-pdf').click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as W).__saved.map((f) => f.name)))
    .toEqual(['Untitled sketch.mechsketch.json', 'Untitled sketch.svg', 'Untitled sketch.pdf']);
  await s.getByTestId('export-result').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-supernote-export.png` });
});

test('in the Supernote app, a project file on the device opens from the list as a new sketch', async ({
  page,
}, info) => {
  await tool(page, 'line');
  await gesture(page, line([80, 200], [260, 160]), { kind: 'mouse', id: 1 });
  const s = await exportProject(page);
  await expect(s.getByTestId('export-result')).toBeVisible();
  // A file sent to the Supernote, with a title of its own.
  await page.evaluate(() => {
    const w = window as unknown as W;
    const f = Object.values(w.__device)[0]!;
    const doc = JSON.parse(f.text);
    doc.id = '01JFAKEPRJECTFRMPHNE000000';
    doc.title = 'From the phone';
    w.__device['/sdcard/INBOX/From the phone.mechsketch.json'] = {
      name: 'From the phone.mechsketch.json',
      folder: 'INBOX',
      text: JSON.stringify(doc),
    };
  });
  await s.getByRole('button', { name: 'Close' }).click();
  await page.getByTestId('doc-title').click();
  const sheet = page.getByTestId('sketches');
  await sheet.getByTestId('import-project').click();
  const rows = sheet.getByTestId('device-file');
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: 'INBOX' })).toContainText('From the phone.mechsketch.json');
  await sheet.getByTestId('import-project').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-supernote-import.png` });
  await rows.filter({ hasText: 'From the phone' }).click();
  await expect(page.getByTestId('doc-title')).toContainText('From the phone');
});

test('in the Supernote app, an empty folder says where it looked, and a failed read is shown', async ({
  page,
}) => {
  await page.getByTestId('doc-title').click();
  const sheet = page.getByTestId('sketches');
  await sheet.getByTestId('import-project').click();
  await expect(sheet.getByTestId('device-files-empty')).toContainText('EXPORT/Sketcher, Document or INBOX');
  await page.evaluate(() => {
    (window as unknown as W).__device['/sdcard/Document/gone.mechsketch.json'] = {
      name: 'gone.mechsketch.json',
      folder: 'Document',
      text: '',
    };
    (window as unknown as { SketcherNative: { readFile: () => string } }).SketcherNative.readFile = () =>
      JSON.stringify({ ok: false, message: 'That file is gone.' });
  });
  await sheet.getByTestId('import-project').click(); // close
  await sheet.getByTestId('import-project').click(); // and list again
  await sheet.getByTestId('device-file').click();
  await expect(sheet.getByTestId('device-files-error')).toHaveText('That file is gone.');
  // A file that is not a project: the reason shows in the list, not behind the sheet.
  await page.evaluate(() => {
    (window as unknown as { SketcherNative: { readFile: () => string } }).SketcherNative.readFile = () =>
      JSON.stringify({ ok: true, text: '{"hello":1}' });
  });
  await sheet.getByTestId('device-file').click();
  await expect(sheet.getByTestId('device-files-error')).not.toHaveText('That file is gone.');
  await expect(sheet.getByTestId('device-files-error')).not.toBeEmpty();
});

test('a table exported from a motion goes to the synced folder too', async ({ page }) => {
  await page.getByTestId('doc-title').click();
  await page.getByRole('button', { name: 'Open the sample Quick-return' }).click();
  await page.getByTestId('export-csv').click();
  const files = await page.evaluate(() => (window as unknown as W).__saved);
  expect(files).toHaveLength(1);
  expect(files[0]!.name).toMatch(/\.csv$/);
  await expect(page.getByTestId('notice')).toContainText('EXPORT/Sketcher');
});

test("another sketch's export of the same name is kept, and the notice says the name used", async ({
  page,
}) => {
  // The wrapper's rule (FileNames.java): a file is replaced only by its own sketch.
  await page.evaluate(() => {
    const w = window as unknown as W & {
      __owners: Record<string, string>;
      SketcherNative: { saveFileFor?: (n: string, b64: string, owner: string) => string };
    };
    w.__owners = {};
    w.SketcherNative.saveFileFor = (n, _b64, owner) => {
      let name = n;
      for (let i = 2; name in w.__owners && w.__owners[name] !== owner; i++)
        name = n.replace('.mechsketch', ` (${i}).mechsketch`);
      w.__owners[name] = owner;
      return JSON.stringify({ ok: true, path: 'EXPORT/Sketcher', name });
    };
  });
  const names = () => page.evaluate(() => Object.keys((window as never as { __owners: object }).__owners));
  let s = await exportProject(page);
  await expect(s.getByTestId('export-result')).toContainText('Untitled sketch.mechsketch.json');
  await s.getByTestId('export-project').click(); // again: its own file
  await s.getByRole('button', { name: 'Close' }).click();
  expect(await names()).toEqual(['Untitled sketch.mechsketch.json']);
  await page.getByTestId('doc-title').click();
  await page.getByTestId('new-sketch').click();
  await expect(page.getByTestId('sketches')).toBeHidden();
  s = await exportProject(page);
  await expect(s.getByTestId('export-result')).toHaveText(
    'Saved Untitled sketch (2).mechsketch.json in EXPORT/Sketcher.',
  );
  expect(await names()).toHaveLength(2);
});
