// Full browser flow at 375px. Run: npx playwright install chromium (once), then npm run test:ui
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');
const openDb = require('../db');
const createApp = require('../server');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kharcha-ui-'));
  const db = openDb(path.join(dir, 'ui.db'));
  const server = createApp(db).listen(0);
  const browser = await chromium.launch();
  const errors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 }, timezoneId: 'Asia/Kolkata' });
    const page = await context.newPage();
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => d.accept());
    // 00:30 IST on 25 Dec is still 24 Dec in UTC, which catches UTC date bugs.
    await page.clock.install({ time: new Date('2026-12-25T00:30:00+05:30') });

    const see = (text) => page.getByText(text).first().waitFor();
    const total = (value) => page.waitForFunction((v) => document.querySelector('#monthTotal').textContent === v, value);
    const noSideScroll = async (where) => {
      const wide = await page.evaluate(() => Math.max(document.documentElement.scrollWidth,
        ...[...document.querySelectorAll('dialog[open]')].map((d) => d.scrollWidth - d.clientWidth + innerWidth)));
      assert.ok(wide <= 375, `sideways scroll (${wide}px) on ${where}`);
    };
    const add = async (amount, category, note) => {
      await page.click('#add');
      assert.equal(await page.inputValue('[name=date]'), '2026-12-25');
      await page.fill('[name=amount]', amount);
      await page.click(`#pick label:has-text("${category}")`);
      await page.fill('[name=note]', note);
      await noSideScroll('add sheet');
      if (category === 'Food') await page.screenshot({ path: 'test-results/sheet.png' });
      await page.getByRole('button', { name: 'Save expense' }).click();
    };
    const signIn = async (button) => {
      await page.fill('[name=username]', 'meera');
      await page.fill('[name=password]', 'secret-pass-1');
      await page.getByRole('button', { name: button, exact: true }).click();
    };

    await page.goto(`http://localhost:${server.address().port}`);
    await see('See where your money goes.');
    await noSideScroll('login');
    await page.click('#authToggle');
    await signIn('Create account');
    await see('No expenses in December 2026.');
    await noSideScroll('empty dashboard');
    await page.screenshot({ path: 'test-results/empty.png' });

    // Logging out straight after signup must show "Log in", not "Create account".
    await page.click('#logout');
    await see('See where your money goes.');
    await signIn('Log in');
    await see('No expenses in December 2026.');

    await add('1234.50', 'Food', '<img src=x onerror=alert(1)> lunch');
    await total('₹1,234.50');
    assert.equal(await page.locator('#list img').count(), 0, 'note must be shown as text');
    await add('122222', 'Rent', 'December rent for the flat with a very long note to check wrapping on narrow phones');
    await total('₹1,23,456.50');
    await add('350', 'Travel', '');
    await total('₹1,23,806.50');

    await page.getByRole('button', { name: 'Edit Food ₹1,234.50' }).click();
    await page.fill('[name=amount]', '4200');
    await page.getByRole('button', { name: 'Save expense' }).click();
    await total('₹1,26,772');

    await page.click('[data-filter=Health]');
    await see('No Health expenses in December 2026.');
    await page.click('[data-filter=Travel]');
    assert.equal(await page.locator('#list li').count(), 1);
    await page.click('[data-filter=All]');

    await page.getByRole('button', { name: 'Delete Travel ₹350' }).click();
    await total('₹1,26,422');
    assert.equal(await page.locator('#list li').count(), 2);
    assert.equal(await page.textContent('#todayTotal'), '₹1,26,422');
    assert.equal(await page.textContent('#topCategory'), '🏠 Rent');
    await noSideScroll('dashboard');
    await page.waitForTimeout(1500);
    await page.screenshot({ path: 'test-results/dashboard.png' });

    await page.click('#prev');
    await see('No expenses in November 2026.');
    await total('₹0');
    await page.click('#next');
    await total('₹1,26,422');

    await page.reload();
    await total('₹1,26,422');
    await page.click('#logout');
    await see('See where your money goes.');
    await signIn('Log in');
    await total('₹1,26,422');

    await page.setViewportSize({ width: 1100, height: 800 });
    await page.waitForTimeout(1200);
    await page.screenshot({ path: 'test-results/desktop.png' });
    assert.deepEqual(errors, [], 'console errors');
    console.log('UI test passed: full flow, 375px width, no console errors');
  } catch (err) {
    if (errors.length) console.error('Console errors:', errors);
    throw err;
  } finally {
    await browser.close();
    server.close();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((err) => { console.error(err); process.exit(1); });
