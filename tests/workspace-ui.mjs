import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';

const base = process.env.AVATAR_TEST_URL || 'http://127.0.0.1:8080';
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

for (const [w, h] of [[1440, 960], [1072, 900], [768, 1000], [375, 812]]) {
  await page.setViewportSize({ width: w, height: h });
  await page.goto(base + '/');
  await page.waitForFunction(() => document.documentElement.dataset.avatarReady === 'true');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `horizontal overflow at ${w}`);
  if (w > 860) {
    const a = await page.locator('.adjustments').boundingBox();
    const b = await page.locator('.stage-column').boundingBox();
    assert.ok(a.x >= b.x + b.width - 1, `inspector not right of stage at ${w}`);
  }
  for (const tab of await page.getByRole('tab').all()) {
    await tab.click();
    assert.equal(await tab.getAttribute('aria-selected'), 'true');
    const id = await tab.getAttribute('aria-controls');
    assert.equal(await page.locator('#' + id).isVisible(), true);
  }
  await page.getByRole('tab', { name: '角色', exact: true }).click();
  await page.mouse.move(0, 0);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `test-results/workspace-${w}.png` });
}

// 键盘切换 Tab
await page.setViewportSize({ width: 1440, height: 960 });
await page.getByRole('tab', { name: '动作', exact: true }).click();
await page.getByRole('tab', { name: '动作', exact: true }).focus();
await page.keyboard.press('ArrowRight');
assert.equal(await page.getByRole('tab', { name: '画面', exact: true }).getAttribute('aria-selected'), 'true');

// 衣物避让开关持久化
await page.getByRole('tab', { name: '动作', exact: true }).click();
await page.locator('#clothingClearance').uncheck();
await page.waitForTimeout(500);
await page.reload();
await page.waitForFunction(() => document.documentElement.dataset.avatarReady === 'true');
await page.getByRole('tab', { name: '动作', exact: true }).click();
assert.equal(await page.locator('#clothingClearance').isChecked(), false);
await page.locator('#clothingClearance').check();
await page.waitForTimeout(300);

// 2D 角色卡片一键切换 & 切回 3D
await page.getByRole('tab', { name: '角色', exact: true }).click();
await page.locator('[data-model="cat"]').click();
await page.waitForFunction(() => document.querySelector('#c').hidden === true);
assert.equal(await page.locator('#stageMode').textContent(), '2D');
await page.locator('[data-model="sample"]').click();
await page.waitForFunction(() => document.querySelector('#c').hidden === false);

// 纯净桌面挂件页
await page.emulateMedia({ reducedMotion: 'reduce' });
await page.goto(base + '/widget');
await page.waitForFunction(() => document.documentElement.dataset.avatarReady === 'true');
assert.equal(await page.locator('body').innerText(), '');
assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgba(0, 0, 0, 0)');

assert.deepEqual(errors, []);
await browser.close();
console.log('Workspace: responsive layout, tabs, keyboard, saved clearance, 2D/3D card switch, transparent widget PASS');
