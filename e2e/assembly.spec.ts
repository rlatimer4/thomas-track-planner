import { test, expect } from '@playwright/test';

test('follow a plan, resume after reload and print all steps', async ({ page }) => {
  await page.goto('/');
  const straight = page.locator('.palette-item').filter({ has: page.getByText('S1', { exact: true }) });
  await straight.click();
  await straight.click();
  const guide = page.getByRole('button', { name: 'Build Along' });
  await guide.click();
  await expect(page.getByText('Step 1 of 2')).toBeVisible();
  await page.getByText('Mark complete').click();
  await expect(page.getByText('Step 2 of 2')).toBeVisible();
  await page.reload();
  await guide.click();
  await expect(page.getByText('Step 2 of 2')).toBeVisible();
  await page.getByText('Mark complete').click();
  await expect(page.getByText('All steps complete')).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.guide-controls')).toBeHidden();
  await expect(page.locator('.guide-list li')).toHaveCount(2);
  expect((await page.pdf()).length).toBeGreaterThan(1000);
});

for (const version of [1, 2])
  test('migrate version ' + version + ' and restore backup', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => localStorage.getItem('track-planner-state'));
    await page.evaluate((version) => {
      const key = 'track-planner-state';
      const data = JSON.parse(localStorage.getItem(key)!);
      delete data.assembly;
      data.version = version;
      data.layouts[0].name = 'Old layout';
      data.inventory.loose.S1 = 42;
      localStorage.setItem(key, JSON.stringify(data));
    }, version);
    await page.reload();
    const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('track-planner-state')!));
    await expect.poll(async () => (await read()).version).toBe(3);
    expect((await read()).inventory.loose.S1).toBe(42);
    await page.locator('.palette-item').first().click();
    await expect.poll(async () => (await read()).layouts[0].pieces.length).toBe(1);
    await page.getByRole('button', { name: 'Settings' }).click();
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByText('Restore previous save').click();
    await expect.poll(async () => (await read()).layouts[0].pieces.length).toBe(0);
    expect((await read()).layouts[0].name).toBe('Old layout');
  });
