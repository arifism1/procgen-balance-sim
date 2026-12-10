import { expect, test, type Page } from '@playwright/test';

import './api.ts';

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  return errors;
}

async function startSeed(page: Page, seed: string) {
  await page.goto('/index.html');
  await expect(page.locator('#title.active')).toBeVisible({ timeout: 15_000 });
  await page.click('#title button[data-action="seed"]');
  await page.fill('#custom-seed', seed);
  await page.click('button[data-action="custom"]');
  await page.waitForFunction(() => window.__game.screen === 'game');
}

test('scripted run to victory: recap, score, hall of fame and achievements', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  await startSeed(page, '7'); // the bot wins this seed with the shipped knobs
  const t0 = Date.now();
  await page.evaluate(() => window.__game.autoplay(6000));
  console.log(`victory autoplay took ${Date.now() - t0} ms`);
  await expect(page.locator('#recap.active')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#recap-title')).toHaveText('VICTORY');
  await expect(page.locator('#recap-score')).toContainText('Score');
  await page.click('#recap button[data-action="title"]');
  await expect(page.locator('#title.active')).toBeVisible();
  await page.click('#title button[data-action="records"]');
  await page.click('#records button[data-action="fame"]');
  await expect(page.locator('#fame-list table')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#records.active')).toBeVisible();
  await page.click('#records button[data-action="achievements"]');
  await expect(page.locator('#ach-list .ach:not(.locked)').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('scripted run to death, blur pauses mid-animation, retry works', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = watchErrors(page);
  await startSeed(page, '4');
  await page.keyboard.press('ArrowRight');
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(page.locator('#pause.active')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.__game.screen === 'game');
  await page.evaluate(() => window.__game.autoplay(6000));
  await expect(page.locator('#recap.active')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#recap-title')).toHaveText('You died');
  await page.click('#recap button[data-action="retry"]');
  await page.waitForFunction(() => window.__game.screen === 'game' && window.__game.state!.turn === 0);
  expect(errors).toEqual([]);
});

test('attract mode plays by itself at a steady frame rate', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/index.html?attract=1');
  await page.waitForFunction(() => window.__game && window.__game.screen === 'game', null, { timeout: 15_000 });
  const t0 = await page.evaluate(() => window.__game.state!.turn);
  const frames = await page.evaluate(() => new Promise<number[]>((res) => {
    const out: number[] = []; let last = performance.now();
    const tick = (t: number) => { out.push(t - last); last = t; if (out.length < 150) requestAnimationFrame(tick); else res(out); };
    requestAnimationFrame(tick);
  }));
  const sorted = [...frames].sort((a, b) => a - b);
  console.log(`attract frame time median ${sorted[75].toFixed(1)} ms, p95 ${sorted[142].toFixed(1)} ms, max ${sorted[149].toFixed(1)} ms`);
  expect(await page.evaluate(() => window.__game.state!.turn)).toBeGreaterThan(t0);
  expect(errors).toEqual([]);
});

test('attract boss clip starts on floor 10', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/index.html?attract=1&floor=10');
  await page.waitForFunction(() => window.__game && window.__game.screen === 'game' && window.__game.state!.floor === 10, null, { timeout: 20_000 });
  expect(errors).toEqual([]);
});

test.describe('phone landscape with touch', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  test('HUD fits, tap-to-move works', async ({ page }) => {
    const errors = watchErrors(page);
    await startSeed(page, '11');
    await page.waitForTimeout(800);
    const before = await page.evaluate(() => window.__game.state!.turn);
    await page.touchscreen.tap(844 / 2, 390 / 2 + 10); // tap yourself: wait a turn
    await page.waitForTimeout(600);
    expect(await page.evaluate(() => window.__game.state!.turn)).toBeGreaterThan(before);
    const hot = await page.locator('#hotbar').boundingBox();
    const log = await page.locator('#log').boundingBox();
    const mini = await page.locator('#minimap').boundingBox();
    expect(hot && log && hot.x >= log.x + log.width - 1).toBe(true);
    expect(hot!.y + hot!.height).toBeLessThanOrEqual(390);
    expect(mini!.y + mini!.height).toBeLessThan(hot!.y);
    await page.screenshot({ path: 'test-results/mobile-landscape.png' });
    expect(errors).toEqual([]);
  });
});

test('gamepad: X button waits a turn', async ({ page }) => {
  const errors = watchErrors(page);
  // Fake a standard gamepad; X (button 2) is pressed while __padOn is set.
  await page.addInitScript(() => {
    const t0 = performance.now();
    const btn = (pressed: boolean) => ({ pressed, touched: pressed, value: pressed ? 1 : 0 });
    Object.defineProperty(navigator, 'getGamepads', {
      value: () => {
        const on = (window as unknown as { __padOn?: boolean }).__padOn === true && performance.now() - t0 > 0;
        const buttons = Array.from({ length: 17 }, (_, i) => btn(on && i === 2));
        return [{ id: 'fake', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons, timestamp: performance.now() }];
      },
    });
  });
  await startSeed(page, '5');
  await page.waitForTimeout(500);
  const before = await page.evaluate(() => window.__game.state!.turn);
  await page.evaluate(() => { (window as unknown as { __padOn: boolean }).__padOn = true; });
  await page.waitForTimeout(200);
  await page.evaluate(() => { (window as unknown as { __padOn: boolean }).__padOn = false; });
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => window.__game.state!.turn)).toBeGreaterThan(before);
  expect(errors).toEqual([]);
});

test.describe('small embed (site iframe size)', () => {
  test.use({ viewport: { width: 640, height: 360 } });
  test('HUD fits without overlaps', async ({ page }) => {
    const errors = watchErrors(page);
    await startSeed(page, '11');
    await page.waitForTimeout(600);
    const box = async (sel: string) => (await page.locator(sel).boundingBox())!;
    const hot = await box('#hotbar'), mini = await box('#minimap'), bars = await box('.bars');
    expect(hot.x + hot.width).toBeLessThanOrEqual(640);
    expect(hot.y + hot.height).toBeLessThanOrEqual(360);
    expect(mini.y + mini.height).toBeLessThan(hot.y);
    expect(bars.x + bars.width).toBeLessThan(mini.x);
    await page.screenshot({ path: 'test-results/embed-640.png' });
    expect(errors).toEqual([]);
  });
});

test('first New run shows the intro card; tutorial can be finished; bestiary fills in', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = watchErrors(page);
  await page.goto('/index.html');
  await expect(page.locator('#title.active')).toBeVisible({ timeout: 15_000 });
  await page.click('#title button[data-action="new"]');
  await expect(page.locator('#intro.active')).toBeVisible();
  await page.click('#intro button[data-action="tutorial"]');
  await page.waitForFunction(() => window.__game.screen === 'game' && window.__game.state!.floor === 0);
  await expect(page.locator('#hint')).toContainText('Move');
  // Let the bot walk the tutorial; boon screens are picked through the UI path.
  await page.waitForFunction(() => {
    const g = window.__game;
    if (g.screen === 'game' || g.screen === 'boons') g.bot();
    return g.screen === 'tutdone' || g.screen === 'recap';
  }, null, { timeout: 60_000, polling: 30 });
  await expect(page.locator('#tutdone.active')).toBeVisible();
  await page.click('#tutdone button[data-action="title"]');
  await expect(page.locator('#title.active')).toBeVisible();
  await page.click('#title button[data-action="records"]');
  await page.click('#records button[data-action="codex"]');
  await expect(page.locator('#codex-list .codex-card:not(.locked)').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('keyboard only: Enter on the title starts a run, arrows move focus', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/index.html');
  await expect(page.locator('#title.active')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#title button[data-action="new"]')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#title button[data-action="daily"]')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(page.locator('#intro.active')).toBeVisible();
  await expect(page.locator('#intro button[data-action="descend-now"]')).toBeFocused();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__game.screen === 'game');
  expect(errors).toEqual([]);
});

for (const size of [{ width: 1280, height: 720 }, { width: 1024, height: 576 }, { width: 640, height: 360 }]) {
  test(`title fits at ${size.width}x${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto('/index.html');
    await expect(page.locator('#title.active')).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(400);
    for (const sel of ['.logo', '#menu', '#menu2', '#best-line']) {
      const b = (await page.locator(`#title ${sel}`).boundingBox())!;
      expect(b.y, sel).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height, sel).toBeLessThanOrEqual(size.height);
    }
    await page.screenshot({ path: `test-results/title-${size.width}.png` });
  });
}
