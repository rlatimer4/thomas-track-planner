import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
test('download a starter plan and open a copy', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Gallery' }).click();
  const card = page.getByRole('article').filter({ hasText: 'First circle' });
  const download = page.waitForEvent('download');
  await card.getByText('Download').click();
  const file = await download;
  const data = JSON.parse(await readFile(await file.path(), 'utf8'));
  expect(data.layout.pieces).toHaveLength(6);
  await card.getByText('Use a copy').click();
  await expect(page.getByLabel('Layout name')).toHaveValue('First circle');
  await page.getByRole('button', { name: 'Build Along' }).click();
  await expect(page.getByText('Step 1 of 6')).toBeVisible();
});
