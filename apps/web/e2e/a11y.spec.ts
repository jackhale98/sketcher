import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { audit } from './a11y-audit';
import { tool } from './helpers';

/**
 * Accessibility and odd screen sizes (M8 task 5; plan §14: keyboard paths, labelled controls,
 * contrast; §5.6: tool slots of at least 44 px). The audit (a11y-audit.ts) finds controls with
 * no name, text below WCAG AA contrast, targets under 24 px (WCAG 2.2 AA) and a page wider than
 * the screen; axe-core (owner approved, 2026-12-16) adds its WCAG 2.2 A and AA rules on the same
 * screens: ARIA use, names matching visible text, structure, contrast.
 */

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
});

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function clean(page: Page, where: string) {
  expect(await audit(page, { minTarget: 24 }), where).toEqual([]);
  const axe = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(
    axe.violations.map(
      (v) =>
        `${v.id}: ${v.help} (${v.nodes
          .map((n) => n.target.join(' '))
          .slice(0, 3)
          .join('; ')})`,
    ),
    `${where} (axe)`,
  ).toEqual([]);
}

test('every screen: named controls, readable text, targets of 24 px or more, nothing off the screen', async ({
  page,
}, info) => {
  await clean(page, 'empty sketch');
  await page.getByTestId('open-settings').click();
  await clean(page, 'settings');
  await page.getByTestId('settings').getByRole('button', { name: 'Close' }).click();
  await page.getByTestId('doc-title').click();
  await clean(page, 'sketch list');
  await page.getByRole('button', { name: 'Open the sample Pump linkage' }).click();
  await expect(page.getByTestId('study-panel')).toBeVisible();
  await clean(page, 'a sample with its motion open');
  if (info.project.name !== 'phone') {
    // The tool card sits beside the motion panel, not under it.
    await tool(page, 'joint');
    await page.getByTestId('joint-family').click();
    await clean(page, 'joint picker');
    await page.keyboard.press('Escape');
  }
  await page.goto('/#welcome');
  await clean(page, 'welcome');
  await page.goto('/#help');
  await clean(page, 'help');
  await page.keyboard.press('Escape');
  // E Ink mode: black on white, the same rules.
  await page.getByTestId('open-settings').click();
  await page.getByTestId('eink-mode').selectOption('on');
  await clean(page, 'E Ink settings');
  await page.getByTestId('settings').getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('eink-clean')).toHaveCount(0);
  await page.getByTestId('doc-title').click();
  await clean(page, 'E Ink sketch list');
});

test('odd sizes: nothing wider than the screen, every tool slot 44 px or more and on screen', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'sets its own sizes');
  for (const [w, h] of [
    [320, 568],
    [568, 320],
    [844, 390],
    [1920, 1080],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(150);
    await clean(page, `${w}×${h}`);
    const slots = await page.locator('[aria-label="Tools"]:visible button').evaluateAll((bs) =>
      bs.map((b) => {
        const r = b.getBoundingClientRect();
        return {
          name: b.getAttribute('aria-label'),
          w: r.width,
          h: r.height,
          top: r.top,
          bottom: r.bottom,
          right: r.right,
        };
      }),
    );
    expect(slots.length, `${w}×${h}`).toBeGreaterThanOrEqual(6);
    for (const s of slots) {
      expect(Math.min(s.w, s.h), `${w}×${h} ${s.name}`).toBeGreaterThanOrEqual(44);
      expect(s.top >= 0 && s.bottom <= h && s.right <= w, `${w}×${h} ${s.name} on screen`).toBe(true);
    }
    await page.screenshot({ path: `test-results/screenshots/size-${w}x${h}.png` });
  }
});

test('the keyboard reaches every tool with a visible focus ring, and opens the tool menus with the arrows', async ({
  page,
}, info) => {
  const seen = new Set<string>();
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press('Tab');
    const f = await page.evaluate(() => {
      const e = document.activeElement as HTMLElement | null;
      if (!e || e === document.body) return null;
      const cs = getComputedStyle(e);
      const ring = (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || cs.boxShadow !== 'none';
      return { name: e.getAttribute('aria-label') ?? (e.textContent ?? '').trim(), ring };
    });
    if (!f) continue;
    expect(f.ring, `focus ring on ${f.name}`).toBe(true);
    seen.add(f.name);
  }
  const names = [...seen].join(' | ');
  for (const t of info.project.name === 'phone'
    ? ['Select', 'Pen', 'Shapes', 'Joint', 'Measure', 'More tools']
    : ['Select', 'Pen', 'Line', 'Joint', 'Measure', 'Set scale'])
    expect(names, t).toContain(t);

  // Select: the down arrow opens its menu on the current choice; arrows move; Enter picks.
  const select = page.locator('[data-tool="select"]:visible').first();
  await select.focus();
  await page.keyboard.press('ArrowDown');
  const menu = page.getByRole('menu', { name: 'Drag to select with' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitemradio', { checked: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  await expect(select).toHaveAttribute('aria-label', /lasso/);
  // Escape closes a menu back to its button.
  await select.focus();
  await page.keyboard.press('ArrowDown');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(select).toBeFocused();
  if (info.project.name === 'phone') {
    const more = page.locator('[data-group="more"]');
    await more.focus();
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('menu', { name: 'More tools' }).getByRole('menuitemradio').first(),
    ).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(more).toBeFocused();
  }
});

test('the drawing is described in words for screen readers', async ({ page }) => {
  const canvas = page.getByTestId('sketch-canvas');
  await expect(canvas).toHaveAttribute('aria-label', 'Sketch: empty. Tool: pen.');
  await page.getByTestId('doc-title').click();
  await page.getByRole('button', { name: "Open the sample Watt's linkage" }).click();
  await expect(canvas).toHaveAttribute('aria-label', /^Sketch: \d+ parts, \d+ joints, \d+ strokes/);
});
