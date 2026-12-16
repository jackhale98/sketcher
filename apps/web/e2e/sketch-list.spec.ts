import { expect, test, type Page } from '@playwright/test';
import { gesture, line } from './helpers';

/** Owner feedback: old sketches can be deleted, and a delete can be undone from Recently deleted. */

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
});

async function settings(page: Page) {
  await page.getByTestId('open-settings').click();
  return page.getByTestId('settings');
}

async function library(page: Page) {
  await page.getByTestId('doc-title').click();
  return page.getByTestId('sketches');
}

async function newSketch(page: Page, title: string) {
  const s = await library(page);
  await s.getByTestId('new-sketch').click();
  await gesture(page, line([100, 200], [200, 200]), { kind: 'pen' });
  const t = (await settings(page)).getByRole('textbox', { name: 'Title' });
  await t.fill(title);
  await t.press('Tab');
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
}

test('delete a sketch, restore it, delete the open one, delete one forever', async ({ page }, info) => {
  await newSketch(page, 'Bracket');
  await newSketch(page, 'Gripper');
  let s = await library(page);
  const list = s.getByTestId('sketch-list');
  const card = (name: string) => list.getByRole('listitem').filter({ hasText: name });
  const del = async (name: string) => {
    await card(name)
      .getByRole('button', { name: `More for ${name}` })
      .click();
    await card(name).getByTestId('delete-sketch').click();
  };
  await expect(card('Gripper')).toContainText('Open now');
  await expect(card('Bracket').locator('svg path').first()).toHaveAttribute('d', /^M/);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-sketch-library.png` });
  await del('Bracket');
  await expect(list).not.toContainText('Bracket');
  const trash = s.getByTestId('trash-list');
  await expect(trash).toContainText('Bracket');
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-sketch-trash.png` });
  await trash.getByTestId('restore-sketch').click();
  await expect(list).toContainText('Bracket');
  await expect(s.getByTestId('trash-list')).toHaveCount(0);

  // Deleting the open sketch opens the most recent other one.
  await del('Gripper');
  await expect(page.getByTestId('doc-title')).toContainText('Bracket');
  await expect(list).not.toContainText('Gripper');

  // Delete forever takes a second tap.
  const row = s.getByTestId('trash-list').getByRole('listitem').filter({ hasText: 'Gripper' });
  await row.getByTestId('purge-sketch').click();
  await expect(row.getByTestId('purge-sketch')).toHaveText('Tap again to delete');
  await row.getByTestId('purge-sketch').click();
  await expect(s.getByTestId('trash-list')).toHaveCount(0);
  await page.getByRole('button', { name: 'Close' }).click();
  // Survives a reload.
  await page.reload();
  s = await library(page);
  await expect(s.getByTestId('sketch-list')).not.toContainText('Gripper');
  await expect(s.getByTestId('trash-list')).toHaveCount(0);
});
