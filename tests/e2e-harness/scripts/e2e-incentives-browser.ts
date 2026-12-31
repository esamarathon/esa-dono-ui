// Browser-only evidence. Never changes Replicants, inventory, or fulfillment.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Browser, Page } from 'playwright';

interface FixtureReport {
  runId: string; prefix: string;
  fixtures: {
    rewards: { id: string; title: string; type: string; checkoutQuantity: number }[];
    polls: { id: string; title: string; expectedOptions: { id: string; cents: number }[] }[];
    targets: { id: string; title: string; expectedCents: number; targetCents: number }[];
    mixed?: { donationId: string; donor: string; tagSlug: string; tagName: string; rewards: number; pollNames: string[]; targetNames: string[] };
  };
}
interface Result { case: string; status: 'PASS' | 'FAIL' | 'BLOCKED'; detail: string }
const require = createRequire(`${process.cwd()}/package.json`);
const { chromium } = require('playwright');
const report = JSON.parse(readFileSync('/results/matrix.json', 'utf8')) as FixtureReport;
const publicHost = process.env.E2E_PUBLIC_HOST ?? 'localhost';
const web = `http://${publicHost}:${process.env.E2E_KOLLEKT_WEB_PORT ?? '18081'}`;
const api = process.env.E2E_KOLLEKT_PUBLIC_API_URL ?? `http://${publicHost}:18082/`;
const overlay = process.env.E2E_OVERLAY_PUBLIC_URL ?? `http://${publicHost}:9090`;
const results: Result[] = [];
const errors: string[] = [];
let browser: Browser | undefined;
let page: Page | undefined;
let token: string | undefined;

function result(name: string, status: Result['status'], detail: string) {
  results.push({ case: name, status, detail }); console.log(`${status}: ${name}: ${detail}`);
}
async function check(name: string, fn: () => Promise<void>) {
  try { await fn(); result(name, 'PASS', 'Actual rendered content/values verified'); }
  catch (e) { result(name, 'FAIL', e instanceof Error ? e.message : String(e)); }
}
async function kget<T>(path: string): Promise<T> {
  const r = await fetch(new URL(path, api), { headers: { Authorization: token! }, signal: AbortSignal.timeout(15000) });
  assert.equal(r.status, 200); return await r.json() as T;
}
function escape(s: string) { return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!)); }

async function main() {
  mkdirSync('/results/screenshots', { recursive: true });
  browser = await chromium.launch({ headless: true });
  const context = await browser!.newContext({ viewport: { width: 1500, height: 1000 }, locale: 'en-US' });
  page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`${web}/login`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.locator('input[autocomplete="username"]').fill(process.env.E2E_KOLLEKT_USERNAME ?? 'admin');
  await page.locator('input[autocomplete="current-password"]').fill(process.env.E2E_KOLLEKT_PASSWORD ?? 'admin');
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL(url => url.pathname !== '/login', { timeout: 30000 });
  token = await page.evaluate(() => {
    const raw = localStorage.getItem('auth'); const auth = JSON.parse(raw ?? '{}') as { apiKey?: string; ApiKey?: string };
    return auth.apiKey ?? auth.ApiKey;
  });
  assert.ok(token, 'Browser login did not persist a session');
  result('Kollekt browser login', 'PASS', 'Logged in through the actual UI; token will be revoked');

  if (process.env.E2E_BROWSER_SCOPE === 'navigation') {
    await check('Prompter Next/Previous/Home navigation', async () => {
      await page!.goto(`${web}/prompter`, { waitUntil: 'networkidle', timeout: 60000 });
      const title = page!.locator('.donation h3.card-title');
      await title.waitFor({ state: 'visible', timeout: 20000 });
      const first = await title.innerText();
      const next = page!.getByRole('button', { name: 'Next', exact: true });
      assert.ok(await next.isEnabled(), 'Unfiltered queue has no next donation');
      await next.click();
      await page!.waitForFunction(previous => document.querySelector('.donation h3.card-title')?.textContent?.trim() !== previous.trim(), first);
      assert.notEqual(await title.innerText(), first);
      assert.match(await page!.locator('.prompter-position').innerText(), /Donation 2 of/);
      await page!.getByRole('button', { name: 'Previous', exact: true }).click();
      await page!.waitForFunction(previous => document.querySelector('.donation h3.card-title')?.textContent?.trim() === previous.trim(), first);
      await next.click();
      await page!.waitForFunction(previous => document.querySelector('.donation h3.card-title')?.textContent?.trim() !== previous.trim(), first);
      await page!.getByRole('button', { name: 'Home', exact: true }).click();
      await page!.waitForFunction(previous => document.querySelector('.donation h3.card-title')?.textContent?.trim() === previous.trim(), first);
      await page!.screenshot({ path: '/results/screenshots/prompter-navigation.png' });
    });
    await check('Prompter filtered end-of-list state', async () => {
      const filter = process.env.E2E_PROMPTER_FILTER || report.fixtures.mixed?.tagSlug;
      assert.ok(filter, 'No single-donation filter supplied');
      await page!.goto(`${web}/prompter?${encodeURIComponent(filter)}=true`, { waitUntil: 'networkidle', timeout: 60000 });
      await page!.locator('.donation').waitFor({ state: 'visible', timeout: 20000 });
      assert.match(await page!.locator('.prompter-position').innerText(), /Donation 1 of 1/);
      assert.ok(await page!.getByRole('button', { name: 'Next', exact: true }).isDisabled());
      await page!.screenshot({ path: '/results/screenshots/prompter-last-donation.png' });
    });
    return;
  }

  const mixed = report.fixtures.mixed;
  assert.ok(mixed, 'Matrix has no mixed-cart fixture for list rendering');
  const prompterOnly = process.env.E2E_BROWSER_SCOPE === 'prompter';
  const views = prompterOnly ? [['prompter', `/prompter?${mixed.tagSlug}=true`]] : [['donations', '/donations'], ['reader', '/e2e-overlay-event/reader'], ['prompter', `/prompter?${mixed.tagSlug}=true`]];
  for (const [label, path] of views) {
    await check(`Kollekt ${label}: every received incentive`, async () => {
      await page!.goto(`${web}${path}`, { waitUntil: 'networkidle', timeout: 60000 });
      if (label !== 'prompter') await page!.getByRole('button', { name: mixed.tagName, exact: true }).click();
      const donation = page!.locator('.donation').filter({ hasText: mixed.donor });
      await donation.waitFor({ state: 'visible', timeout: 20000 });
      const items = label === 'donations' ? donation.locator('.donation-redeem') : donation.locator('.flex-fill');
      assert.equal(await items.count(), mixed.rewards + mixed.pollNames.length + mixed.targetNames.length);
      for (const name of [...mixed.pollNames, ...mixed.targetNames]) assert.ok((await donation.innerText()).includes(name));
      for (const name of mixed.targetNames) {
        const target = report.fixtures.targets.find(target => target.title === name);
        assert.ok(target, `Missing expected target fixture: ${name}`);
        const row = items.filter({ hasText: name });
        assert.equal(await row.count(), 1, `Expected one received target: ${name}`);
        assert.ok((await row.innerText()).includes(`${(target.expectedCents / 100).toFixed(2)} USD`), `Wrong received amount for ${name}`);
      }
      if (label !== 'donations') {
        for (const name of [...mixed.pollNames, ...mixed.targetNames]) await page!.getByRole('heading', { name, exact: true }).waitFor({ state: 'visible', timeout: 10000 });
      }
    });
    await page.screenshot({ path: `/results/screenshots/kollekt-${label}.png`, fullPage: true });
    if (label === 'prompter') {
      for (const width of [1024, 1500]) await check(`Prompter containment at ${width}px`, async () => {
        await page!.setViewportSize({ width, height: 600 });
        const bounds = await page!.evaluate(() => {
          const outer = document.querySelector('.page')!;
          const main = document.querySelector('#mainview')!;
          const card = document.querySelector('.donation')!;
          const actions = document.querySelector('.actions')!;
          const reload = document.querySelector('#autoreloader')!;
          const rectangle = (el: Element) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
          const c = rectangle(card);
          return {
            viewport: innerWidth, outer: rectangle(outer), main: rectangle(main), actions: rectangle(actions), reload: rectangle(reload),
            scrollWidth: outer.scrollWidth, clientWidth: outer.clientWidth, scrollHeight: outer.scrollHeight, clientHeight: outer.clientHeight,
            itemsOutsideCard: [...card.querySelectorAll('.flex-fill')].filter(el => { const r = rectangle(el); return r.left < c.left - 1 || r.right > c.right + 1 || r.bottom > c.bottom + 1; }).length,
          };
        });
        assert.equal(bounds.outer.width, 1024, 'Prompter hardware canvas width must stay fixed');
        assert.equal(bounds.outer.height, 600, 'Prompter hardware canvas height must stay fixed');
        assert.ok(bounds.outer.right <= bounds.viewport + 1, 'Prompter canvas extends beyond viewport width');
        assert.ok(bounds.scrollWidth <= bounds.clientWidth + 1, 'Prompter has horizontal overflow');
        assert.ok(bounds.scrollHeight <= bounds.clientHeight + 1, `Content bleeds outside canvas: ${bounds.scrollHeight}px content in ${bounds.clientHeight}px box`);
        assert.equal(bounds.itemsOutsideCard, 0, 'Incentive items extend beyond donation card');
        assert.ok(bounds.actions.bottom <= bounds.outer.bottom + 1 && bounds.reload.bottom <= bounds.outer.bottom + 1, 'Controls extend beyond canvas');
        assert.ok(bounds.main.bottom <= Math.min(bounds.actions.top, bounds.reload.top) + 1, 'Controls overlap the scrollable content');
        const items = page!.locator('.donation .flex-fill');
        for (let i = 0; i < await items.count(); i++) {
          await items.nth(i).scrollIntoViewIfNeeded();
          const r = await items.nth(i).boundingBox(); assert.ok(r);
          assert.ok(r.y >= bounds.main.top - 1 && r.y + r.height <= bounds.main.bottom + 1, 'Cannot scroll a complete incentive item into view');
        }
        await page!.screenshot({ path: `/results/screenshots/prompter-layout-${width}.png` });
      });
      await page.setViewportSize({ width: 1500, height: 1000 });
    }
  }
  if (prompterOnly) return;

  await page.goto(`${web}/rewards`, { waitUntil: 'networkidle', timeout: 60000 });
  for (const reward of report.fixtures.rewards) await check(`Kollekt ${reward.type} fulfillment cards`, async () => {
    const cards = page!.locator('.reward').filter({ has: page!.locator('.reward-title').filter({ hasText: reward.title }) });
    await cards.first().waitFor({ state: 'visible', timeout: 20000 });
    assert.ok(await cards.count() >= reward.checkoutQuantity, 'Purchased reward units missing from fulfillment cards');
    const card = cards.first(); assert.ok((await card.locator('.reward-donor').innerText()).includes(report.prefix));
    if (reward.type === 'SHOUTOUT' || reward.type === 'CUSTOM') assert.ok((await card.locator('.reward-custom').innerText()).includes(report.prefix), 'Custom/shoutout answer missing');
  });
  await page.screenshot({ path: '/results/screenshots/kollekt-rewards.png', fullPage: true });

  await page.goto(`${web}/polls`, { waitUntil: 'networkidle', timeout: 60000 });
  const overlayPolls: { title: string; options: { label: string; cents: number }[] }[] = [];
  for (const fixture of report.fixtures.polls) {
    const expected = await kget<{ options: { identifier: string; name: string; value: number }[] }>(`Poll/${fixture.id}`);
    const options = fixture.expectedOptions.map(option => {
      const found = expected.options.find(o => o.identifier === option.id); assert.ok(found);
      assert.equal(Math.round(found.value * 100), option.cents); return { label: found.name, cents: option.cents };
    });
    overlayPolls.push({ title: fixture.title, options });
    await check(`Kollekt poll progress: ${fixture.title}`, async () => {
      const panel = page!.locator('.poll').filter({ has: page!.locator('.poll-title').filter({ hasText: fixture.title }) });
      await panel.waitFor({ state: 'visible', timeout: 20000 });
      for (const option of options) {
        if (expected.options.length <= 2) {
          const bar = panel.getByRole('progressbar').filter({ hasText: option.label });
          assert.equal(Number(await bar.getAttribute('aria-valuenow')), option.cents / 100);
          assert.ok((await bar.innerText()).includes(`$${(option.cents / 100).toFixed(2)}`));
        } else {
          const label = panel.locator('.option-name').filter({ hasText: option.label });
          const bar = label.locator('xpath=following-sibling::*[1]').getByRole('progressbar');
          assert.equal(Number(await bar.getAttribute('aria-valuenow')), option.cents / 100);
          assert.ok((await label.locator('xpath=following-sibling::*[2]').innerText()).includes(`$${(option.cents / 100).toFixed(2)}`));
        }
      }
    });
  }
  await page.screenshot({ path: '/results/screenshots/kollekt-polls.png', fullPage: true });

  await page.goto(`${web}/targets`, { waitUntil: 'networkidle', timeout: 60000 });
  for (const target of report.fixtures.targets) await check(`Kollekt target progress: ${target.title}`, async () => {
    const panel = page!.locator('.target').filter({ has: page!.locator('.target-title').filter({ hasText: target.title }) });
    await panel.waitFor({ state: 'visible', timeout: 20000 });
    const amount = panel.locator('.target-amount');
    assert.equal(Number(await amount.getAttribute('aria-valuenow')), target.expectedCents / 100);
    assert.equal(Number(await amount.getAttribute('aria-valuemax')), target.targetCents / 100);
  });
  await page.screenshot({ path: '/results/screenshots/kollekt-targets.png', fullPage: true });

  const graphic = await context.newPage();
  await graphic.setViewportSize({ width: 3840, height: 172 });
  graphic.on('pageerror', e => errors.push(e.message));
  await graphic.goto(`${overlay}/bundles/esa-layouts-v2/graphics/omnibar/main.html`, { waitUntil: 'networkidle', timeout: 60000 });
  // PollBar snapshots values on entry and rotates one poll every ticker cycle.
  // Observe a complete carousel rather than injecting artificial Replicant data.
  const seen = new Set<string>();
  const targetsSeen = new Set<string>();
  const overlayTargets = report.fixtures.targets.map(g => ({ title: g.title, remaining: Math.max(0, Math.ceil((g.targetCents - g.expectedCents) / 100)) }));
  const counts = await graphic.evaluate(async () => {
    const cg = (globalThis as typeof globalThis & { nodecg: { readReplicant(name: string, cb: (data: { polls?: unknown[]; targets?: unknown[] }) => void): void } }).nodecg;
    return await new Promise<{ polls: number; targets: number }>(resolve => cg.readReplicant('fundraisingData', data => resolve({ polls: data.polls?.length ?? 0, targets: data.targets?.length ?? 0 })));
  });
  // Existing datasets can contain many prior fixtures. Allow a full carousel,
  // including animation transitions, instead of silently sampling its tail.
  const timeoutMs = Number(process.env.E2E_BROWSER_TIMEOUT_MS ?? String(Math.max(600000, Math.max(counts.polls, counts.targets) * 100000 + 60000)));
  assert.ok(Number.isFinite(timeoutMs) && timeoutMs > 0, 'Invalid browser carousel timeout');
  console.log(`Observing ${counts.polls} polls/${counts.targets} targets; carousel timeout ${timeoutMs / 1000}s`);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && (seen.size < overlayPolls.length || targetsSeen.size < overlayTargets.length)) {
    const visible = await graphic.evaluate(expectedPolls => {
      const displayed = (element: Element) => {
        for (let p: Element | null = element; p; p = p.parentElement) {
          const s = getComputedStyle(p); if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
        }
        const r = element.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight;
      };
      return expectedPolls.filter(poll => {
        const heading = [...document.querySelectorAll('#Omnibar [class*="PollName"]')].find(e => e.textContent?.trim() === poll.title && displayed(e));
        if (!heading) return false;
        return poll.options.every(option => [...document.querySelectorAll('#Omnibar [class*="Option_"]')].some(row => {
          const label = row.querySelector('[class*="OptionName"]'); const amount = row.querySelector('[class*="OptionAmount"]');
          return !!label && !!amount && label.textContent?.trim() === option.label && amount.textContent?.includes(`$${(option.cents / 100).toFixed(2)}`) && displayed(label) && displayed(amount);
        }));
      }).map(poll => poll.title);
    }, overlayPolls);
    for (const title of visible) if (!seen.has(title)) {
      seen.add(title); result(`Overlay rendered poll: ${title}`, 'PASS', 'Title, option labels and amounts visible in viewport');
      await graphic.screenshot({ path: `/results/screenshots/overlay-poll-${seen.size}.png` });
    }
    const visibleTargets = await graphic.evaluate(targets => {
      const visible = (element: Element) => {
        for (let p: Element | null = element; p; p = p.parentElement) { const s = getComputedStyle(p); if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false; }
        const r = element.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.left < innerWidth && r.right > 0 && r.top < innerHeight && r.bottom > 0;
      };
      return targets.filter(target => {
        const title = [...document.querySelectorAll('#Omnibar [class*="BarTextMiddle"]')].find(e => e.textContent?.trim() === target.title && visible(e));
        const remaining = [...document.querySelectorAll('#Omnibar [class*="BarText_"]')].find(e => e.textContent?.includes('Remaining') && visible(e));
        if (!title || !remaining) return false;
        const text = remaining.textContent ?? '';
        return target.remaining === 0 ? text.includes('MET!') : Number(text.replace(/[^0-9.]/g, '')) === target.remaining;
      }).map(t => t.title);
    }, overlayTargets);
    for (const title of visibleTargets) if (!targetsSeen.has(title)) {
      targetsSeen.add(title); result(`Overlay rendered target: ${title}`, 'PASS', 'Target name and target-specific remaining amount visible');
      await graphic.screenshot({ path: `/results/screenshots/overlay-target-${targetsSeen.size}.png` });
    }
    await graphic.waitForTimeout(1000);
  }
  for (const poll of overlayPolls) if (!seen.has(poll.title)) result(`Overlay rendered poll: ${poll.title}`, 'FAIL', `Not visibly rendered within ${timeoutMs / 1000}s`);
  for (const target of overlayTargets) if (!targetsSeen.has(target.title)) result(`Overlay rendered target: ${target.title}`, 'FAIL', `Not visibly rendered within ${timeoutMs / 1000}s`);
  await graphic.screenshot({ path: '/results/screenshots/overlay-final.png' });
}
try { await main(); }
catch (e) { result('Browser infrastructure', 'FAIL', e instanceof Error ? e.message : String(e)); }
finally {
  if (token) await fetch(new URL('Authentication/logout', api), { method: 'POST', headers: { Authorization: token }, signal: AbortSignal.timeout(10000) }).catch(() => undefined);
  await browser?.close();
  const output = { runId: report.runId, generatedAt: new Date().toISOString(), results, pageErrors: errors };
  writeFileSync('/results/browser-results.json', JSON.stringify(output, null, 2));
  const shots = ['prompter-navigation.png', 'prompter-last-donation.png', 'kollekt-donations.png', 'kollekt-reader.png', 'kollekt-prompter.png', 'kollekt-rewards.png', 'kollekt-polls.png', 'kollekt-targets.png', ...[1024, 1500].map(w => `prompter-layout-${w}.png`), ...results.filter(r => r.case.startsWith('Overlay rendered poll:') && r.status === 'PASS').map((_, i) => `overlay-poll-${i + 1}.png`), ...results.filter(r => r.case.startsWith('Overlay rendered target:') && r.status === 'PASS').map((_, i) => `overlay-target-${i + 1}.png`), 'overlay-final.png'].filter(s => existsSync(`/results/screenshots/${s}`));
  writeFileSync('/results/index.html', `<!doctype html><html><head><meta charset="utf-8"><title>Incentive browser evidence</title><style>body{font:16px system-ui;margin:2rem}img{max-width:100%}.FAIL{color:#a00}.PASS{color:#080}.BLOCKED{color:#a60}</style></head><body><h1>Browser evidence: ${escape(report.prefix)}</h1><p>Read-only views. No Replicant injection or fulfillment status changes.</p>${results.map(r => `<p class="${r.status}"><b>${r.status}</b> ${escape(r.case)}: ${escape(r.detail)}</p>`).join('')}${shots.map(s => `<h2>${s}</h2><a href="screenshots/${s}"><img src="screenshots/${s}" loading="lazy"></a>`).join('')}</body></html>`);
  process.exitCode = results.some(r => r.status === 'FAIL') ? 1 : 0;
}
