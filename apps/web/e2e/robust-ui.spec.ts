import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { details, gesture, line, savedDoc, tap, tool } from './helpers';

/** The audit's interface findings: fields, keys, sheets, menus and panels that did the wrong thing. */

type Doc = {
  id: string;
  title: string;
  model: { bodies: { pose: { x: number; y: number; theta: number } }[]; joints: { axisAngle?: number }[] };
  measurements: { target?: { value: number } }[];
  underlays: { transform: { theta: number } }[];
};
const doc = async (page: Page) => (await savedDoc(page)) as unknown as Doc;
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAAhKDveksOjmAAAAAElFTkSuQmCC',
  'base64',
);
const sample = (name: string) =>
  JSON.parse(readFileSync(new URL(`../public/samples/${name}`, import.meta.url), 'utf8'));
const jsonFile = (name: string, value: unknown) => ({
  name,
  mimeType: 'application/json',
  buffer: Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)),
});

/** A line made a part and selected, its details open. */
async function part(page: Page, a: [number, number], b: [number, number]) {
  await tool(page, 'line');
  await gesture(page, line(a, b), { kind: 'mouse', id: 1 });
  await tool(page, 'select');
  await tap(page, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
  await details(page);
  await page.getByTestId('make-part').click();
  await details(page);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
});

test('number fields take a decimal comma, and put back text that is not a number', async ({ page }) => {
  await part(page, [80, 160], [240, 160]);
  const pose = async () => (await doc(page)).model.bodies[1]!.pose;
  const p0 = await pose();
  await page.getByLabel('Move by x').fill('12,5');
  await page.getByTestId('move-by').click();
  const p1 = await pose();
  expect((p1.x - p0.x) * 1000).toBeCloseTo(12.5, 6);
  await page.getByLabel('Rotate by degrees').fill('22,5');
  await page.getByTestId('rotate-by').click();
  const p2 = await pose();
  expect(((p2.theta - p1.theta) * 180) / Math.PI).toBeCloseTo(22.5, 6);
  await page.getByLabel('Move by x').fill('abc');
  await page.getByTestId('move-by').click();
  await expect(page.getByTestId('notice')).toContainText('“abc” is not a number');
  expect(await pose()).toEqual(p2);
  const size = page.getByTestId('dimension-input').first();
  const was = await size.inputValue();
  await size.fill('1,2,3');
  await size.press('Enter');
  await expect(size).toHaveValue(was);
});

test('an image rotation and a sweep direction that are not numbers change nothing', async ({ page }) => {
  await part(page, [80, 160], [240, 160]);
  await page.getByTestId('sweep').click();
  await page.getByLabel('Direction in degrees').fill('up');
  await page.getByTestId('run-sweep').click();
  await expect(page.getByTestId('sweep-dialog').getByRole('alert')).toContainText('direction as a number');
  await page.getByLabel('Direction in degrees').fill('12,5');
  await page.getByTestId('run-sweep').click();
  await expect(page.getByTestId('study-panel')).toBeVisible();
  expect((await doc(page)).model.joints[0]!.axisAngle).toBeCloseTo((12.5 * Math.PI) / 180, 9);
  await page
    .getByTestId('study-panel')
    .getByRole('button', { name: /^Close/ })
    .click();
  await page.getByTestId('open-panel').click();
  await page.getByRole('tab', { name: 'Images' }).click();
  await page.getByTestId('image-file').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: PNG });
  await page.getByRole('button', { name: 'Close panel' }).click();
  await details(page);
  const turn = page.getByTestId('image-rotation');
  await turn.fill('45deg');
  await turn.press('Enter');
  await expect(turn).toHaveValue('0');
  await turn.fill('45');
  await turn.press('Enter');
  expect((await doc(page)).underlays[0]!.transform.theta).toBeCloseTo(Math.PI / 4, 9);
  // It opens again as it was.
  await page.reload();
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
  await expect(page.getByTestId('notice')).toHaveCount(0);
});

test('Space presses a button reached with the keyboard, and still pans otherwise', async ({ page }) => {
  await tool(page, 'pen');
  await gesture(page, line([80, 160], [240, 160]), { kind: 'pen' });
  const undo = page.getByTestId('undo');
  await expect(undo).toBeEnabled();
  await page.keyboard.press('Tab');
  await undo.focus();
  await page.keyboard.press('Space');
  await expect(undo).toBeDisabled();
  // After a click with the mouse, Space is the pan key: it does not press the button again.
  await page.getByTestId('redo').click();
  await expect(undo).toBeEnabled();
  await undo.click();
  await page.getByTestId('redo').click();
  await gesture(page, line([80, 200], [240, 200]), { kind: 'pen' });
  await page.getByTestId('open-panel').click();
  await expect(page.getByTestId('drawer')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.getByTestId('drawer')).toBeVisible();
});

test('cancelling a pick on the canvas comes back to the sweep; another part starts afresh', async ({
  page,
}) => {
  await part(page, [60, 120], [160, 120]);
  await page.getByTestId('sweep').click();
  const dialog = page.getByTestId('sweep-dialog');
  const centre = dialog.locator('.row', { hasText: 'Centre' });
  await dialog.getByRole('radio', { name: 'Rotate' }).click();
  await centre.getByRole('button', { name: 'Pick…' }).click();
  await expect(dialog).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await centre.getByRole('button', { name: 'Pick…' }).click();
  await tap(page, 60, 120);
  await expect(centre).toContainText('picked point');
  // Another tool ends the pick and the sweep; the dialog opens again when asked.
  await centre.getByRole('button', { name: 'Pick…' }).click();
  await tool(page, 'line');
  await expect(dialog).toBeHidden();
  await part(page, [60, 200], [160, 200]);
  await page.getByTestId('sweep').click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: 'Rotate' }).click();
  await expect(centre).toContainText('part centre');
});

test('what goes wrong with a project file is said where the person is looking', async ({ page }) => {
  await page.getByTestId('doc-title').click();
  const sheet = page.getByTestId('sketches');
  await page.getByTestId('import-project').setInputFiles(jsonFile('x.json', '{"hello":1}'));
  await expect(sheet.getByTestId('sketches-notice')).toBeVisible();
  await expect(sheet.getByTestId('sketches-notice')).toBeInViewport();
  // A damaged picture inside a file: the sketch opens without it, and says so.
  const file = sample('trammel.mechsketch.json');
  file.underlays = [
    {
      id: '01MA067YZVAZGR2M8BEX8SH0NB',
      name: 'plan',
      source: { kind: 'embedded', mediaType: 'image/png', data: '%%%not base64' },
      imageSize: { width: 10, height: 10 },
      transform: { x: 0, y: 0, theta: 0, metresPerImagePx: 0.001 },
      opacity: 1,
      locked: false,
      hidden: false,
    },
  ];
  await page.getByTestId('import-project').setInputFiles(jsonFile('t.json', file));
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('notice')).toContainText('Opened without plan');
  await expect(page.getByTestId('doc-title')).toContainText('Trammel');
  await page.getByTestId('notice').getByRole('button', { name: 'Dismiss' }).click();

  // Dropped on the sheet: a project file opens, anything else says what can be dropped.
  const drop = (name: string, type: string, text: string) =>
    page.evaluate(
      ({ name, type, text }) => {
        const dt = new DataTransfer();
        dt.items.add(new File([text], name, { type }));
        document
          .querySelector('[data-testid="sketch-canvas"]')!
          .dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
      },
      { name, type, text },
    );
  await drop('notes.txt', 'text/plain', 'hi');
  await expect(page.getByTestId('notice')).toContainText('Drop a picture');
  await drop(
    'yoke.mechsketch.json',
    'application/json',
    JSON.stringify(sample('scotch-yoke.mechsketch.json')),
  );
  await expect(page.getByTestId('doc-title')).toContainText('Scotch yoke');
});

test('a right-click on a part with two joints of one kind opens its menu', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'the right-click menu is for wide screens with a mouse');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByTestId('doc-title').click();
  await page.getByRole('button', { name: 'Open the sample Trammel' }).click();
  await page.getByTestId('motion-undrive').click();
  await expect(page.getByTestId('study-panel')).toHaveCount(0);
  // The rod with its two sliding pins: found from the document, right-clicked at each part's place.
  const box = (await page.getByTestId('sketch-canvas').boundingBox())!;
  let labels: string[] = [];
  for (let y = 60; y < box.height - 60 && labels.length < 2; y += 45)
    for (let x = 60; x < box.width - 60 && labels.length < 2; x += 30) {
      await page.mouse.click(box.x + x, box.y + y, { button: 'right' });
      labels = await page.getByRole('menuitem', { name: /^Drive: Pin in slot/ }).allInnerTexts();
      await page.keyboard.press('Escape');
    }
  expect(errors).toEqual([]);
  expect(labels).toHaveLength(2);
  expect(new Set(labels).size).toBe(2);
});

test('the motion panel keeps its speed and plots when the motion is evaluated again', async ({ page }) => {
  await page.getByTestId('doc-title').click();
  await page.getByRole('button', { name: 'Open the sample Quick-return' }).click();
  await page.getByTestId('plot-speed').fill('120');
  const titles = page.getByTestId('plot-title');
  const before = await titles.count();
  const more = await page
    .getByTestId('plot-add')
    .locator('option:not([disabled])')
    .evaluateAll((o) => (o as HTMLOptionElement[]).map((x) => x.value));
  await page.getByTestId('plot-add').selectOption(more.at(-1)!);
  await expect(titles).toHaveCount(before + 1);
  await page.getByTestId('motion-steps').fill('30');
  await page.getByTestId('motion-apply').click();
  await expect(page.getByTestId('study-position')).toContainText('/31');
  await expect(titles).toHaveCount(before + 1);
  await expect(page.getByTestId('plot-speed')).toHaveValue('120');
});

test('Fit shows the drawing beside the open panels; opened details leave the part in sight', async ({
  page,
}, info) => {
  await part(page, [60, 420], [260, 440]);
  const canvas = (await page.getByTestId('sketch-canvas').boundingBox())!;
  const box = (await page.getByTestId('inspector').boundingBox())!;
  // Where the line's ends are on screen now, from the saved view.
  const ends = async () => {
    const d = (await savedDoc(page)) as unknown as {
      view: { center: { x: number; y: number }; zoom: number };
      scale: { nominalMetresPerCssPx: number };
      model: { bodies: { pose: { x: number; y: number } }[] };
      sketch: { primitives: { start: { x: number; y: number }; end: { x: number; y: number } }[] };
    };
    const k = d.view.zoom / d.scale.nominalMetresPerCssPx;
    const pose = d.model.bodies[1]!.pose;
    const p = d.sketch.primitives[0]!;
    return [p.start, p.end].map((e) => ({
      x: canvas.x + canvas.width / 2 + (e.x + pose.x - d.view.center.x) * k,
      y: canvas.y + canvas.height / 2 - (e.y + pose.y - d.view.center.y) * k,
    }));
  };
  const inSight = async () => {
    for (const e of await ends()) {
      const under = e.x > box.x && e.x < box.x + box.width && e.y > box.y && e.y < box.y + box.height;
      expect(under).toBe(false);
      expect(e.x).toBeGreaterThan(canvas.x);
      expect(e.x).toBeLessThan(canvas.x + canvas.width);
      expect(e.y).toBeGreaterThan(canvas.y);
    }
  };
  // On a phone the opened details rise over the part: the view moved up to keep it in sight.
  await inSight();
  await page.keyboard.press('f');
  await page.waitForTimeout(100);
  await inSight();
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-fit-beside-panel.png` });
});

test('phones: closing the details puts the drawing back where it was', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'the details cover the drawing on phones only');
  const centre = async () =>
    ((await savedDoc(page)) as unknown as { view?: { center: { y: number } } }).view!.center.y;
  await part(page, [60, 420], [260, 440]);
  const opened = await centre();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('inspector')).toHaveCount(0);
  await expect.poll(async () => Math.abs((await centre()) - opened)).toBeGreaterThan(1e-4);
  const y = await centre();
  await tap(page, 160, 430);
  await details(page);
  await expect.poll(async () => Math.abs((await centre()) - y)).toBeGreaterThan(1e-4);
  await page.keyboard.press('Escape');
  await expect.poll(async () => Math.abs((await centre()) - y)).toBeLessThan(1e-9);
});

test('narrow phones: the list panel closes, and the sketch list fits', async ({ page }) => {
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 700 });
    await page.getByTestId('open-panel').click();
    const close = (await page.getByRole('button', { name: 'Close panel' }).boundingBox())!;
    const drawer = (await page.getByTestId('drawer').boundingBox())!;
    expect(close.x + close.width).toBeLessThanOrEqual(drawer.x + drawer.width);
    await page.getByRole('button', { name: 'Close panel' }).click();
    await page.getByTestId('doc-title').click();
    const sheet = page.getByTestId('sketches');
    expect(await sheet.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
    const search = (await sheet.locator('.search').boundingBox())!;
    // As wide as the cards under it, no wider.
    const cards = (await sheet.getByTestId('sample-list').boundingBox())!;
    expect(search.x + search.width).toBeLessThanOrEqual(cards.x + cards.width + 0.5);
    await sheet.getByRole('button', { name: 'Open the sample Trammel' }).click();
    const panel = page.getByTestId('study-panel');
    await expect(panel).toBeVisible();
    expect(await panel.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
    await panel.getByRole('button', { name: /^Close/ }).click();
  }
});

test('Esc goes back to Select; what is half drawn, or an open tool menu, goes first', async ({ page }) => {
  const hint = page.getByTestId('status-hint');
  const current = (name: string) =>
    expect(page.locator('[role=application]')).toHaveAttribute('aria-label', new RegExp(`Tool: ${name}`));
  // From every tool with nothing under way: one press.
  for (const [key, name] of [
    ['p', 'pen'],
    ['l', 'line'],
    ['c', 'circle'],
    ['a', 'arc'],
    ['e', 'erase'],
    ['m', 'measure'],
    ['j', 'joint'],
    ['g', 'suggest'],
    ['k', 'set scale'],
  ] as const) {
    await page.keyboard.press(key);
    await current(name);
    await page.keyboard.press('Escape');
    await current('select');
  }
  // A half-drawn line: the first press drops it, the second leaves the tool.
  await page.keyboard.press('l');
  await tap(page, 120, 200);
  await expect(hint).toContainText('Esc cancels');
  await page.keyboard.press('Escape');
  await expect(hint).not.toContainText('Esc cancels');
  await current('line');
  await page.keyboard.press('Escape');
  await current('select');
  // An open tool menu closes, and only that, wherever the focus is.
  await page.keyboard.press('l');
  await page.locator('[data-tool="select"]').first().focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.slot-menu')).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.press('Escape');
  await expect(page.locator('.slot-menu')).toHaveCount(0);
  await current('line');
  await page.keyboard.press('Escape');
  await current('select');
});
