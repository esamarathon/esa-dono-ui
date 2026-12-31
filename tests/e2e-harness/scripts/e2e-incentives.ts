// Tests only: public HTTP APIs + Kollekt reads + NodeCG Replicants.
// Admin simulated settled intake exercises pooled fulfillment, not Stripe
// Checkout/session binding, signatures, shipping-address capture or OAuth login.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';

type Status = 'PASS' | 'FAIL' | 'BLOCKED' | 'N/A';
interface Check { case: string; boundary: string; status: Status; detail: string }
interface State { channelId: string; eventId: string; scheduleCount: number; project: string }
interface Reward { id: string; title: string; type: string; cost_cents: number; quantity_claimed: number }
interface Option { id: string; label: string; votes_cents: number; status: string }
interface Poll { id: string; title: string; total_votes_cents: number; options: Option[] }
interface Target { id: string; title: string; current_cents: number; target_cents: number }
interface Claim { id: string; reward_id: string; donor_id: string; donation_id: string | null; claim_data: Record<string, unknown> | null }
interface Donation { id: string; external_id: string; amount_cents: number; donor_name: string }
interface Funding { token: string; donor: { id: string; balance_remaining: number }; donation: { id: string } }
interface KClaim { id: string; name: string; donor: string; custom: string | null; reward: { id: string } }
interface Redeem { type: string; name: string; value: string | null; incentiveId: string }
interface KDonation { id: string; amount: number; redeems: Redeem[] }
interface KPoll { id: string; options: { identifier: string; name: string; value: number }[] }
interface KTarget { id: string; amount: number; targetAmount: number }
interface Progress {
  polls: { id: string; name: string; raised: number; options: { id: string; name: string; raised: number }[] }[];
  targets: { id: string; raised?: number; amount?: number }[];
  milestones: { id: string; amount: number; name: string }[];
  auctions?: { id: string; currentBid?: number }[];
}
interface Socket {
  once(event: string, cb: (...args: unknown[]) => void): void;
  emit(event: string, data: unknown, cb: (error: unknown, value: unknown) => void): void;
  disconnect(): void;
}

const root = '/opt/nodecg';
const project = process.env.E2E_PROJECT ?? 'esa-e2e';
assert.match(project, /^[a-z0-9][a-z0-9_-]*$/);
const state: State = JSON.parse(readFileSync(`${root}/db/${project}-overlay-test.json`, 'utf8'));
assert.equal(state.project, project);
const runId = randomUUID().slice(0, 8);
const prefix = `IT-${runId}`;
const admin = `key_admin_${process.env.E2E_ADMIN_KEY ?? 'e2e-local-admin-key'}`;
const backend = 'http://dono-backend:3001/api';
const kollekt = 'http://kollekt-api:8080';
const checks: Check[] = [];
const rewardFixtures: { reward: Reward; data: Record<string, string>; quantity: number }[] = [];
const walletCases: string[] = [];
const pollsExpected: { label: string; poll: Poll; amounts: Map<string, number> }[] = [];
const targetsExpected: { label: string; target: Target; cents: number }[] = [];
const receipts: { label: string; donation: Donation }[] = [];
let socket: Socket | undefined;
let key: string | undefined;
let mixedFixture: { donationId: string; donor: string; tagSlug: string; tagName: string; rewards: number; pollNames: string[]; targetNames: string[] } | undefined;

async function request<T>(url: string, auth?: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`${method} ${new URL(url).pathname}: HTTP ${r.status} ${await r.text()}`);
  return await r.json() as T;
}
const api = <T>(path: string, body?: unknown, method?: string, auth: string | undefined = admin) => request<T>(backend + path, auth, body, method);
async function kget<T>(path: string): Promise<T | null> {
  const r = await fetch(kollekt + path, { headers: { Authorization: key! }, signal: AbortSignal.timeout(15000) });
  if (r.status === 404) return null;
  assert.equal(r.status, 200, `Kollekt ${path}: HTTP ${r.status}`);
  return await r.json() as T;
}
async function rep<T>(name: string, namespace = 'esa-layouts-v2'): Promise<T> {
  return await new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Replicant ${name} timed out`)), 10000);
    socket!.emit('replicant:read', { namespace, name }, (error, value) => { clearTimeout(timer); if (error) reject(error); else resolve(value as T); });
  });
}
async function until(predicate: () => Promise<boolean>, message: string, ms = 75000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await predicate()) return; await delay(500); }
  throw new Error(message);
}
function note(name: string, boundary: string, status: Status, detail: string) {
  checks.push({ case: name, boundary, status, detail });
  console.log(`${status}: ${name} / ${boundary}: ${detail}`);
}
async function check(name: string, boundary: string, fn: () => Promise<void>, detail = 'Expected state verified') {
  try { await fn(); note(name, boundary, 'PASS', detail); }
  catch (error) { note(name, boundary, 'FAIL', error instanceof Error ? error.message : String(error)); }
}
async function allClaims(): Promise<Claim[]> { return api<Claim[]>('/admin/claims'); }
async function publicPoll(id: string) { const p = (await api<Poll[]>('/polls')).find(p => p.id === id); assert.ok(p); return p; }
async function publicTarget(id: string) { const g = (await api<Target[]>('/targets')).find(g => g.id === id); assert.ok(g); return g; }
async function total() { const c = await api<{ total_amount_raised: { value: string } }>(`/tiltify/campaigns/${state.eventId}`); return Math.round(Number(c.total_amount_raised.value) * 100); }

async function purchase(label: string, items: unknown[], expectedCents: number): Promise<Donation> {
  const email = `${prefix}-${randomUUID().slice(0, 6)}@example.test`;
  const review = { email, display_name: `${prefix} ${label}`.slice(0, 60), channel_id: state.channelId,
    pledge_amount_cents: expectedCents, draft_id: `${prefix}-${randomUUID()}`, items, plan: {} };
  // Exercise the real corrected-review boundary; confirm its canonical plan, not duplicate planner math.
  const corrected = await fetch(backend + '/pledge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(review), signal: AbortSignal.timeout(15000) });
  assert.equal(corrected.status, 409);
  const confirmation = await corrected.json() as { plan: unknown; items: unknown[] };
  const pledge = await api<{ pledge_token: string; pledge_amount_cents: number; new_money_cents: number; wallet_applied_cents: number }>('/pledge', { ...review, ...confirmation });
  assert.equal(pledge.pledge_amount_cents, expectedCents);
  assert.equal(pledge.wallet_applied_cents, 0);
  assert.equal(pledge.new_money_cents, expectedCents);
  const sessionId = `${prefix}-settled-${randomUUID()}`;
  await api('/admin/simulate-donation', { email, donor_name: review.display_name, amount_cents: pledge.new_money_cents,
    pledge_token: pledge.pledge_token, channel_id: state.channelId, external_id: sessionId });
  const after = await api<{ status: string }>(`/pledge/${pledge.pledge_token}`);
  assert.equal(after.status, 'FULFILLED');
  const donation = (await api<Donation[]>('/admin/donations')).find(d => d.external_id === sessionId);
  assert.ok(donation, 'Simulated payment did not create a donation');
  assert.equal(donation.amount_cents, expectedCents);
  receipts.push({ label, donation });
  return donation;
}
async function fund(label: string) {
  return api<Funding>('/admin/simulate-donation', { email: `${prefix}-${randomUUID().slice(0, 6)}@example.test`, donor_name: `${prefix} ${label}`.slice(0, 60), amount_cents: 2000, channel_id: state.channelId, external_id: `${prefix}-${randomUUID()}` });
}
async function makePoll(label: string, auto = true) {
  return api<Poll>('/admin/polls', { title: `${prefix} ${label}`, channel_id: state.channelId, is_active: true, allow_custom_entries: true, auto_approve: auto, options: [{ label: 'Alpha' }, { label: 'Bravo' }] });
}
async function makeTarget(label: string) {
  return api<Target>('/admin/targets', { title: `${prefix} ${label}`, channel_id: state.channelId, is_active: true, target_cents: 10000 });
}
function voteItem(poll: Poll, cents: number) { return { kind: 'POLL_VOTE', target_id: poll.options[0]!.id, poll_id: poll.id, amount_cents: cents }; }
function targetItem(target: Target, cents: number) { return { kind: 'TARGET', target_id: target.id, amount_cents: cents }; }

async function rewardCases() {
  const kinds = ['DIGITAL', 'PHYSICAL', 'SHOUTOUT', 'CUSTOM'] as const;
  for (const kind of kinds) {
    const data: Record<string, string> = kind === 'SHOUTOUT' ? { message: `${prefix} shoutout message` } : kind === 'CUSTOM' ? { data: `${prefix} custom answer` } : {};
    const reward = await api<Reward>('/admin/rewards', { title: `${prefix} ${kind}`, type: kind, custom_type_label: kind === 'CUSTOM' ? 'Test answer' : undefined, cost_cents: 500, channel_id: state.channelId, is_active: true });
    const quantity = kind === 'DIGITAL' ? 2 : 1;
    rewardFixtures.push({ reward, data, quantity });
    const donation = await purchase(`${kind} checkout`, [{ kind: 'REWARD', target_id: reward.id, quantity, data }], kind === 'DIGITAL' ? 1000 : 500);
    const claims = (await allClaims()).filter(c => c.donation_id === donation.id && c.reward_id === reward.id);
    await check(kind, 'backend checkout fulfillment', async () => { assert.equal(claims.length, quantity); for (const c of claims) assert.deepEqual(c.claim_data, data); });
    await check(kind, 'Kollekt fulfillment', async () => {
      await until(async () => (await Promise.all(claims.map(c => kget<KClaim>(`/RewardClaim/${c.id}`)))).every(Boolean), 'Purchased reward claims missing in Kollekt');
      const stored = await Promise.all(claims.map(c => kget<KClaim>(`/RewardClaim/${c.id}`)));
      assert.equal(stored.length, quantity);
      for (const c of stored) { assert.ok(c); assert.equal(c.reward.id, reward.id); assert.equal(c.name, reward.title); assert.deepEqual(c.custom == null ? {} : JSON.parse(c.custom), data); }
    });
    if (kind === 'PHYSICAL') note(kind, 'Stripe checkout and shipping address', 'N/A', 'Simulated fulfillment only; no Stripe Checkout/address capture exercised');
    note(kind, 'overlay purchase details', 'N/A', 'User scope: reward fulfillment stays in Kollekt; donation receipt checked separately');

    const funding = await fund(`${kind} wallet`);
    const raisedBefore = await total();
    if (kind === 'PHYSICAL') {
      const stockBefore = (await api<Reward[]>('/rewards')).find(r => r.id === reward.id)!.quantity_claimed;
      const response = await fetch(`${backend}/rewards/${reward.id}/claim`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${funding.token}` }, body: JSON.stringify({ quantity: 1, claim_data: data }), signal: AbortSignal.timeout(15000) });
      await check(`${kind} direct wallet`, 'backend fulfillment', async () => {
        assert.equal(response.status, 400);
        assert.deepEqual(await response.json(), { error: 'Physical rewards require a cash-funded pledge through Stripe checkout' });
        assert.equal((await allClaims()).filter(c => c.donor_id === funding.donor.id).length, 0);
        assert.equal((await api<{ balance_remaining: number }>('/donor', undefined, 'GET', funding.token)).balance_remaining, 2000);
        assert.equal((await api<Reward[]>('/rewards')).find(r => r.id === reward.id)!.quantity_claimed, stockBefore);
        assert.equal(await total(), raisedBefore);
      });
    } else {
      await api(`/rewards/${reward.id}/claim`, { quantity: 1, claim_data: data }, 'POST', funding.token);
      const wallet = (await allClaims()).filter(c => c.donor_id === funding.donor.id && c.reward_id === reward.id);
      await check(`${kind} direct wallet`, 'backend fulfillment', async () => { assert.equal(wallet.length, 1); assert.deepEqual(wallet[0]!.claim_data, data); assert.equal(await total(), raisedBefore, 'Wallet claim counted as new money'); });
    }
    walletCases.push(`${kind} direct wallet`);
  }
}
async function pollCases() {
  const poll = await makePoll('Poll');
  const ordinary = await purchase('Poll vote', [voteItem(poll, 100)], 100);
  await check('Poll vote', 'backend results', async () => { assert.equal((await publicPoll(poll.id)).total_votes_cents, 100); });
  await check('Poll vote', 'Kollekt donation selection', async () => { await until(async () => { const d = await kget<KDonation>(`/Donation/${ordinary.id}`); return !!d?.redeems.some(r => r.type === 'Poll Response' && r.value === 'Alpha'); }, 'Kollekt poll selection missing'); });

  const label = `${prefix} approved write-in`;
  const custom = await purchase('Custom poll vote', [{ kind: 'POLL_CUSTOM', target_id: poll.id, poll_id: poll.id, amount_cents: 200, data: { label } }], 200);
  const customOption = (await publicPoll(poll.id)).options.find(o => o.label === label); assert.ok(customOption);
  await check('Auto-approved write-in', 'backend results', async () => { assert.equal(customOption.votes_cents, 200); });
  await check('Auto-approved write-in', 'Kollekt donation selection', async () => { await until(async () => { const d = await kget<KDonation>(`/Donation/${custom.id}`); return !!d?.redeems.some(r => r.type === 'Poll Response' && r.value === label); }, 'Kollekt custom poll selection missing'); });

  const funding = await fund('Wallet poll');
  await api(`/polls/${poll.id}/vote`, { poll_option_id: poll.options[0]!.id, amount_cents: 100 }, 'POST', funding.token);
  const walletLabel = `${prefix} wallet write-in`;
  await api(`/polls/${poll.id}/custom-entry`, { label: walletLabel, amount_cents: 100 }, 'POST', funding.token);
  const walletOption = (await publicPoll(poll.id)).options.find(o => o.label === walletLabel); assert.ok(walletOption);
  await check('Direct wallet poll votes/write-in', 'backend progress', async () => { assert.equal((await publicPoll(poll.id)).total_votes_cents, 500); });
  pollsExpected.push({ label: 'Poll + approved/write-in + wallet votes', poll, amounts: new Map([[poll.options[0]!.id, 200], [customOption.id, 200], [walletOption.id, 100]]) });

  const pending = await makePoll('Moderated poll', false);
  const pendingLabel = `${prefix} pending write-in`;
  await purchase('Pending write-in', [{ kind: 'POLL_CUSTOM', target_id: pending.id, poll_id: pending.id, amount_cents: 300, data: { label: pendingLabel } }], 300);
  await check('Moderated write-in before approval', 'backend privacy/progress gate', async () => { const p = await publicPoll(pending.id); assert.equal(p.total_votes_cents, 0); assert.ok(!p.options.some(o => o.label === pendingLabel)); });
  const entries = await api<{ id: string; label: string }[]>(`/moderator/polls/${pending.id}/custom-entries`);
  const entry = entries.find(e => e.label === pendingLabel); assert.ok(entry);
  await api(`/moderator/polls/custom-entries/${entry.id}`, { status: 'APPROVED' }, 'PATCH');
  const approved = (await publicPoll(pending.id)).options.find(o => o.label === pendingLabel); assert.ok(approved);
  await check('Moderated write-in after approval', 'backend progress', async () => { assert.equal(approved.votes_cents, 300); });
  pollsExpected.push({ label: 'Moderated write-in after approval', poll: pending, amounts: new Map([[approved.id, 300]]) });
}
async function targetAndMixedCases() {
  const target = await makeTarget('Target');
  const donation = await purchase('Target contribution', [targetItem(target, 500)], 500);
  await check('Target contribution', 'backend progress', async () => { assert.equal((await publicTarget(target.id)).current_cents, 500); });
  await check('Target contribution', 'Kollekt donation selection', async () => { await until(async () => { const d = await kget<KDonation>(`/Donation/${donation.id}`); return !!d?.redeems.some(r => r.incentiveId === target.id); }, 'Kollekt target selection missing'); });
  const wallet = await fund('Wallet target');
  await api(`/targets/${target.id}/contribute`, { amount_cents: 300 }, 'POST', wallet.token);
  await check('Direct wallet target', 'backend progress', async () => { assert.equal((await publicTarget(target.id)).current_cents, 800); });
  targetsExpected.push({ label: 'Target checkout + wallet contribution', target, cents: 800 });

  const p1 = await makePoll('Multi poll A'), p2 = await makePoll('Multi poll B');
  const g1 = await makeTarget('Multi target A'), g2 = await makeTarget('Multi target B');
  const digital = rewardFixtures.find(f => f.reward.type === 'DIGITAL')!.reward;
  const mixed = await purchase('Mixed cart', [{ kind: 'REWARD', target_id: digital.id, quantity: 3 }, voteItem(p1, 100), voteItem(p2, 200), targetItem(g1, 300), targetItem(g2, 400)], 1500);
  await check('Mixed cart', 'backend all items', async () => { assert.equal((await allClaims()).filter(c => c.donation_id === mixed.id).length, 3); assert.equal(mixed.amount_cents, 1500); assert.equal((await publicPoll(p1.id)).total_votes_cents, 500); assert.equal((await publicPoll(p2.id)).total_votes_cents, 1000); assert.equal((await publicTarget(g1.id)).current_cents, 643); assert.equal((await publicTarget(g2.id)).current_cents, 857); });
  // Syncing poll/target metadata can save a partial donation before the final
  // redeem list. Existence alone is not a completion barrier for ingestion.
  await until(async () => { const row = await kget<KDonation>(`/Donation/${mixed.id}`); return row?.redeems.filter(r => r.type === 'Reward').length === 3; }, 'Mixed reward units missing after ingestion');
  const d = (await kget<KDonation>(`/Donation/${mixed.id}`))!;
  await check('Mixed cart', 'Kollekt all reward units', async () => { assert.equal(d.redeems.filter(r => r.type === 'Reward').length, 3); });
  await check('Mixed cart', 'Kollekt all poll selections', async () => { assert.ok([p1.id, p2.id].every(id => d.redeems.some(r => r.type === 'Poll Response' && r.incentiveId === id)), 'Only the first scalar poll selection reached Kollekt'); });
  await check('Mixed cart', 'Kollekt all target selections', async () => { assert.ok([g1.id, g2.id].every(id => d.redeems.some(r => r.type === 'Contributed to target' && r.incentiveId === id)), 'Only the first scalar target selection reached Kollekt'); });
  await check('Mixed cart', 'Kollekt target allocation amounts', async () => { assert.ok(d.redeems.some(r => r.incentiveId === g1.id && r.value === '6.43 USD')); assert.ok(d.redeems.some(r => r.incentiveId === g2.id && r.value === '8.57 USD')); });
  // A unique fixture tag lets browser views select this one donation without
  // marking other donations read or relying on the live unread queue's order.
  const tagSlug = `it-${runId}`;
  const tagName = `Matrix ${runId}`;
  const headers = { Authorization: key!, 'Content-Type': 'application/json' };
  const tag = await fetch(`${kollekt}/Tag`, { method: 'POST', headers, body: JSON.stringify({ slug: tagSlug, name: tagName }), signal: AbortSignal.timeout(15000) });
  assert.equal(tag.status, 201);
  const tagged = await fetch(`${kollekt}/Donation/${mixed.id}/_addTags`, { method: 'PATCH', headers, body: JSON.stringify([tagSlug]), signal: AbortSignal.timeout(15000) });
  assert.ok(tagged.ok);
  mixedFixture = { donationId: mixed.id, donor: mixed.donor_name, tagSlug, tagName, rewards: 3, pollNames: [p1.title, p2.title], targetNames: [g1.title, g2.title] };
  pollsExpected.push({ label: 'Multi poll A', poll: p1, amounts: new Map([[p1.options[0]!.id, 500]]) }, { label: 'Multi poll B', poll: p2, amounts: new Map([[p2.options[0]!.id, 1000]]) });
  targetsExpected.push({ label: 'Multi target A', target: g1, cents: 643 }, { label: 'Multi target B', target: g2, cents: 857 });
}
async function observe() {
  // REST progress refresh is throttled and may take a full minute. Await the
  // supported poll projection once, then report missing projections explicitly.
  await check('Poll progress refresh', 'overlay', async () => { assert.ok(pollsExpected.length, 'No poll fixtures executed'); await until(async () => { const p = await rep<Progress>('fundraisingData'); return pollsExpected.every(e => { const found = p.polls.find(p => p.id === e.poll.id); return found && [...e.amounts].every(([id, cents]) => Math.round((found.options.find(o => o.id === id)?.raised ?? -1) * 100) === cents); }); }, 'Overlay poll results did not refresh within 75s'); });
  const progress = await rep<Progress>('fundraisingData');
  for (const expected of pollsExpected) {
    await check(expected.label, 'overlay poll results', async () => { const found = progress.polls.find(p => p.id === expected.poll.id); assert.ok(found, 'Poll missing in overlay'); for (const [id, cents] of expected.amounts) assert.equal(Math.round((found.options.find(o => o.id === id)?.raised ?? -1) * 100), cents); });
    await check(expected.label, 'Kollekt poll progress', async () => { await until(async () => { const p = await kget<KPoll>(`/Poll/${expected.poll.id}`); return !!p && [...expected.amounts].every(([id, cents]) => Math.round((p.options.find(o => o.identifier === id)?.value ?? -1) * 100) === cents); }, 'Kollekt poll results missing/stale', 15000); });
  }
  for (const expected of targetsExpected) {
    await check(expected.label, 'Kollekt target progress', async () => { await until(async () => { const g = await kget<KTarget>(`/Target/${expected.target.id}`); return !!g && Math.round(g.amount * 100) === expected.cents && Math.round(g.targetAmount * 100) === 10000; }, 'Kollekt target missing/stale', 15000); });
    await check(expected.label, 'overlay target progress', async () => { const found = progress.targets.find(g => g.id === expected.target.id); assert.ok(found, 'Target absent from the targets projection'); assert.equal(Math.round((found.raised ?? -1) * 100), expected.cents); assert.equal(Math.round((found.amount ?? -1) * 100), 10000); });
  }
  for (const label of walletCases) note(label, 'Kollekt fulfillment', 'N/A', 'Spends existing wallet funds, not a new donation; no new Kollekt purchase record is required');
  note('Auctions', 'scope', 'N/A', 'Excluded by user: auctions are not used');
  const bar = await rep<{ id: string; amount: number }[]>('donationBar');
  for (const receipt of receipts) await check(receipt.label, 'overlay donation receipt', async () => { assert.ok(bar.some(d => d.id === receipt.donation.id && Math.round(d.amount * 100) === receipt.donation.amount_cents), 'Checkout donation absent from latest-20 ticker'); });
  await check('Schedule preservation', 'overlay', async () => { assert.equal((await rep<unknown[]>('runDataArray', 'nodecg-speedcontrol')).length, state.scheduleCount); });
}
function htmlEscape(s: string) { return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!)); }
function saveReport() {
  const required = [
    ...['DIGITAL', 'PHYSICAL', 'SHOUTOUT', 'CUSTOM'].flatMap(kind => [
      [kind, 'backend checkout fulfillment'], [kind, 'Kollekt fulfillment'],
      [`${kind} direct wallet`, 'backend fulfillment'], [`${kind} direct wallet`, 'Kollekt fulfillment'],
    ]),
    ['Poll vote', 'backend results'], ['Auto-approved write-in', 'backend results'],
    ['Moderated write-in before approval', 'backend privacy/progress gate'],
    ['Moderated write-in after approval', 'backend progress'],
    ['Direct wallet poll votes/write-in', 'backend progress'],
    ['Target contribution', 'backend progress'], ['Direct wallet target', 'backend progress'],
    ['Mixed cart', 'backend all items'], ['Schedule preservation', 'overlay'],
  ];
  for (const [name, boundary] of required) {
    if (!checks.some(c => c.case === name && c.boundary === boundary))
      note(name!, boundary!, 'BLOCKED', 'Not executed because fixture creation or an upstream dependency failed');
  }
  const report = {
    runId, prefix, generatedAt: new Date().toISOString(), scope: 'Regression coverage; overlay targets/polls, Kollekt fulfillment for new-payment checkouts; simulated payments; auctions excluded',
    exclusions: ['Cold cross-Channel Kollekt hydration (explicit HOLD; not exercised or prewarmed)', 'Auctions (not used)', 'Real Stripe Checkout/session binding', 'Shipping-address capture', 'Stripe signature verification', 'OAuth identity verification'],
    checks, fixtures: { rewards: rewardFixtures.map(f => ({ id: f.reward.id, title: f.reward.title, type: f.reward.type, checkoutQuantity: f.quantity })), polls: pollsExpected.map(p => ({ id: p.poll.id, title: p.poll.title, expectedOptions: [...p.amounts].map(([id, cents]) => ({ id, cents })) })), targets: targetsExpected.map(g => ({ id: g.target.id, title: g.target.title, expectedCents: g.cents, targetCents: 10000 })), mixed: mixedFixture },
    summary: Object.fromEntries(['PASS', 'FAIL', 'BLOCKED', 'N/A'].map(status => [status, checks.filter(c => c.status === status).length])),
  };
  const folder = `${root}/db/incentive-test-reports`; mkdirSync(folder, { recursive: true });
  writeFileSync(`${folder}/${runId}.json`, JSON.stringify(report, null, 2));
  writeFileSync(`${folder}/latest.json`, JSON.stringify(report, null, 2));
  const shared = `${root}/bundles/esa-layouts-v2/shared/test-reports`; mkdirSync(shared, { recursive: true });
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>ESA incentive matrix ${runId}</title><style>body{font:16px system-ui;margin:2rem;background:#111;color:#eee}table{border-collapse:collapse;width:100%}td,th{padding:.6rem;border:1px solid #555;text-align:left}.PASS{color:#70e890}.FAIL{color:#ff7373}.BLOCKED{color:#ffd06a}small{color:#bbb}</style></head><body><h1>ESA incentive matrix: ${prefix}</h1><p>Integration regression tests. Synthetic payments. Auctions are excluded.</p><p>Direct-wallet purchases spend existing funds and are not new donations. Kollekt delivery is not required for those purchases.</p><p>${htmlEscape(report.generatedAt)} — ${htmlEscape(JSON.stringify(report.summary))}</p><p>Excluded: real Stripe checkout, shipping-address capture, signature verification, OAuth verification.</p><p>Optional browser evidence: <a href="browser/index.html">screenshots and browser results</a>.</p><table><tr><th>Case</th><th>Boundary</th><th>Result</th><th>Detail</th></tr>${checks.map(c => `<tr><td>${htmlEscape(c.case)}</td><td>${htmlEscape(c.boundary)}</td><td class="${c.status}">${c.status}</td><td>${htmlEscape(c.detail)}</td></tr>`).join('')}</table></body></html>`;
  writeFileSync(`${shared}/${runId}.html`, html); writeFileSync(`${shared}/latest.html`, html);
  console.log(`Report: /bundles/esa-layouts-v2/shared/test-reports/latest.html`);
  console.log(`Summary: ${JSON.stringify(report.summary)}`);
}
async function main() {
  const require = createRequire(`${root}/package.json`);
  socket = require('socket.io-client').io('http://localhost:9090', { transports: ['websocket'], reconnection: false, timeout: 10000 });
  await new Promise<void>((resolve, reject) => { socket!.once('connect', () => resolve()); socket!.once('connect_error', error => reject(error)); });
  const login = await request<{ apiKey: string }>(`${kollekt}/Authentication/login`, undefined, { username: process.env.E2E_KOLLEKT_USERNAME ?? 'admin', password: process.env.E2E_KOLLEKT_PASSWORD ?? 'admin' });
  key = login.apiKey;
  assert.ok(key);
  assert.equal((await rep<unknown[]>('runDataArray', 'nodecg-speedcontrol')).length, state.scheduleCount);
  for (const [label, run] of [['Rewards', rewardCases], ['Polls', pollCases], ['Targets/mixed cart', targetAndMixedCases]] as const) {
    try { await run(); } catch (error) { note(label, 'fixture/execution', 'FAIL', error instanceof Error ? error.message : String(error)); }
  }
  await observe();
}
try { await main(); }
catch (error) { note('Matrix', 'infrastructure', 'FAIL', error instanceof Error ? error.message : String(error)); }
finally {
  socket?.disconnect();
  if (key) await fetch(`${kollekt}/Authentication/logout`, { method: 'POST', headers: { Authorization: key }, signal: AbortSignal.timeout(10000) }).catch(() => undefined);
  saveReport();
  process.exitCode = checks.some(c => c.status === 'FAIL' || c.status === 'BLOCKED') ? 1 : 0;
}
