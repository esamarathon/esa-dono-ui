#!/usr/bin/env python3
"""Verify list ingestion and target progress without creating Stripe checkout."""
import argparse
import json
import re
import subprocess

parser = argparse.ArgumentParser(description='Sandbox-only simulated settled intake; no Stripe Checkout/session binding.')
parser.add_argument('--engine', choices=['podman', 'docker'], required=True)
parser.add_argument('--sandbox-project', required=True)
parser.add_argument('--backend', required=True)
parser.add_argument('--overlay', required=True)
parser.add_argument('--channel-slug', required=True)
args = parser.parse_args()
if not re.fullmatch(r'esa-e2e-[a-z0-9_-]+', args.sandbox_project):
    parser.error('Use a dedicated esa-e2e-* sandbox project, never staging/live defaults')
for container in [args.backend, args.overlay]:
    info = json.loads(subprocess.check_output([args.engine, 'inspect', container]))[0]
    if info['Config']['Labels'].get('com.docker.compose.project') != args.sandbox_project:
        parser.error('Container does not belong to the explicit sandbox project')
backend = json.loads(subprocess.check_output([args.engine, 'inspect', args.backend]))[0]
env = dict(entry.split('=', 1) for entry in backend['Config']['Env'] if '=' in entry)
if any(env.get(k) for k in ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'SMTP_HOST', 'GOOGLE_CLIENT_ID', 'DISCORD_CLIENT_ID', 'TWITCH_CLIENT_ID']):
    parser.error('Stripe/SMTP/OAuth must be disabled')
if env.get('DATABASE_URL') != 'file:/data/dono.db':
    parser.error('Expected the sandbox volume database')

fixture = r'''
Promise.all([import('./services/pledge.ts'), import('./lib/prisma.ts'), import('@dono/shared')]).then(async ([service, database, shared]) => {
 const prisma = database.default;
 try {
  const channel = await prisma.channel.findFirstOrThrow({ where: { slug: process.env.INCENTIVE_CHANNEL_SLUG, is_active: true } });
  const polls = (await prisma.poll.findMany({ where: { is_active: true }, include: { options: true } }))
   .filter(p => (!p.channel_id || p.channel_id === channel.id) && (!p.ends_at || p.ends_at > new Date()) && p.options.some(o => o.status === 'ACTIVE')).slice(0,2);
  const targets = (await prisma.fundTarget.findMany({ where: { is_active: true, is_complete: false } }))
   .filter(g => (!g.channel_id || g.channel_id === channel.id) && g.target_cents - g.current_cents > 400).slice(0,2);
  if (polls.length !== 2 || targets.length !== 2) throw Error('Two usable polls and targets are required.');
  const email = 'staging-incentives-' + crypto.randomUUID() + '@example.test';
  const name = 'Staging incentive list demo';
  const items = polls.map(p => ({ kind: 'POLL_VOTE', poll_id: p.id, target_id: p.options.find(o => o.status === 'ACTIVE').id, amount_cents: 100 }))
   .concat(targets.map((g,i) => ({ kind: 'TARGET', target_id: g.id, amount_cents: i === 0 ? 300 : 400 })));
  // createPledge only validates/persists; createCheckoutForPledge is deliberately not called.
  const selections = items.map((item, insertion_order) => ({ ...item, insertion_order }));
  const plan = shared.planPledge({ pledge_amount_cents: 1000, selections, available_wallet_cents: null });
  // Independent literal oracle: polls 500/500, targets 429/571; new money is 1000, NOT 900 or 3000.
  if (plan.new_money_cents !== 1000 || JSON.stringify(plan.top_up_rows.map(r => r.amount_cents)) !== '[400,400,129,171]') throw Error('Unexpected pooled plan');
  const pledge = await service.createPledge({ channel_id: channel.id, email, display_name: name,
   pledge_amount_cents: 1000, draft_id: 'sandbox-' + crypto.randomUUID(), plan,
   comment: 'One donation with two independent Pools.', items: selections });
  process.stdout.write(JSON.stringify({ pledge, email, name, channelId: channel.id,
   pollIds: polls.map(p => p.id), targets: targets.map((g,i) => ({ id: g.id, expectedRaised: (g.current_cents + (i === 0 ? 429 : 571))/100 })) }));
 } finally { await prisma.$disconnect(); }
}).catch(error => { console.error(error.message); process.exitCode = 1; });
'''
r = subprocess.run([args.engine, 'exec', '-e', 'INCENTIVE_CHANNEL_SLUG=' + args.channel_slug, '-w', '/app/server', args.backend,
                    '/app/node_modules/.bin/tsx', '--eval', fixture], capture_output=True, text=True, check=True, timeout=60)
data = json.loads(r.stdout)
data['adminKey'] = env['ADMIN_API_KEY']
probe = r'''
const fs=require('fs'), assert=require('assert/strict'), {randomUUID}=require('crypto');
const input=JSON.parse(fs.readFileSync(0,'utf8'));
const socket=require('socket.io-client').io('http://127.0.0.1:9090',{transports:['websocket'],reconnection:false});
const read=name=>new Promise((resolve,reject)=>socket.emit('replicant:read',{namespace:'esa-layouts-v2',name},(error,value)=>error?reject(error):resolve(value)));
async function wait(check,label) { const end=Date.now()+60000; while(Date.now()<end) { if(await check()){console.log('PASS:',label); return;} await new Promise(r=>setTimeout(r,500)); } throw Error('Timeout: '+label); }
async function ensureTag(key,tag) {
 // Read the tag before creating it (#533): an unconditional create makes Kollekt's
 // database layer log a duplicate-key error (PK_Tags) on every run after the first.
 const existing=await fetch('http://kollekt-api:8080/Tag/'+tag,{headers:{Authorization:key}});
 if(existing.status===404) {
  // Accept 409 too: two overlapping runs can both miss the tag.
  const created=await fetch('http://kollekt-api:8080/Tag',{method:'POST',headers:{Authorization:key,'Content-Type':'application/json'},body:JSON.stringify({slug:tag,name:'Staging incentive list demo'})});
  assert.ok(created.status===201 || created.status===409,'Tag create HTTP '+created.status);
 } else {
  assert.equal(existing.status,200,'Tag read HTTP '+existing.status);
 }
}
(async()=>{
 let key;
 try {
  await new Promise((resolve,reject)=>{socket.once('connect',resolve);socket.once('connect_error',reject);});
  // The overlay warning "Could not find alert and/or asset for amount of …" is
  // expected on staging: no alert sounds are set up there.
  const result=await fetch('http://dono-backend:3001/api/admin/simulate-donation',{
   method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer key_admin_'+input.adminKey},
   body:JSON.stringify({email:input.email,donor_name:input.name,amount_cents:input.pledge.new_money_cents,
    pledge_token:input.pledge.pledge_token,channel_id:input.channelId,external_id:'staging-incentive-lists-'+randomUUID()})
  });
  assert.equal(result.status,200);
  const donation=await result.json();
  assert.equal(donation.pledge.skipped,0);
  const login=await fetch('http://kollekt-api:8080/Authentication/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'admin'})});
  key=(await login.json()).apiKey;
  const expected=input.pollIds.concat(input.targets.map(g=>g.id)).sort();
  await wait(async()=>{
   const response=await fetch('http://kollekt-api:8080/Donation/'+donation.donation.id,{headers:{Authorization:key}});
   if(response.status===404)return false;
   assert.equal(response.status,200);
   const row=await response.json();
   return JSON.stringify(row.redeems.map(r=>r.incentiveId).sort())===JSON.stringify(expected);
  },'Kollekt stores all two poll and two target selections');
  await wait(async()=>{
   const data=await read('fundraisingData');
   return input.targets.every(target=>data.targets.some(t=>t.id===target.id && Math.abs(t.raised-target.expectedRaised)<0.001));
  },'overlay displays each target contribution, not the full donation total');
  const tag='staging-incentive-list-demo';
  await ensureTag(key,tag);
  const tagged=await fetch('http://kollekt-api:8080/Donation/'+donation.donation.id+'/_addTags',{method:'PATCH',headers:{Authorization:key,'Content-Type':'application/json'},body:JSON.stringify([tag])});
  assert.equal(tagged.status,200);
  console.log('Synthetic incentive donation ID:',donation.donation.id,'(no checkout or charge)');
 } finally {
  socket.disconnect();
  if(key)await fetch('http://kollekt-api:8080/Authentication/logout',{method:'POST',headers:{Authorization:key}});
 }
})().catch(error=>{console.error(error.message);process.exitCode=1;});
'''
raise SystemExit(subprocess.run([args.engine, 'exec', '-i', args.overlay, 'node', '-e', probe],
                               input=json.dumps(data), text=True, timeout=160).returncode)
