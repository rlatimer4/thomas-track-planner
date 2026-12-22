import { test, expect } from '@playwright/test';

test('compare a kit without changing the collection, then build a result', async ({ page }) => {
  await page.goto('/');
  const tab = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await tab('My track');
  await page.getByLabel('Search kits').fill('glk80');
  await expect(page.locator('.kit-grid .kit')).toHaveCount(1);
  await page.getByText('Identify by track shapes').click();
  await expect(page.locator('.kit-grid svg').first()).toBeVisible();
  await page.getByLabel('New collection name').fill('Travel');
  await tab('Create empty collection');
  await expect(page.getByText(/You own 0 track pieces/)).toBeVisible();
  await page.getByLabel('Collection', { exact: true }).selectOption('Home');
  await tab('Auto design');
  await page.getByLabel('What if I add one kit?').selectOption('FXX64');
  await tab('Generate layouts');
  await expect(page.getByText('Results for Home + FXX64')).toBeVisible({ timeout: 15000 });
  await page.getByText('Open in builder').first().click();
  await tab('Build Along');
  await expect(page.getByText(/Step 1 of/)).toBeVisible();
  await page.reload();
  await tab('My track');
  await page.getByLabel('Search kits').fill('FXX64');
  await expect(page.locator('.kit .val')).toHaveText('0');
  await page.getByLabel('Collection', { exact: true }).selectOption('Travel');
  await expect(page.getByText(/You own 0 track pieces/)).toBeVisible();
  await expect(page.getByText('What if you add one kit?')).toBeVisible();
});

test('keep a local reference photo across reloads', async ({ page }) => {
  await page.goto('/');
  async function findKit() {
    await page.getByRole('button', { name: 'My track' }).click();
    await page.getByLabel('Search kits').fill('GLK80');
    await page.getByText('Reference photo', { exact: true }).click();
  }
  await findKit();
  await page.getByLabel('Photo for GLK80').setInputFiles('public/icon-192.png');
  await expect(page.locator('.kit-photo')).toBeVisible();
  await page.reload();
  await findKit();
  await expect(page.locator('.kit-photo')).toHaveJSProperty('naturalWidth', 192);
  await page.getByText('Remove photo').click();
  await expect(page.locator('.kit-photo')).toHaveCount(0);
});
