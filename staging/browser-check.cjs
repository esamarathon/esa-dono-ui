const assert = require('node:assert/strict');
const { chromium } = require('playwright');
(async () => {
 const browser = await chromium.launch({ headless: true });
 const context = await browser.newContext({ viewport: { width: 1024, height: 600 } });
 const page = await context.newPage();
 const errors = [];
 page.on('pageerror', error => errors.push(error.message));
 const base = 'https://donate.codescales.xyz';
 try {
  await page.goto(base + '/kollekt/', { waitUntil: 'domcontentloaded' });
  await page.locator('input[autocomplete="username"]').waitFor({ timeout: 120000 });
  assert.equal(await page.evaluate(() => document.baseURI), base + '/kollekt/');
  await page.locator('input[autocomplete="username"]').fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill('admin');
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL(url => url.pathname.startsWith('/kollekt/') && !url.pathname.includes('/login'), { timeout: 60000 });
  await page.goto(base + '/kollekt/donations', { waitUntil: 'domcontentloaded' });
  // The default page is paginated; newer simulator donations can displace fixtures.
  await page.getByRole('button', { name: 'Staging incentive list demo', exact: true }).click();
  await page.locator('.donation').filter({ has: page.locator('header h3').filter({ hasText: 'Staging incentive list demo' }) }).waitFor({ timeout: 60000 });
  assert.equal(await page.evaluate(() => document.baseURI), base + '/kollekt/');
  console.log('PASS: Kollekt browser login, base URI, deep link and real donation view');
  for (const [name, path] of [['reader', '/kollekt/default-event/reader'], ['prompter', '/kollekt/prompter?staging-incentive-list-demo=true']]) {
   await page.goto(base + path, { waitUntil: 'networkidle' });
   if (name === 'reader') await page.getByRole('button', { name: 'Staging incentive list demo', exact: true }).click();
   const donation = page.locator('.donation').filter({ has: page.locator('header h3').filter({ hasText: 'Staging incentive list demo' }) });
   await donation.waitFor({ timeout: 60000 });
   assert.equal(await donation.locator('.flex-fill').count(), 4);
   assert.ok((await donation.innerText()).includes('3.00 USD'));
   assert.ok((await donation.innerText()).includes('4.00 USD'));
   // Reader/prompter progress widgets use cards, unlike the incentive-list pages.
   await page.locator('#mainview h4.card-title').nth(3).waitFor();
   assert.equal(await page.locator('#mainview h4.card-title').count(), 4);
   assert.equal(await page.locator('#mainview .card-body .progress.flex-fill').count(), 2);
   console.log('PASS:', name, 'renders all four selections and two poll/target progress panels');
   if (name === 'prompter') {
    const bounds = await page.evaluate(() => {
     const shell = document.querySelector('.page');
     const main = document.querySelector('#mainview').getBoundingClientRect();
     const footer = document.querySelector('.prompter-controls').getBoundingClientRect();
     return { scrollWidth: shell.scrollWidth, width: shell.clientWidth, scrollHeight: shell.scrollHeight, height: shell.clientHeight, mainBottom: main.bottom, footerTop: footer.top };
    });
    assert.ok(bounds.scrollWidth <= bounds.width + 1 && bounds.scrollHeight <= bounds.height + 1);
    assert.ok(bounds.mainBottom <= bounds.footerTop + 1);
    console.log('PASS: 1024x600 prompter content stays inside the canvas without overlapping controls');
   }
  }

  await page.goto(base + '/overlay/dashboard/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => globalThis.socket?.connected, null, { timeout: 60000 });
  console.log('PASS: prefixed NodeCG dashboard and WebSocket connection');
  await page.goto(base + '/overlay/bundles/esa-layouts-v2/graphics/omnibar/main.html', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => globalThis.socket?.connected && globalThis.nodecg, null, { timeout: 60000 });
  const total = await page.evaluate(() => new Promise((resolve, reject) => {
    globalThis.socket.emit('replicant:read', { namespace: 'esa-layouts-v2', name: 'donationTotalStream' },
      (error, value) => error ? reject(error) : resolve(value));
  }));
  assert.ok(Number.isFinite(total));
  assert.ok(page.url().includes('/overlay/bundles/') && !page.url().includes('/instance/'));
  console.log('PASS: prefixed overlay graphic registers and reads live stream total');
  await page.waitForFunction(() => {
    const element = document.querySelector('[class*="_Total_"]');
    const total = nodecg.Replicant('donationTotal').value;
    return Number.isFinite(total) && element && Number(element.textContent.replace(/[^0-9]/g, '')) === Math.floor(total);
  }, null, { timeout: 30000 });
  console.log('PASS: the actual rendered whole-dollar charity counter matches the live Event total');
  assert.deepEqual(errors, []);
  console.log('PASS: no browser page errors');
 } finally {
  // Revoke only this test's Kollekt login; never print its API key.
  try {
   await page.evaluate(async () => {
    const state = JSON.parse(localStorage.getItem('auth') || 'null');
    if (state?.apiKey) await fetch('/kollekt/api/Authentication/logout', { method: 'POST', headers: { Authorization: state.apiKey } });
   });
  } catch {}
  await context.close();
  await browser.close();
 }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
