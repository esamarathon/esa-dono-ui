// Exercise the real rendered counter in an isolated browser. Disconnect first:
// synthetic change events are local only, never writes to the server Replicant.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
(async () => {
 const browser = await chromium.launch();
 try {
  const page = await browser.newPage({ viewport: { width: 3840, height: 172 } });
  await page.goto(process.env.COUNTER_URL || 'https://donate.codescales.xyz/overlay/bundles/esa-layouts-v2/graphics/omnibar/main.html');
  await page.waitForFunction(() => globalThis.socket?.connected && document.querySelector('[class*="_Total_"]')?.textContent.includes('$'));
  await page.waitForTimeout(500); // Let initial Replicant listeners and Vue render settle.
  const result = await page.evaluate(async () => {
   const rep = nodecg.Replicant('donationTotal');
   const original = rep.value;
   const listeners = rep.listenerCount('change');
   const namespace = rep.namespace;
   const beforeRender = document.querySelector('[class*="_Total_"]').textContent.replace(/\s/g, '');
   if (!Number.isFinite(original)) throw Error('Counter Replicant is not initialized');
   socket.disconnect();
   if (socket.connected || socket.active) throw Error('Socket did not fully disconnect');
   for (let i = 1; i <= 20; i++) {
    rep.emit('change', original + i * 100, original + (i - 1) * 100);
    await new Promise(resolve => setTimeout(resolve, 100));
   }
   const duringBurst = Number(document.querySelector('[class*="_Total_"]').textContent.replace(/[^0-9]/g, ''));
   // Retargeting must start immediately, then settle within one 5s animation.
   await new Promise(resolve => setTimeout(resolve, 5500));
   return {
    original, listeners, namespace, beforeRender, duringBurst, expected: Math.floor(original + 2000),
    rendered: Number(document.querySelector('[class*="_Total_"]').textContent.replace(/[^0-9]/g, '')),
    underlyingReplicantUnchanged: rep.value === original,
    disconnected: !socket.connected && !socket.active,
   };
  });
  console.log(JSON.stringify(result, null, 2));
  assert.ok(result.disconnected && result.underlyingReplicantUnchanged, 'Probe must not update the server');
  assert.ok(result.duringBurst > Math.floor(result.original), 'Continuous updates must not keep postponing the animation start');
  assert.equal(result.rendered, result.expected, 'Rapid donation updates queue behind older animations instead of reaching the latest amount within one animation');
  console.log('PASS: rendered counter reaches the latest burst amount within one animation');
 } finally { await browser.close(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
