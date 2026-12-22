import { test, expect } from '@playwright/test';

test('start from the empty floor, use the menus and see problems grouped', async ({ page, isMobile }) => {
  await page.goto('/');
  await expect(page.getByText('Lay your first piece of track')).toBeVisible();
  await page.getByRole('button', { name: 'Start with a curve' }).click();
  await expect(page.getByText('Lay your first piece of track')).toBeHidden();
  await expect(page.locator('.canvas .piece')).toHaveCount(1);

  // drawing options stay open while ticking, and close on Escape
  await expect(page.locator('.canvas .piece-tag')).toHaveCount(1);
  await page.getByRole('button', { name: 'Show', exact: true }).click();
  await page.getByLabel('Piece codes and levels').uncheck();
  await expect(page.locator('.canvas .piece-tag')).toHaveCount(0);
  await expect(page.locator('.menu-panel')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.menu-panel')).toHaveCount(0);

  // a menu fits on the screen and its actions work
  await page.getByRole('button', { name: 'Layouts', exact: true }).click();
  const box = (await page.locator('.menu-panel').boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.getByRole('button', { name: 'New layout' }).click();
  await expect(page.locator('.canvas .piece')).toHaveCount(0);

  // a lone curve has two open ends, shown once with a count
  await page.getByRole('button', { name: 'Start with a curve' }).click();
  if (isMobile) await page.getByRole('button', { name: /Checks/ }).click();
  await expect(page.locator('.issue').filter({ hasText: 'Open track end' })).toHaveCount(1);
  await expect(page.locator('.issue').filter({ hasText: 'Open track end' }).locator('.count')).toHaveText('×2');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
