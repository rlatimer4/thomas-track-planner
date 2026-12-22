import { test, expect } from '@playwright/test';

test('render, build and run a circuit', async ({ page }) => {
  await page.goto('/');
  const curve = page.locator('.palette-item').filter({ has: page.getByText('C', { exact: true }) });
  for (let i = 0; i < 6; i++) await curve.click();
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await expect(page.locator('.scene canvas')).toBeVisible();
  await expect(page.getByRole('status')).toContainText('loop');
  await page.getByText('Animate assembly').click();
  await expect(page.getByRole('status')).toContainText('Assembly complete', { timeout: 15000 });
  await page.getByLabel('Trains', { exact: true }).selectOption('2');
  await page.getByLabel('Opposite directions').check();
  await page.getByText('Run trains', { exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Head-on collision', { timeout: 15000 });
});
