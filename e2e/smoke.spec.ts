import { expect, test } from '@playwright/test';

type Game = { frame: number; metrics: { connectivity: number; pathLength: number }; state: { player: { x: number; y: number } } };

test('built demo loads, renders and runs without page errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto('/index.html#gen=bsp&seed=7');
  await expect(page.locator('canvas#view')).toBeVisible();

  const f0 = await page.evaluate(() => (window as unknown as { __game: Game }).__game.frame);
  await page.waitForFunction((f) => (window as unknown as { __game: Game }).__game.frame > f + 10, f0);

  const m = await page.evaluate(() => (window as unknown as { __game: Game }).__game.metrics);
  expect(m.connectivity).toBe(1);
  expect(m.pathLength).toBeGreaterThan(0);

  // Every generator loads from the select.
  for (const gen of ['ca', 'wfc', 'bsp']) {
    await page.selectOption('#gen', gen);
    await expect(page.locator('#metrics')).toContainText('connectivity');
  }
  await page.keyboard.press('p');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');

  await page.screenshot({ path: 'test-results/demo.png' });

  // Whole-map views (fog off) for each generator, with the unreachable-region overlay on.
  await page.keyboard.press('f');
  await page.keyboard.press('r');
  for (const gen of ['bsp', 'ca', 'wfc']) {
    await page.selectOption('#gen', gen);
    await page.waitForTimeout(100);
    await page.screenshot({ path: `test-results/demo-${gen}.png` });
  }
  expect(errors).toEqual([]);
});
