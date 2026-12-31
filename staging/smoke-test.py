#!/usr/bin/env python3
"""Prove delivery through real consumers using one synthetic donation.

The exact-total check races the hourly demo simulator (simulator-run.timer): run
this while no `sim-` donations are landing, or stop its run first.
"""
import json
import subprocess

backend = json.loads(subprocess.check_output(['docker', 'inspect', 'esa-dono-ui-dono-backend-1']))[0]
env = dict(entry.split('=', 1) for entry in backend['Config']['Env'] if '=' in entry)
program = r'''
const fs = require('fs');
const assert = require('assert/strict');
const { randomUUID } = require('crypto');
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const base = 'http://dono-backend:3001/api';
async function api(path, body) {
  const response = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: 'Bearer key_admin_' + input.adminKey, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  assert.ok(response.ok, path + ' HTTP ' + response.status);
  return response.json();
}
async function wait(check, label) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    if (await check()) { console.log('PASS:', label); return; }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw Error('Timeout: ' + label);
}
(async () => {
 const socket = require('socket.io-client').io('http://127.0.0.1:9090', {
   transports: ['websocket'], timeout: 10000, reconnection: false,
 });
 let token;
 const kollekt = 'http://kollekt-api:8080';
 const read = name => new Promise((resolve, reject) => socket.emit('replicant:read',
   { namespace: 'esa-layouts-v2', name }, (error, value) => error ? reject(error) : resolve(value)));
 try {
  await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
  const channels = await api('/channels');
  const channel = channels.find(c => c.slug === 'main-marathon' && c.is_active);
  assert.ok(channel, 'Active staging main channel');
  const campaign = await api('/campaign?channel=' + channel.slug);
  const before = campaign.total_raised_cents / 100;
  await wait(async () => Math.abs(await read('donationTotalStream') - before) < 0.001, 'initial overlay stream total matches donation API');
  const login = await fetch(kollekt + '/Authentication/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin' }),
  });
  assert.equal(login.status, 200);
  token = (await login.json()).apiKey;
  assert.ok(token);
  const reference = 'staging-consumer-smoke-' + randomUUID();
  const name = 'Staging consumer smoke ' + reference.slice(-8);
  // The overlay warning "Could not find alert and/or asset for amount of …" is
  // expected on staging: no alert sounds are set up there.
  const result = await api('/admin/simulate-donation', {
    email: 'staging-consumer-smoke@example.test', donor_name: name,
    amount_cents: 2500, channel_id: channel.id, external_id: reference,
  });
  const id = result.donation.id;
  await wait(async () => (await read('donationBar')).some(row => row.id === id && row.name === name && row.amount === 25), 'actual RabbitMQ consumer updates overlay donation ticker');
  await wait(async () => Math.abs(await read('donationTotalStream') - before - 25) < 0.001, 'overlay stream total increases by exactly $25');
  await wait(async () => {
    const response = await fetch(kollekt + '/Donation/' + id, { headers: { Authorization: token } });
    if (response.status === 404) return false;
    assert.equal(response.status, 200);
    const row = await response.json();
    return row.id === id && row.donor === name && row.amount === 25 && row.campaign.id === channel.id;
  }, 'actual Kollekt consumer persists matching donation, name, amount and channel');
  const destinations = await api('/admin/destinations');
  const kollektDestination = destinations.find(d => d.description === 'Staging: Kollekt (dono)');
  await wait(async () => {
    const data = await api('/admin/destinations/' + kollektDestination.id + '/deliveries?limit=100');
    return data.deliveries.some(d => d.status === 'SUCCESS' && d.routing_key === 'main-marathon.donation' && JSON.parse(d.payload).id === id);
  }, 'publisher confirms dono-shape delivery for Kollekt');
  const overlayDestination = destinations.find(d => d.description === 'Staging: overlay (NATIVE)');
  // A NATIVE delivery records no routing key of its own: it is published with the
  // Destination's `amqp_routing_key` verbatim.
  assert.equal(overlayDestination.amqp_routing_key, 'esa-layouts');
  await wait(async () => {
    const data = await api('/admin/destinations/' + overlayDestination.id + '/deliveries?limit=100');
    return data.deliveries.some(d => {
      if (d.status !== 'SUCCESS') return false;
      const payload = JSON.parse(d.payload);
      return payload.type === 'donation.created' && payload.data && payload.data.donation_id === id;
    });
  }, 'publisher confirms native-envelope delivery for the overlay');
  assert.ok(!JSON.stringify(await read('donationBar')).includes('staging-consumer-smoke@example.test'));
  console.log('PASS: synthetic donor email is absent from public ticker');
  console.log('Synthetic donation ID:', id, '(no payment taken)');
 } finally {
  socket.disconnect();
  if (token) await fetch(kollekt + '/Authentication/logout', { method: 'POST', headers: { Authorization: token } });
 }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
'''
raise SystemExit(subprocess.run(
    ['docker', 'exec', '-i', 'esa-consumers-staging-overlay-1', 'node', '-e', program],
    input=json.dumps({'adminKey': env['ADMIN_API_KEY']}), text=True, timeout=180,
).returncode)
