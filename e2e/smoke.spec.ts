import { expect, test } from '@playwright/test';
import './api.ts';


test('game boots to the title, starts a run and plays without page errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto('/index.html');
  await expect(page.locator('#title.active')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('canvas#world')).toBeVisible();
  const f0 = await page.evaluate(() => window.__game.frame);
  await page.waitForFunction((f) => window.__game.frame > f + 10, f0);

  await page.click('button[data-action="new"]');
  // The very first New run shows a one-time intro card.
  await expect(page.locator('#intro.active')).toBeVisible();
  await page.click('#intro button[data-action="descend-now"]');
  await page.waitForFunction(() => window.__game.screen === 'game');
  for (const k of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'd', 's']) {
    await page.keyboard.press(k);
    await page.waitForTimeout(90);
  }
  await page.evaluate(() => window.__game.autoplay(120));
  const st = await page.evaluate(() => window.__game.state);
  expect(st!.turn).toBeGreaterThan(0);

  await page.keyboard.press('Escape');
  await expect(page.locator('#pause.active')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.__game.screen === 'game');
  await page.keyboard.press('F1');
  await expect(page.locator('#eng')).toBeVisible();
  await page.keyboard.press('F1');

  const f1 = await page.evaluate(() => window.__game.frame);
  await page.waitForFunction((f) => window.__game.frame > f + 5, f1);
  expect(errors).toEqual([]);
});

test('generator lab still loads', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/lab.html#gen=bsp&seed=7');
  await expect(page.locator('canvas#view')).toBeVisible();
  for (const gen of ['ca', 'wfc', 'bsp']) {
    await page.selectOption('#gen', gen);
    await expect(page.locator('#metrics')).toContainText('connectivity');
  }
  expect(errors).toEqual([]);
});
