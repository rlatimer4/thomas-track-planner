import { test, expect } from '@playwright/test';
test('preserve a chosen curve while generating a compact loop', async ({ page }) => {
  await page.goto('/');
  const curve = page.locator('.palette-item').filter({ has: page.getByText('C', { exact: true }) });
  await curve.focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('Control+a');
  await page.getByRole('button', { name: 'Lock for Auto design' }).click();
  const read = () =>
    page.evaluate(() => {
      const state = JSON.parse(localStorage.getItem('track-planner-state')!);
      return state.layouts.find((l: { id: string }) => l.id === state.currentLayoutId).pieces;
    });
  const [locked] = await read();
  await page.getByRole('button', { name: 'Auto design', exact: true }).click();
  await expect(page.getByText(/Keeping 1 locked/)).toBeVisible();
  await page.getByRole('combobox', { name: 'Design preset' }).selectOption('Toddler Friendly');
  await page.getByText('Design constraints and preferences').click();
  await page.getByLabel('Required codes').fill('UNKNOWN');
  await page.getByText('Generate layouts').click();
  await expect(page.getByText(/Required pieces unavailable/)).toContainText('UNKNOWN');
  await page.getByLabel('Required codes').clear();
  await page.getByRole('combobox', { name: 'Add required piece' }).selectOption('C');
  await expect(page.getByLabel('Required codes')).toHaveValue('C');
  await page.getByLabel('Minimum test circuit').fill('90');
  await page.getByLabel('Fit in a space').check();
  await page.getByLabel('width', { exact: true }).fill('150');
  await page.getByLabel('depth', { exact: true }).fill('100');
  await page.getByText('Generate layouts').click();
  await page.getByText('Open in builder').first().click();
  await expect(page.getByRole('button', { name: 'Unlock section' })).toBeVisible();
  const pieces = await read();
  expect(pieces.length).toBeGreaterThan(1);
  expect(pieces).toContainEqual(locked);
});
