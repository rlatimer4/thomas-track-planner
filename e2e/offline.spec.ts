import { test, expect } from '@playwright/test';

test('reload and generate a layout entirely offline', async ({ page, context }) => {
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: 'Auto design', exact: true }).click();
  await page.getByText('Generate layouts').click();
  await expect(page.getByText('Open in builder').first()).toBeVisible({ timeout: 15000 });
});
