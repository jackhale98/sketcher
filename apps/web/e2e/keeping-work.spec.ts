import { expect, test, type Page } from '@playwright/test';
import { gesture, line, savedDoc, tool } from './helpers';

/** Nothing drawn is lost: leaving at once, two windows on one sketch, storage that fails. */

const saved = (page: Page) =>
  expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
const stroke = (page: Page, y: number) => gesture(page, line([60, y], [200, y]), { kind: 'pen' });

interface Stored {
  documents: { id: string; title: string; doc: { sketch: { strokes: unknown[] } } }[];
  trash: { id: string }[];
  quarantine: unknown[];
}
/** Everything stored, by table. */
const stored = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<Stored>((resolve, reject) => {
        const req = indexedDB.open('mechsketch');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const out: Record<string, unknown> = {};
          const names = ['documents', 'trash', 'quarantine'];
          const tx = db.transaction(names);
          for (const n of names) {
            const q = tx.objectStore(n).getAll();
            q.onsuccess = () => (out[n] = q.result);
          }
          tx.oncomplete = () => {
            db.close();
            resolve(out as unknown as Stored);
          };
        };
      }),
  );
const strokes = async (page: Page) =>
  (await stored(page)).documents.map((d) => d.doc.sketch.strokes.length).sort();

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await saved(page);
});

test(
  'a stroke drawn just before the page goes is there on return',
  { tag: '@browsers' },
  async ({ page }) => {
    await stroke(page, 200);
    await page.reload();
    await saved(page);
    expect((await savedDoc(page))!.sketch.strokes).toHaveLength(1);
    // The same when the page is left for another one.
    await stroke(page, 240);
    await page.goto('about:blank');
    await page.goto('/');
    await saved(page);
    expect((await savedDoc(page))!.sketch.strokes).toHaveLength(2);
    expect((await stored(page)).documents).toHaveLength(1);
  },
);

test(
  'a page whose last database writes are dropped still keeps what was drawn (as Safari does)',
  { tag: '@browsers' },
  async ({ page }) => {
    // WebKit abandons what a closing page asks of the database: from then on, nothing gets through.
    await page.addInitScript(() => {
      const drop = () => {
        IDBDatabase.prototype.transaction = () => {
          throw new DOMException('page is going', 'AbortError');
        };
      };
      window.addEventListener('pagehide', drop, true);
    });
    await page.reload();
    await saved(page);
    await stroke(page, 200);
    await savedDoc(page);
    const [first] = (await stored(page)).documents.map((d) => d.doc.sketch.strokes);
    await stroke(page, 240);
    await page.reload();
    await saved(page);
    const docs = (await stored(page)).documents;
    expect(docs).toHaveLength(1);
    expect(docs[0]!.doc.sketch.strokes).toHaveLength(2);
    // The stroke saved before is as it was, though only the new one was written while leaving.
    expect(docs[0]!.doc.sketch.strokes[0]).toEqual(first![0]);
    // Taken in once: nothing is left behind, and later work is not mistaken for another window's.
    expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
    await stroke(page, 280);
    await savedDoc(page);
    await page.reload();
    await saved(page);
    expect(await strokes(page)).toEqual([3]);
  },
);

test('two windows: an idle one shows what the other saved, and keeps its own undo', async ({
  page,
  context,
}) => {
  await stroke(page, 200);
  await savedDoc(page);
  const other = await context.newPage();
  await other.goto('/');
  await saved(other);
  await expect(other.getByTestId('undo')).toBeDisabled();
  await stroke(page, 240);
  await savedDoc(page);
  // The other window follows: its next stroke joins the two, and nothing is copied.
  await expect
    .poll(async () => {
      await stroke(other, 400);
      await other.getByTestId('undo').click();
      await savedDoc(other);
      return strokes(other);
    })
    .toEqual([2]);
  // Only looking around (a view change) in one window leaves the other's undo alone.
  await stroke(page, 280);
  await savedDoc(page);
  await other.mouse.move(200, 300);
  await other.mouse.wheel(0, -200);
  await other.waitForTimeout(1300);
  await savedDoc(other);
  await expect(page.getByTestId('undo')).toBeEnabled();
  expect(await strokes(page)).toEqual([3]);
});

test('two windows: both drawing on one sketch keeps both, the second as a copy', async ({
  page,
  context,
}) => {
  await stroke(page, 200);
  await savedDoc(page);
  const other = await context.newPage();
  await other.goto('/');
  await saved(other);
  // Both draw before either has saved.
  await Promise.all([stroke(page, 240), stroke(other, 280).then(() => stroke(other, 320))]);
  await Promise.all([savedDoc(page), savedDoc(other)]);
  await expect.poll(() => strokes(page)).toEqual([2, 3]);
  const which = (await page.getByTestId('notice').count()) ? page : other;
  await expect(which.getByTestId('notice')).toContainText('also changed in another window');
  await expect(which.getByTestId('doc-title')).toContainText('(copy)');
  // The copy goes on with its undo.
  await which.getByTestId('undo').click();
  await savedDoc(which);
  await expect(which.getByTestId('doc-title')).toContainText('(copy)');
});

test('a sketch deleted in another window is kept if this one goes on with it', async ({ page, context }) => {
  await stroke(page, 200);
  await savedDoc(page);
  const other = await context.newPage();
  await other.goto('/');
  await saved(other);
  await other.getByTestId('doc-title').click();
  await other
    .getByRole('button', { name: /^More for/ })
    .first()
    .click();
  await other.getByTestId('delete-sketch').click();
  await expect(other.getByTestId('sketches-notice')).toContainText('Recently deleted');
  await stroke(page, 240);
  await savedDoc(page);
  // Restoring the deleted one now puts it beside the live one, not over it.
  await page.getByTestId('doc-title').click();
  await page.getByTestId('restore-sketch').click();
  await expect(page.getByTestId('sketch-list')).toContainText('(restored)');
  expect((await strokes(page)).filter((n) => n > 0)).toEqual([1, 2]);
  expect((await stored(page)).trash).toHaveLength(0);
});

test('storage that fails: the sketch stays open, is said, and saves by itself later', async ({ page }) => {
  await stroke(page, 200);
  await savedDoc(page);
  await page.evaluate(() => {
    const w = window as unknown as { full: boolean };
    const put = IDBObjectStore.prototype.put;
    w.full = true;
    IDBObjectStore.prototype.put = function (...a) {
      if (w.full) throw new DOMException('full', 'QuotaExceededError');
      return put.apply(this, a);
    };
  });
  await stroke(page, 240);
  await expect(page.getByTestId('save-status')).toContainText('Not saved: storage is full');
  // Neither a new sketch nor a sample takes its place.
  await page.getByTestId('doc-title').click();
  await page.getByTestId('new-sketch').click();
  await expect(page.getByTestId('sketches-notice')).toContainText('it stays open');
  await page.getByTestId('open-sample').first().click();
  await expect(page.getByTestId('sketches')).toBeVisible();
  await page.getByTestId('sketches').getByRole('button', { name: 'Close' }).click();
  // Once there is room it saves without being asked.
  await page.evaluate(() => ((window as unknown as { full: boolean }).full = false));
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  expect(await strokes(page)).toEqual([2]);
});

test('drawing without a pause is saved while it goes on', async ({ page }) => {
  const start = Date.now();
  let y = 120;
  while (Date.now() - start < 7000) {
    await stroke(page, y);
    y = y > 500 ? 120 : y + 10;
    await page.waitForTimeout(500);
  }
  expect((await strokes(page))[0]).toBeGreaterThan(3);
});

test('an unfinished line, a pending note and its text do not move to the next sketch', async ({ page }) => {
  await tool(page, 'line');
  await gesture(
    page,
    [
      [80, 200],
      [80, 200],
    ],
    { kind: 'mouse', id: 1 },
  );
  await page.getByTestId('doc-title').click();
  await page.getByTestId('new-sketch').click();
  await tool(page, 'line');
  await gesture(
    page,
    [
      [200, 300],
      [200, 300],
    ],
    { kind: 'mouse', id: 1 },
  );
  await page.waitForTimeout(100);
  expect((await savedDoc(page))!.sketch.primitives).toHaveLength(0);
  await tool(page, 'measure');
  await page.locator('[data-measure-mode="note"]').click();
  await gesture(
    page,
    [
      [100, 200],
      [100, 200],
    ],
    { kind: 'mouse', id: 1 },
  );
  await page.getByTestId('note-input').fill('old text');
  await page.getByTestId('tool-card').getByRole('button', { name: 'Cancel' }).click();
  await gesture(
    page,
    [
      [120, 240],
      [120, 240],
    ],
    { kind: 'mouse', id: 1 },
  );
  await expect(page.getByTestId('note-input')).toHaveValue('');
  await page.getByTestId('doc-title').click();
  await page.getByTestId('new-sketch').click();
  await expect(page.getByTestId('note-input')).toHaveCount(0);
});
