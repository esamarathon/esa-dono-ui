import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import crypto from 'node:crypto';
import prisma from '../../lib/prisma.js';
import { planPledge } from '@dono/shared';
import pledgeRouter from '../../routes/pledge.js';
import adminRouter from '../../routes/admin.js';
import { createTestChannel } from '../helpers/fixtures.js';

vi.mock('../../services/email.js', () => ({ sendMagicLink: vi.fn().mockResolvedValue(undefined) }));
const donors: string[] = [];
const channels: string[] = [];
const drafts: string[] = [];
const legacy: string[] = [];
const events: string[] = [];
function app() {
  const app = express();
  app.use(express.json());
  app.use('/api/pledge', pledgeRouter);
  app.use('/api/admin', adminRouter);
  return app;
}
afterEach(async () => {
  await prisma.pendingPledge.deleteMany({
    where: { OR: [{ draft_id: { in: drafts } }, { id: { in: legacy } }] },
  });
  await prisma.donation.deleteMany({ where: { donor_id: { in: donors } } });
  await prisma.donor.deleteMany({ where: { id: { in: donors } } });
  await prisma.channel.deleteMany({ where: { id: { in: channels } } });
  donors.length = channels.length = drafts.length = legacy.length = 0;
});
afterAll(async () => {
  // Tracked Events outlive the per-test channel cleanup, so they drop last.
  await prisma.event.deleteMany({ where: { id: { in: events } } });
  await prisma.$disconnect();
});

describe('pledge HTTP contract on SQLite', () => {
  it('previews the same live default-target chain without reserving or changing anything', async () => {
    const event = await prisma.event.create({
      data: { name: 'Preview', slug: `preview-${crypto.randomUUID()}` },
    });
    const own = await createTestChannel(prisma, { event_id: event.id });
    const primary = await createTestChannel(prisma, { event_id: event.id });
    const targetIds: string[] = [];
    try {
      await prisma.event.update({
        where: { id: event.id },
        data: { primary_channel_id: primary.id },
      });
      const listed = await prisma.fundTarget.create({
        data: {
          event_id: own.event_id,
          title: 'Own list',
          channel_id: own.id,
          target_cents: 10000,
        },
      });
      const shared = await prisma.fundTarget.create({
        data: { event_id: event.id, title: 'Primary list', target_cents: 5000 },
      });
      const closest = await prisma.fundTarget.create({
        data: {
          event_id: own.event_id,
          title: 'Closest own',
          channel_id: own.id,
          target_cents: 200,
        },
      });
      const foreign = await prisma.fundTarget.create({
        data: {
          event_id: primary.event_id,
          title: 'Foreign',
          channel_id: primary.id,
          target_cents: 100,
        },
      });
      targetIds.push(listed.id, shared.id, closest.id, foreign.id);
      await prisma.channelDefaultTarget.createMany({
        data: [
          { channel_id: own.id, target_id: listed.id, position: 0 },
          { channel_id: primary.id, target_id: foreign.id, position: 0 },
          { channel_id: primary.id, target_id: shared.id, position: 1 },
        ],
      });
      const preview = () => request(app()).get(`/api/pledge/default-target/${own.id}`);
      const chain = async () => (await preview()).body.chain.map((row: { id: string }) => row.id);
      expect((await preview()).body.target).toEqual({ id: listed.id, title: 'Own list' });
      expect(await chain()).toEqual([listed.id, shared.id, closest.id]);
      await prisma.fundTarget.update({ where: { id: listed.id }, data: { is_complete: true } });
      expect((await preview()).body.target).toEqual({ id: shared.id, title: 'Primary list' });
      await prisma.channelDefaultTarget.deleteMany({ where: { channel_id: primary.id } });
      expect((await preview()).body.target).toEqual({ id: closest.id, title: 'Closest own' });
      expect(await chain()).toEqual([closest.id, shared.id]);
      await prisma.fundTarget.update({ where: { id: closest.id }, data: { is_active: false } });
      expect((await preview()).body.target).toEqual({ id: shared.id, title: 'Primary list' });
      await prisma.fundTarget.update({ where: { id: shared.id }, data: { is_active: false } });
      const response = await preview();
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ target: null, chain: [] });
      expect(await prisma.fundTarget.findUnique({ where: { id: closest.id } })).toMatchObject({
        current_cents: 0,
      });
      await prisma.channel.update({ where: { id: own.id }, data: { is_active: false } });
      expect((await preview()).status).toBe(404);
      expect((await request(app()).get('/api/pledge/default-target/missing')).status).toBe(404);
    } finally {
      await prisma.channelDefaultTarget.deleteMany({
        where: { channel_id: { in: [own.id, primary.id] } },
      });
      await prisma.fundTarget.deleteMany({ where: { id: { in: targetIds } } });
      await prisma.event.update({ where: { id: event.id }, data: { primary_channel_id: null } });
      await prisma.channel.deleteMany({ where: { event_id: event.id } });
      await prisma.event.delete({ where: { id: event.id } });
    }
  });
  it('exposes read-only reconciliation, authenticated cancellation and admin-only Check Stripe without PII', async () => {
    const channel = await createTestChannel(prisma);
    channels.push(channel.id);
    const donor = await prisma.donor.create({
      data: {
        email: `${crypto.randomUUID()}@example.com`,
        balance_remaining: 975,
        magic_token: crypto.randomUUID(),
        token_expires_at: new Date(Date.now() + 60000),
      },
    });
    donors.push(donor.id);
    const draft_id = crypto.randomUUID();
    drafts.push(draft_id);
    const created = await request(app())
      .post('/api/pledge')
      .set('Authorization', `Bearer ${donor.magic_token}`)
      .send({
        draft_id,
        channel_id: channel.id,
        pledge_amount_cents: 1000,
        items: [],
        plan: planPledge({
          pledge_amount_cents: 1000,
          selections: [],
          available_wallet_cents: 975,
        }),
      });
    const token = created.body.pledge_token as string;
    expect((await request(app()).post(`/api/pledge/${token}/reconcile`)).body).toMatchObject({
      read_only: true,
      can_edit: false,
    });
    expect((await request(app()).post(`/api/pledge/${token}/cancel`)).status).toBe(403);
    const cancelled = await request(app())
      .post(`/api/pledge/${token}/cancel`)
      .set('Authorization', `Bearer ${donor.magic_token}`);
    expect(cancelled.body).toMatchObject({
      payment_state: 'NON_PAYMENT',
      can_edit: true,
      can_continue: false,
    });
    const continued = await request(app())
      .post(`/api/pledge/${token}/continue`)
      .set('Authorization', `Bearer ${donor.magic_token}`);
    expect(continued.body).toMatchObject({ payment_state: 'NON_PAYMENT', donate_url: null });
    const row = await prisma.pendingPledge.findUniqueOrThrow({ where: { pledge_token: token } });
    expect((await request(app()).post(`/api/admin/pledges/${row.id}/check-stripe`)).status).toBe(
      401,
    );
    vi.stubEnv('ADMIN_API_KEY', 'checkout-test');
    try {
      const checked = await request(app())
        .post(`/api/admin/pledges/${row.id}/check-stripe`)
        .set('Authorization', 'Bearer key_admin_checkout-test');
      expect(checked.status).toBe(200);
      expect(checked.body.payment_state).toBe('NON_PAYMENT');
      expect(JSON.stringify(checked.body)).not.toContain(donor.email);
      expect(JSON.stringify(checked.body)).not.toContain(donor.magic_token!);
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it.each([{ items: [] }, { pledge_amount_cents: 1000, top_up_cents: 0, items: [] }])(
    'rejects the obsolete donate contract',
    async (body) => {
      const res = await request(app()).post('/api/pledge').send(body);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('The donate page was updated. Reload to continue.');
    },
  );

  it('resolves authentication before planning, reports corrections without hold, then returns confirmed funding on retry', async () => {
    const channel = await createTestChannel(prisma);
    channels.push(channel.id);
    const donor = await prisma.donor.create({
      data: {
        email: `${crypto.randomUUID()}@example.com`,
        balance_remaining: 975,
        magic_token: crypto.randomUUID(),
        token_expires_at: new Date(Date.now() + 60000),
      },
    });
    donors.push(donor.id);
    const draft_id = crypto.randomUUID();
    drafts.push(draft_id);
    const input = {
      draft_id,
      pledge_amount_cents: 1000,
      items: [],
      channel_id: channel.id,
      display_name: ' Reader ',
      comment: ' Hello ',
      plan: planPledge({ pledge_amount_cents: 1000, available_wallet_cents: null, selections: [] }),
    };
    const changed = await request(app())
      .post('/api/pledge')
      .set('Authorization', `Bearer ${donor.magic_token}`)
      .send(input);
    expect(changed.status).toBe(409);
    expect(changed.body.plan).toMatchObject({ wallet_applied_cents: 950, new_money_cents: 50 });
    expect(await prisma.pendingPledge.count({ where: { draft_id } })).toBe(0);
    const res = await request(app())
      .post('/api/pledge')
      .set('Authorization', `Bearer ${donor.magic_token}`)
      .send({ ...input, plan: changed.body.plan });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      format: 'POOLED',
      pledge_amount_cents: 1000,
      wallet_applied_cents: 950,
      new_money_cents: 50,
      has_checkout: false,
    });
    expect(res.body).not.toHaveProperty('total_cents');
    expect(res.body).not.toHaveProperty('top_up_cents');
    expect(res.body).not.toHaveProperty('wallet_discount_cents');
    const retry = await request(app())
      .post('/api/pledge')
      .set('Authorization', `Bearer ${donor.magic_token}`)
      .send(input);
    expect(retry.body).toEqual(res.body);
    const read = await request(app()).get(`/api/pledge/${res.body.pledge_token}`);
    expect(read.body.plan).toEqual(changed.body.plan);
    expect(read.body).toMatchObject({
      comment: 'Hello',
      display_name: 'Reader',
      channel_id: channel.id,
    });
    expect(JSON.stringify(read.body)).not.toContain(donor.magic_token!);
    expect(JSON.stringify(read.body)).not.toContain(donor.email);
  });

  it.each(['email-only', 'expired', 'frozen', 'invalid'] as const)(
    'never uses %s as authority to hold credit',
    async (auth) => {
      const channel = await createTestChannel(prisma);
      channels.push(channel.id);
      const donor = await prisma.donor.create({
        data: {
          email: `${crypto.randomUUID()}@example.com`,
          balance_remaining: 1000,
          magic_token: crypto.randomUUID(),
          token_expires_at: new Date(auth === 'expired' ? 0 : Date.now() + 60000),
          is_frozen: auth === 'frozen',
        },
      });
      donors.push(donor.id);
      const draft_id = crypto.randomUUID();
      drafts.push(draft_id);
      let req = request(app()).post('/api/pledge');
      if (auth !== 'email-only')
        req = req.set('Authorization', `Bearer ${auth === 'invalid' ? 'bad' : donor.magic_token}`);
      const res = await req.send({
        email: donor.email,
        draft_id,
        pledge_amount_cents: 1000,
        items: [],
        channel_id: channel.id,
        plan: planPledge({
          pledge_amount_cents: 1000,
          available_wallet_cents: null,
          selections: [],
        }),
      });
      expect(res.status).toBe(200);
      expect(res.body.wallet_applied_cents).toBe(0);
      expect(await prisma.donor.findUnique({ where: { id: donor.id } })).toMatchObject({
        balance_remaining: 1000,
        balance_held_cents: 0,
      });
    },
  );

  it('returns historical pledges with an explicit LEGACY discriminant, read-only and without session secrets', async () => {
    const pledge = await prisma.pendingPledge.create({
      data: {
        pledge_token: crypto.randomUUID(),
        expires_at: new Date(),
        total_cents: 1000,
        top_up_cents: 500,
        donor_email: 'private-marker@example.com',
        items: { create: [{ kind: 'REWARD', target_id: 'r1', amount_cents: 500 }] },
      },
    });
    legacy.push(pledge.id);
    const res = await request(app()).get(`/api/pledge/${pledge.pledge_token}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      format: 'LEGACY',
      total_cents: 1000,
      top_up_cents: 500,
      items: [{ kind: 'REWARD' }],
    });
    expect(res.body).not.toHaveProperty('plan');
    expect(res.body).not.toHaveProperty('pledge_amount_cents');
    expect(JSON.stringify(res.body)).not.toContain('private-marker');
  });
  it('returns 404 for an unknown token', async () => {
    expect((await request(app()).get('/api/pledge/missing')).status).toBe(404);
  });

  it('rejects more than 100 items before it opens the pledge transaction', async () => {
    const res = await request(app())
      .post('/api/pledge')
      .send({
        draft_id: crypto.randomUUID(),
        pledge_amount_cents: 1000,
        channel_id: 'any',
        items: Array.from({ length: 101 }, () => ({ kind: 'TARGET', target_id: 'x' })),
      });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Select at most 100 incentives');
  });

  it('refuses a new pledge against a non-active Event with 409 (#396)', async () => {
    const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 8);
    const event = await prisma.event.create({
      data: { name: `Pledge Guard ${suffix}`, slug: `pledge-guard-${suffix}`, is_active: false },
    });
    events.push(event.id);
    const channel = await createTestChannel(prisma, { event_id: event.id });
    channels.push(channel.id);
    const draft_id = crypto.randomUUID();
    drafts.push(draft_id);

    const res = await request(app())
      .post('/api/pledge')
      .send({
        draft_id,
        pledge_amount_cents: 1000,
        items: [],
        channel_id: channel.id,
        plan: planPledge({
          pledge_amount_cents: 1000,
          available_wallet_cents: null,
          selections: [],
        }),
      });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Event is not active/);
    expect(await prisma.pendingPledge.count({ where: { draft_id } })).toBe(0);
  });

  it('refuses a new pledge against an ended Event with 409 (#396)', async () => {
    const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 8);
    const event = await prisma.event.create({
      data: {
        name: `Pledge Ended ${suffix}`,
        slug: `pledge-ended-${suffix}`,
        is_active: false,
        ended_at: new Date(),
      },
    });
    events.push(event.id);
    const channel = await createTestChannel(prisma, { event_id: event.id });
    channels.push(channel.id);
    const draft_id = crypto.randomUUID();
    drafts.push(draft_id);

    const res = await request(app())
      .post('/api/pledge')
      .send({
        draft_id,
        pledge_amount_cents: 1000,
        items: [],
        channel_id: channel.id,
        plan: planPledge({
          pledge_amount_cents: 1000,
          available_wallet_cents: null,
          selections: [],
        }),
      });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Event is not active/);
    expect(await prisma.pendingPledge.count({ where: { draft_id } })).toBe(0);
  });
});
