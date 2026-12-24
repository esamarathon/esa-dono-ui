// Runs inside the NodeCG container. Uses supported APIs, not direct SQLite writes.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';

const root = '/opt/nodecg';
const project = process.env.E2E_PROJECT ?? 'esa-e2e';
assert.match(project, /^[a-z0-9][a-z0-9_-]*$/);
const adminKey = process.env.E2E_ADMIN_KEY ?? 'e2e-local-admin-key';
const brokerUser = process.env.E2E_RABBITMQ_USER ?? 'e2e';
const brokerPassword = process.env.E2E_RABBITMQ_PASSWORD ?? 'e2e-local-password';
const apiBase = 'http://dono-backend:3001';
const withKollekt = process.env.E2E_WITH_KOLLEKT === '1';
const kollektBase = 'http://kollekt-api:8080';
const configPath = `${root}/cfg/esa-layouts-v2.json`;
const backupPath = `${root}/db/${project}-overlay-config-backup.json`;
const statePath = `${root}/db/${project}-overlay-test.json`;
const eventSlug = 'e2e-overlay-event';
const channelSlug = 'e2e-overlay-main';

interface Identity {
  id: string;
  slug: string;
  is_active: boolean;
  event_id?: string;
}
interface Destination {
  id: string;
  description: string | null;
}
interface State {
  project: string;
  eventId: string;
  channelId: string;
  destinationId: string;
  scheduleCount: number;
}
interface DonationResponse {
  success: boolean;
  donation: { id: string; channel_id: string; event_id: string };
}
interface BarEntry {
  id: string;
  name: string;
  amount: number;
}
interface Delivery {
  status: string;
  payload: string;
  routing_key: string;
  event_type: string;
}
interface Socket {
  once(event: string, callback: (...args: unknown[]) => void): void;
  emit(event: string, data: unknown, callback: (error: unknown, value: unknown) => void): void;
  disconnect(): void;
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}
function saveJson(path: string, value: unknown) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}
async function api<T>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const response = await fetch(`${apiBase}/api${path}`, {
    method,
    headers: { Authorization: `Bearer key_admin_${adminKey}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status}: ${await response.text()}`);
  return await response.json() as T;
}
async function waitFor(check: () => Promise<boolean>, description: string) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await delay(250);
  }
  throw new Error(`Timed out: ${description}`);
}
async function connect(): Promise<Socket> {
  const require = createRequire(`${root}/package.json`);
  const socket: Socket = require('socket.io-client').io('http://127.0.0.1:9090', {
    transports: ['websocket'], timeout: 10000, reconnection: false,
  });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', (error) => { socket.disconnect(); reject(error); });
  });
  return socket;
}
async function readReplicant<T>(socket: Socket, namespace: string, name: string): Promise<T> {
  return await new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Replicant read timed out: ${namespace}/${name}`)), 10000);
    socket.emit('replicant:read', { namespace, name }, (error, value) => {
      clearTimeout(timeout);
      if (error) reject(error); else resolve(value as T);
    });
  });
}
async function scheduleCount(socket: Socket) {
  return (await readReplicant<unknown[]>(socket, 'nodecg-speedcontrol', 'runDataArray')).length;
}
async function campaignTotal(id: string) {
  const data = await api<{ total_amount_raised: { value: string } }>(`/tiltify/campaigns/${id}`);
  return Math.round(Number(data.total_amount_raised.value) * 100);
}

async function configure() {
  const config = readJson<Record<string, unknown>>(configPath);
  const rabbit = config.rabbitmq as { enabled?: boolean } | undefined;
  assert.ok(!rabbit?.enabled || existsSync(statePath), 'Refusing to replace an existing RabbitMQ integration without this test project state');
  const socket = await connect();
  let count: number;
  try { count = await scheduleCount(socket); } finally { socket.disconnect(); }

  const events = await api<Identity[]>('/admin/events');
  const event = events.find(e => e.slug === eventSlug)
    ?? await api<Identity>('/admin/events', { name: 'Overlay E2E Test', slug: eventSlug });
  const channels = await api<Identity[]>('/admin/channels');
  const channel = channels.find(c => c.slug === channelSlug)
    ?? await api<Identity>('/admin/channels', { name: 'Overlay E2E Main', slug: channelSlug, event_id: event.id });
  assert.equal(channel.event_id, event.id, 'Test channel belongs to a different event');
  if (!channel.is_active) await api(`/admin/channels/${channel.id}`, { is_active: true }, 'PUT');
  await api(`/admin/events/${event.id}`, { primary_channel_id: channel.id, is_active: true }, 'PUT');

  const description = `${project}: overlay integration test`;
  const destinations = await api<Destination[]>('/admin/destinations');
  const current = destinations.find(d => d.description === description);
  const destinationData = {
    description, destination_type: 'RABBITMQ', payload_format: 'TILTIFY',
    amqp_url: `amqp://${encodeURIComponent(brokerUser)}:${encodeURIComponent(brokerPassword)}@rabbitmq:5672/`,
    amqp_exchange: 'tiltify', is_active: true,
  };
  const destination = current
    ? await api<Destination>(`/admin/destinations/${current.id}`, destinationData, 'PUT')
    : await api<Destination>('/admin/destinations', destinationData);

  if (!existsSync(backupPath)) writeFileSync(backupPath, readFileSync(configPath), { mode: 0o600 });
  const state: State = { project, eventId: event.id, channelId: channel.id, destinationId: destination.id, scheduleCount: count };
  saveJson(statePath, state);
  config.stream2 = false;
  config.rabbitmq = {
    enabled: true, url: 'amqp://rabbitmq:5672/', username: brokerUser, password: brokerPassword,
    event: project, queuePrepend: `${project}-layouts`,
  };
  // One product profile per event; drop a stale Tiltify profile from the config
  // so this test exercises the esa-dono-ui one alone.
  delete config.tiltify;
  config.dono = {
    api: { enabled: true, url: `${apiBase}/api` },
    // This harness drives the Tiltify-compatible Destination it creates above.
    format: 'tiltify',
    event: { slug: eventSlug, id: event.id },
    channels: [{ slug: channelSlug, id: channel.id, thisStream: true }],
  };
  saveJson(configPath, config);
  console.log(`Configured event ${event.id}, channel ${channel.id}, TILTIFY destination ${destination.id}`);
  console.log(`Preserved ${count} schedule entries. Restart the overlay to load its configuration.`);
}

async function test() {
  const state = readJson<State>(statePath);
  assert.equal(state.project, project);
  const socket = await connect();
  let kollektKey: string | undefined;
  try {
    if (withKollekt) {
      const login = await fetch(`${kollektBase}/Authentication/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: process.env.E2E_KOLLEKT_USERNAME ?? 'admin', password: process.env.E2E_KOLLEKT_PASSWORD ?? 'admin' }),
        signal: AbortSignal.timeout(15000),
      });
      assert.equal(login.status, 200, 'Kollekt test login failed');
      const data = await login.json() as { apiKey: string };
      assert.ok(data.apiKey, 'Kollekt login returned no API key');
      kollektKey = data.apiKey;
      console.log('PASS: Kollekt test authentication');
    }
    const eventBefore = await campaignTotal(state.eventId);
    const streamBefore = await campaignTotal(state.channelId);
    const total = async (name: string) => Math.round(await readReplicant<number>(socket, 'esa-layouts-v2', name) * 100);
    await waitFor(async () => await total('donationTotal') === eventBefore
      && await total('donationTotalStream') === streamBefore, 'initial overlay totals match backend');
    assert.equal(await scheduleCount(socket), state.scheduleCount, 'Schedule was changed during configuration');
    console.log('PASS: REST campaign data, initial totals and schedule preservation');

    const externalId = `overlay-e2e-${randomUUID()}`;
    const donorName = `Overlay Test ${externalId.slice(-8)}`;
    const amount = 2500;
    const body = {
      email: 'overlay-e2e@example.test', donor_name: donorName, amount_cents: amount,
      channel_id: state.channelId, external_id: externalId,
    };
    const donation = await api<DonationResponse>('/admin/simulate-donation', body);
    assert.equal(donation.success, true);
    assert.equal(donation.donation.channel_id, state.channelId);
    assert.equal(donation.donation.event_id, state.eventId);
    const donationId = donation.donation.id;

    await waitFor(async () => {
      const bar = await readReplicant<BarEntry[]>(socket, 'esa-layouts-v2', 'donationBar');
      const item = bar.find(d => d.id === donationId);
      return item?.name === donorName && item.amount === amount / 100;
    }, 'actual overlay received the donation');
    console.log(`PASS: RabbitMQ → overlay donationBar: ${donorName}, $25.00 (${donationId})`);
    await waitFor(async () => await total('donationTotal') === eventBefore + amount
      && await total('donationTotalStream') === streamBefore + amount, 'event and stream totals increased by $25.00');
    console.log('PASS: event and stream totals increased by exactly $25.00');

    await waitFor(async () => {
      const { deliveries } = await api<{ deliveries: Delivery[] }>(`/admin/destinations/${state.destinationId}/deliveries?limit=100`);
      return deliveries.some(d => d.routing_key === `${channelSlug}.donation`
        && d.status === 'SUCCESS' && JSON.parse(d.payload).id === donationId);
    }, 'publisher confirmed delivery of this donation');
    console.log('PASS: backend publisher confirms delivery to the channel routing key');

    if (kollektKey) {
      const key = kollektKey;
      await waitFor(async () => {
        const response = await fetch(`${kollektBase}/Donation/${donationId}`, {
          headers: { Authorization: key }, signal: AbortSignal.timeout(10000),
        });
        if (response.status === 404) return false;
        assert.equal(response.status, 200, 'Kollekt donation read failed');
        const row = await response.json() as { id: string; donor: string; amount: number; campaign: { id: string } };
        assert.equal(row.id, donationId);
        assert.equal(row.donor, donorName);
        assert.equal(row.amount, amount / 100);
        assert.equal(row.campaign.id, state.channelId);
        return true;
      }, 'Kollekt consumed and persisted the same donation');
      console.log('PASS: actual Kollekt consumer persisted the matching donation, donor name, amount and campaign');
    }

    const duplicate = await fetch(`${apiBase}/api/admin/simulate-donation`, {
      method: 'POST', headers: { Authorization: `Bearer key_admin_${adminKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
    });
    assert.equal(duplicate.status, 409, 'Duplicate external reference should be rejected');
    assert.equal(await campaignTotal(state.eventId), eventBefore + amount);
    assert.equal(await scheduleCount(socket), state.scheduleCount);
    const bar = await readReplicant<BarEntry[]>(socket, 'esa-layouts-v2', 'donationBar');
    assert.equal(bar.filter(d => d.id === donationId).length, 1);
    assert.ok(!JSON.stringify(bar).includes(body.email), 'Email leaked into public donation ticker');
    console.log('PASS: duplicate rejected, ticker has one entry, email absent, schedule unchanged');
    console.log('ALL OVERLAY DONATION TESTS PASSED (synthetic donation; no payment taken)');
  } finally {
    socket.disconnect();
    if (kollektKey) {
      const logout = await fetch(`${kollektBase}/Authentication/logout`, {
        method: 'POST', headers: { Authorization: kollektKey }, signal: AbortSignal.timeout(10000),
      });
      assert.ok(logout.ok, 'Could not revoke the temporary Kollekt test token');
    }
  }
}

try {
  switch (process.argv[2]) {
    case 'configure': await configure(); break;
    case 'test': await test(); break;
    default: throw new Error('Expected configure or test');
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
