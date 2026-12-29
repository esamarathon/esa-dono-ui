import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import crypto from 'crypto';
import adminRouter from '../../routes/admin.js';
import { access, writeFile, unlink } from 'fs/promises';
import { join } from 'path';
import { UPLOADS_DIR, ensureUploadsDir } from '../../lib/uploads.js';
import {
  createLegacyPledge as createPledge,
  DEFAULT_EVENT_ID,
  ensureDefaultEvent,
} from '../helpers/fixtures.js';

beforeAll(async () => {
  await ensureDefaultEvent(prisma);
});
import { createTestChannel } from '../helpers/fixtures.js';

const prisma = createDatabaseClient();
const AUTH = { Authorization: 'Bearer key_admin_test-admin-key' };
const imagePaths: string[] = [];

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/admin', adminRouter);
  return app;
}

describe('Admin CRUD routes', () => {
  const rewardIds: string[] = [];
  const pollIds: string[] = [];
  const targetIds: string[] = [];
  const destinationIds: string[] = [];
  const blockedWordIds: string[] = [];
  const donorIds: string[] = [];

  beforeAll(() => {
    process.env.ADMIN_API_KEY = 'test-admin-key';
  });

  afterAll(async () => {
    for (const path of imagePaths) await unlink(path).catch(() => {});
    await prisma.broadcast.deleteMany();
    await prisma.webhookDelivery.deleteMany({ where: { destination_id: { in: destinationIds } } });
    await prisma.webhookDestinationSeq.deleteMany({
      where: { destination_id: { in: destinationIds } },
    });
    await prisma.webhookDestination.deleteMany({ where: { id: { in: destinationIds } } });
    await prisma.blockedWord.deleteMany({ where: { id: { in: blockedWordIds } } });
    await prisma.rewardClaim.deleteMany({ where: { donor_id: { in: donorIds } } });
    await prisma.pollVote.deleteMany({ where: { donor_id: { in: donorIds } } });
    await prisma.balanceAdjustment.deleteMany({ where: { donor_id: { in: donorIds } } });
    await prisma.donation.deleteMany({ where: { donor_id: { in: donorIds } } });
    await prisma.donor.deleteMany({ where: { id: { in: donorIds } } });
    await prisma.pollOption.deleteMany({ where: { poll_id: { in: pollIds } } });
    await prisma.poll.deleteMany({ where: { id: { in: pollIds } } });
    await prisma.reward.deleteMany({ where: { id: { in: rewardIds } } });
    await prisma.fundTarget.deleteMany({ where: { id: { in: targetIds } } });
    await prisma.$disconnect();
  });

  it('GET /stats returns aggregate counts', async () => {
    const res = await request(createApp()).get('/api/admin/stats').set(AUTH);
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('total_raised_cents');
    expect(res.body).toHaveProperty('donors');
  });

  it('GET /stats includes available Wallet credit summed across all donors', async () => {
    const a = await prisma.donor.create({
      data: { email: `stats-a-${crypto.randomUUID()}@example.com`, balance_remaining: 1500 },
    });
    const b = await prisma.donor.create({
      data: { email: `stats-b-${crypto.randomUUID()}@example.com`, balance_remaining: 2500 },
    });
    donorIds.push(a.id, b.id);

    const before = await request(createApp()).get('/api/admin/stats').set(AUTH);
    const after = await prisma.donor.aggregate({ _sum: { balance_remaining: true } });

    expect(before.body.wallet_credit_cents.available).toBe(after._sum.balance_remaining);
    expect(before.body.wallet_credit_cents.available).toBeGreaterThanOrEqual(4000);
    expect(before.body).not.toHaveProperty('unallocated_credits_cents');
  });

  it('POST /donors/sweep-credits previews without writing when confirm is omitted (#60)', async () => {
    const donor = await prisma.donor.create({
      data: { email: `sweep-preview-${crypto.randomUUID()}@example.com`, balance_remaining: 750 },
    });
    donorIds.push(donor.id);
    await prisma.donation.create({
      data: {
        external_id: `ext-${crypto.randomUUID()}`,
        donor_id: donor.id,
        amount_cents: 750,
        donor_name: 'Jane Donor',
      },
    });

    const res = await request(createApp()).post('/api/admin/donors/sweep-credits').set(AUTH);

    expect(res.status).toBe(200);
    expect(res.body.preview).toBe(true);
    expect(res.body.success).toBeUndefined();
    const sampleEntry = res.body.sample.find((s: { id: string }) => s.id === donor.id);
    expect(sampleEntry).toMatchObject({ balance_remaining: 750, donor_name: 'Jane Donor' });

    // Nothing written — balance untouched.
    const stillThere = await prisma.donor.findUnique({ where: { id: donor.id } });
    expect(stillThere!.balance_remaining).toBe(750);
  });

  it('POST /donors/sweep-credits zeros matching balances and records a labeled adjustment when confirmed (#60)', async () => {
    const donor = await prisma.donor.create({
      data: { email: `sweep-confirm-${crypto.randomUUID()}@example.com`, balance_remaining: 900 },
    });
    donorIds.push(donor.id);
    await prisma.donation.create({
      data: {
        external_id: `ext-${crypto.randomUUID()}`,
        donor_id: donor.id,
        amount_cents: 900,
        donor_name: 'Sweep Target',
      },
    });

    const res = await request(createApp())
      .post('/api/admin/donors/sweep-credits')
      .set(AUTH)
      .send({ confirm: true });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.donor_count).toBeGreaterThanOrEqual(1);

    const swept = await prisma.donor.findUnique({ where: { id: donor.id } });
    expect(swept!.balance_remaining).toBe(0);

    const adjustment = await prisma.balanceAdjustment.findFirst({
      where: { donor_id: donor.id },
      orderBy: { created_at: 'desc' },
    });
    expect(adjustment).toMatchObject({
      type: 'FREEZE_ZERO',
      amount_cents: -900,
      balance_after_cents: 0,
    });
    expect(adjustment!.reason).toContain('Sweep Target');
  });

  it('POST /donors/sweep-credits respects min/max_balance_cents filters (#60)', async () => {
    const small = await prisma.donor.create({
      data: { email: `sweep-small-${crypto.randomUUID()}@example.com`, balance_remaining: 50 },
    });
    const large = await prisma.donor.create({
      data: { email: `sweep-large-${crypto.randomUUID()}@example.com`, balance_remaining: 5000 },
    });
    donorIds.push(small.id, large.id);

    const res = await request(createApp())
      .post('/api/admin/donors/sweep-credits')
      .set(AUTH)
      .send({ max_balance_cents: 100 });

    expect(res.status).toBe(200);
    const ids = res.body.sample.map((s: { id: string }) => s.id);
    expect(ids).toContain(small.id);
    expect(ids).not.toContain(large.id);
  });

  it('POST /donors/sweep-credits rejects an invalid filter', async () => {
    const res = await request(createApp())
      .post('/api/admin/donors/sweep-credits')
      .set(AUTH)
      .send({ min_balance_cents: -1 });
    expect(res.status).toBe(400);
  });

  it('GET /pledges returns a list', async () => {
    const res = await request(createApp()).get('/api/admin/pledges').set(AUTH);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  it('GET /donations returns a list', async () => {
    const res = await request(createApp()).get('/api/admin/donations').set(AUTH);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  describe('donation status (#63)', () => {
    it('previews without mutation and acknowledges a shipped chargeback flag through admin-only adapters', async () => {
      const donor = await prisma.donor.create({
        data: { email: `preview-${crypto.randomUUID()}@example.com` },
      });
      donorIds.push(donor.id);
      const donation = await prisma.donation.create({
        data: {
          donor_id: donor.id,
          external_id: crypto.randomUUID(),
          amount_cents: 800,
          pledge_amount_cents: 1000,
          wallet_applied_cents: 200,
        },
      });
      const reward = await prisma.reward.create({
        data: {
          event_id: DEFAULT_EVENT_ID,
          title: 'Shipped',
          type: 'PHYSICAL',
          cost_cents: 9000,
          quantity_claimed: 1,
        },
      });
      rewardIds.push(reward.id);
      const claim = await prisma.rewardClaim.create({
        data: {
          donor_id: donor.id,
          donation_id: donation.id,
          reward_id: reward.id,
          amount_cents: 400,
          status: 'FULFILLED',
        },
      });
      const path = `/api/admin/donations/${donation.id}/reversal-preview`;
      expect((await request(createApp()).get(path).query({ status: 'REFUNDED' })).status).toBe(401);
      const preview = await request(createApp()).get(path).query({ status: 'REFUNDED' }).set(AUTH);
      expect(preview.status).toBe(200);
      expect(preview.body).toMatchObject({
        accounting: 'POOLED',
        wallet_adjustment_cents: 600,
        money_before_cents: 800,
        money_after_cents: 800,
        retained_claim_ids: [claim.id],
      });
      expect(JSON.stringify(preview.body)).not.toContain(donor.email);
      expect(await prisma.donation.findUnique({ where: { id: donation.id } })).toMatchObject({
        status: 'COMPLETED',
      });
      expect(await prisma.balanceAdjustment.count({ where: { donor_id: donor.id } })).toBe(0);
      await request(createApp())
        .patch(`/api/admin/donations/${donation.id}/status`)
        .set(AUTH)
        .send({ status: 'CHARGEBACK' })
        .expect(200);
      const acknowledgement = await request(createApp())
        .post(`/api/admin/claims/${claim.id}/acknowledge-chargeback`)
        .set(AUTH)
        .send({ note: '  Already shipped  ' });
      expect(acknowledgement.status).toBe(200);
      expect(acknowledgement.body).toMatchObject({
        status: 'FULFILLED',
        chargeback_flagged_at: null,
        chargeback_acknowledged_by: 'admin',
        chargeback_acknowledgement_note: 'Already shipped',
        chargeback_acknowledged_at: expect.any(String),
      });
      await request(createApp())
        .patch(`/api/admin/claims/${claim.id}`)
        .set(AUTH)
        .send({ status: 'PENDING' })
        .expect(409);
      expect(await prisma.reward.findUnique({ where: { id: reward.id } })).toMatchObject({
        quantity_claimed: 1,
      });
    });
    it('defaults new donations to COMPLETED', async () => {
      const donor = await prisma.donor.create({
        data: { email: `status-default-${crypto.randomUUID()}@example.com` },
      });
      donorIds.push(donor.id);
      const donation = await prisma.donation.create({
        data: {
          external_id: `ext-${crypto.randomUUID()}`,
          donor_id: donor.id,
          amount_cents: 1000,
        },
      });
      expect(donation.status).toBe('COMPLETED');
      expect(donation.refund_id).toBeNull();
    });

    it('GET /donations filters by status', async () => {
      const donor = await prisma.donor.create({
        data: { email: `status-filter-${crypto.randomUUID()}@example.com` },
      });
      donorIds.push(donor.id);
      const donation = await prisma.donation.create({
        data: {
          external_id: `ext-${crypto.randomUUID()}`,
          donor_id: donor.id,
          amount_cents: 1000,
          status: 'PENDING',
        },
      });

      const res = await request(createApp())
        .get('/api/admin/donations')
        .query({ status: 'PENDING' })
        .set(AUTH);
      expect(res.status).toBe(200);
      expect(res.body.some((d: any) => d.id === donation.id)).toBe(true);
      expect(res.body.every((d: any) => d.status === 'PENDING')).toBe(true);
    });

    it('GET /donations rejects an invalid status filter', async () => {
      const res = await request(createApp())
        .get('/api/admin/donations')
        .query({ status: 'BOGUS' })
        .set(AUTH);
      expect(res.status).toBe(400);
    });

    it('PATCH /donations/:id/status leaves unspent legacy Wallet credit alone and links WALLET_REFUND', async () => {
      const donor = await prisma.donor.create({
        data: {
          email: `status-refund-${crypto.randomUUID()}@example.com`,
          balance_remaining: 1000,
        },
      });
      donorIds.push(donor.id);
      const donation = await prisma.donation.create({
        data: {
          external_id: `ext-${crypto.randomUUID()}`,
          donor_id: donor.id,
          amount_cents: 1000,
        },
      });

      const res = await request(createApp())
        .patch(`/api/admin/donations/${donation.id}/status`)
        .set(AUTH)
        .send({ status: 'REFUNDED' });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('REFUNDED');
      expect(res.body.refund_id).toBeTruthy();

      const donorAfter = await prisma.donor.findUnique({ where: { id: donor.id } });
      expect(donorAfter!.balance_remaining).toBe(1000);

      const adjustment = await prisma.balanceAdjustment.findUnique({
        where: { id: res.body.refund_id },
      });
      expect(adjustment).toMatchObject({
        type: 'WALLET_REFUND',
        amount_cents: 0,
        balance_after_cents: 1000,
        reference_id: donation.id,
      });
    });

    it("PATCH /donations/:id/status caps the clawback at the donor's remaining balance", async () => {
      const donor = await prisma.donor.create({
        data: {
          email: `status-partial-${crypto.randomUUID()}@example.com`,
          balance_remaining: 300,
        },
      });
      donorIds.push(donor.id);
      const donation = await prisma.donation.create({
        data: {
          external_id: `ext-${crypto.randomUUID()}`,
          donor_id: donor.id,
          amount_cents: 1000,
        },
      });

      const res = await request(createApp())
        .patch(`/api/admin/donations/${donation.id}/status`)
        .set(AUTH)
        .send({ status: 'CHARGEBACK' });

      expect(res.status).toBe(200);
      const donorAfter = await prisma.donor.findUnique({ where: { id: donor.id } });
      expect(donorAfter!.balance_remaining).toBe(0);

      const adjustment = await prisma.balanceAdjustment.findUnique({
        where: { id: res.body.refund_id },
      });
      expect(adjustment).toMatchObject({ type: 'CHARGEBACK', amount_cents: -300 });
    });

    it('PATCH /donations/:id/status rejects further changes once refunded (terminal)', async () => {
      const donor = await prisma.donor.create({
        data: { email: `status-terminal-${crypto.randomUUID()}@example.com` },
      });
      donorIds.push(donor.id);
      const donation = await prisma.donation.create({
        data: {
          external_id: `ext-${crypto.randomUUID()}`,
          donor_id: donor.id,
          amount_cents: 500,
          status: 'REFUNDED',
          refund_id: (
            await prisma.balanceAdjustment.create({
              data: {
                donor_id: donor.id,
                amount_cents: -500,
                balance_after_cents: 0,
                type: 'REFUND',
                created_by: 'admin',
              },
            })
          ).id,
        },
      });

      const res = await request(createApp())
        .patch(`/api/admin/donations/${donation.id}/status`)
        .set(AUTH)
        .send({ status: 'COMPLETED' });
      expect(res.status).toBe(400);
    });

    it('PATCH /donations/:id/status rejects an invalid status', async () => {
      const donor = await prisma.donor.create({
        data: { email: `status-invalid-${crypto.randomUUID()}@example.com` },
      });
      donorIds.push(donor.id);
      const donation = await prisma.donation.create({
        data: {
          external_id: `ext-${crypto.randomUUID()}`,
          donor_id: donor.id,
          amount_cents: 500,
        },
      });

      const res = await request(createApp())
        .patch(`/api/admin/donations/${donation.id}/status`)
        .set(AUTH)
        .send({ status: 'BOGUS' });
      expect(res.status).toBe(400);
    });
  });

  describe('blocked words', () => {
    it('creates, lists, and deletes a blocked word', async () => {
      const createRes = await request(createApp())
        .post('/api/admin/blocked-words')
        .send({ word: 'spamword' })
        .set(AUTH);
      expect(createRes.status).toBe(200);
      blockedWordIds.push(createRes.body.id);

      const listRes = await request(createApp()).get('/api/admin/blocked-words').set(AUTH);
      expect(listRes.status).toBe(200);
      expect(listRes.body.some((w: any) => w.word === 'spamword')).toBe(true);

      const delRes = await request(createApp())
        .delete(`/api/admin/blocked-words/${createRes.body.id}`)
        .set(AUTH);
      expect(delRes.status).toBe(200);
    });
  });

  describe('rewards CRUD', () => {
    it('creates, lists, and updates a reward', async () => {
      const createRes = await request(createApp())
        .post('/api/admin/rewards')
        .send({
          title: 'CRUD Reward',
          type: 'DIGITAL',
          cost_cents: 500,
          event_id: DEFAULT_EVENT_ID,
        })
        .set(AUTH);
      expect(createRes.status).toBe(200);
      expect(createRes.body.is_active).toBe(true);
      rewardIds.push(createRes.body.id);

      const listRes = await request(createApp()).get('/api/admin/rewards').set(AUTH);
      expect(listRes.status).toBe(200);
      expect(listRes.body.some((r: any) => r.id === createRes.body.id)).toBe(true);

      const updateRes = await request(createApp())
        .put(`/api/admin/rewards/${createRes.body.id}`)
        .send({ title: 'Updated Reward', is_active: false })
        .set(AUTH);
      expect(updateRes.status).toBe(200);
      expect(updateRes.body.title).toBe('Updated Reward');
      expect(updateRes.body.is_active).toBe(false);
    });
  });

  describe('polls CRUD', () => {
    it('creates a poll with options and lists it', async () => {
      const createRes = await request(createApp())
        .post('/api/admin/polls')
        .send({
          title: 'CRUD Poll',
          options: [{ label: 'A' }, { label: 'B' }],
          event_id: DEFAULT_EVENT_ID,
        })
        .set(AUTH);
      expect(createRes.status).toBe(200);
      expect(createRes.body.options).toHaveLength(2);
      pollIds.push(createRes.body.id);

      const listRes = await request(createApp()).get('/api/admin/polls').set(AUTH);
      expect(listRes.status).toBe(200);
      expect(listRes.body.some((p: any) => p.id === createRes.body.id)).toBe(true);
    });

    it('adds, renames, and removes a poll option', async () => {
      const poll = await prisma.poll.create({
        data: { event_id: DEFAULT_EVENT_ID, title: 'Option Poll' },
      });
      pollIds.push(poll.id);

      const addRes = await request(createApp())
        .post(`/api/admin/polls/${poll.id}/options`)
        .send({ label: 'First' })
        .set(AUTH);
      expect(addRes.status).toBe(200);

      const renameRes = await request(createApp())
        .patch(`/api/admin/polls/options/${addRes.body.id}`)
        .send({ label: 'Renamed' })
        .set(AUTH);
      expect(renameRes.status).toBe(200);
      expect(renameRes.body.label).toBe('Renamed');

      const delRes = await request(createApp())
        .delete(`/api/admin/polls/options/${addRes.body.id}`)
        .set(AUTH);
      expect(delRes.status).toBe(200);
    });

    it('creates a poll option with its image in one request', async () => {
      const poll = await prisma.poll.create({
        data: { event_id: DEFAULT_EVENT_ID, title: 'Create Image Poll' },
      });
      pollIds.push(poll.id);

      const res = await request(createApp())
        .post(`/api/admin/polls/${poll.id}/options`)
        .send({ label: 'Pictured', image_url: '/api/uploads/new.webp' })
        .set(AUTH);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        label: 'Pictured',
        image_url: '/api/uploads/new.webp',
      });
    });

    it('sets, replaces, and clears a poll option image, deleting replaced uploads', async () => {
      await ensureUploadsDir();
      const names = [0, 1].map(() => `${crypto.randomUUID()}.webp`);
      const paths = names.map((name) => join(UPLOADS_DIR, name));
      for (const path of paths) {
        await writeFile(path, 'fake image');
        imagePaths.push(path);
      }
      const poll = await prisma.poll.create({
        data: { event_id: DEFAULT_EVENT_ID, title: 'Image Poll' },
      });
      pollIds.push(poll.id);
      const addRes = await request(createApp())
        .post(`/api/admin/polls/${poll.id}/options`)
        .send({ label: 'Pictured' })
        .set(AUTH);
      expect(addRes.status).toBe(200);
      expect(addRes.body.image_url).toBeNull();

      // Set an image.
      const setRes = await request(createApp())
        .patch(`/api/admin/polls/options/${addRes.body.id}`)
        .send({ label: 'Pictured', image_url: `/api/uploads/${names[0]}` })
        .set(AUTH);
      expect(setRes.status).toBe(200);
      expect(setRes.body.image_url).toBe(`/api/uploads/${names[0]}`);

      // Replace: the old upload is deleted, the new one kept.
      const replaceRes = await request(createApp())
        .patch(`/api/admin/polls/options/${addRes.body.id}`)
        .send({ label: 'Pictured', image_url: `/api/uploads/${names[1]}` })
        .set(AUTH);
      expect(replaceRes.body.image_url).toBe(`/api/uploads/${names[1]}`);
      await expect(access(paths[0]!)).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(access(paths[1]!)).resolves.toBeUndefined();

      // Omitting image_url keeps the current image.
      const renameRes = await request(createApp())
        .patch(`/api/admin/polls/options/${addRes.body.id}`)
        .send({ label: 'Renamed' })
        .set(AUTH);
      expect(renameRes.body.label).toBe('Renamed');
      expect(renameRes.body.image_url).toBe(`/api/uploads/${names[1]}`);
      await expect(access(paths[1]!)).resolves.toBeUndefined();

      // Clear: the upload is deleted too.
      const clearRes = await request(createApp())
        .patch(`/api/admin/polls/options/${addRes.body.id}`)
        .send({ label: 'Renamed', image_url: null })
        .set(AUTH);
      expect(clearRes.body.image_url).toBeNull();
      await expect(access(paths[1]!)).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('deletes poll option uploads when the poll is deleted', async () => {
      await ensureUploadsDir();
      const name = `${crypto.randomUUID()}.webp`;
      const path = join(UPLOADS_DIR, name);
      await writeFile(path, 'fake image');
      imagePaths.push(path);
      const poll = await prisma.poll.create({
        data: {
          event_id: DEFAULT_EVENT_ID,
          title: 'Delete Image Poll',
          options: { create: [{ label: 'With image', image_url: `/api/uploads/${name}` }] },
        },
      });
      pollIds.push(poll.id);

      const delRes = await request(createApp()).delete(`/api/admin/polls/${poll.id}`).set(AUTH);
      expect(delRes.status).toBe(200);
      await expect(access(path)).rejects.toMatchObject({ code: 'ENOENT' });
    });
  });

  describe('targets CRUD', () => {
    it('creates and lists a target', async () => {
      const createRes = await request(createApp())
        .post('/api/admin/targets')
        .send({ title: 'CRUD Target', target_cents: 10000, event_id: DEFAULT_EVENT_ID })
        .set(AUTH);
      expect(createRes.status).toBe(200);
      targetIds.push(createRes.body.id);

      const listRes = await request(createApp()).get('/api/admin/targets').set(AUTH);
      expect(listRes.status).toBe(200);
      expect(listRes.body.some((g: any) => g.id === createRes.body.id)).toBe(true);
    });
  });

  describe('claims', () => {
    it('lists claims and patches a claim status', async () => {
      const donor = await prisma.donor.create({
        data: { email: `claim-${crypto.randomUUID()}@example.com` },
      });
      donorIds.push(donor.id);
      const reward = await prisma.reward.create({
        data: {
          event_id: DEFAULT_EVENT_ID,
          title: 'Claim Reward',
          type: 'DIGITAL',
          cost_cents: 100,
        },
      });
      rewardIds.push(reward.id);
      const claim = await prisma.rewardClaim.create({
        data: { donor_id: donor.id, reward_id: reward.id, status: 'PENDING' },
      });

      const listRes = await request(createApp()).get('/api/admin/claims').set(AUTH);
      expect(listRes.status).toBe(200);
      expect(listRes.body.some((c: any) => c.id === claim.id)).toBe(true);

      const patchRes = await request(createApp())
        .patch(`/api/admin/claims/${claim.id}`)
        .send({ status: 'FULFILLED' })
        .set(AUTH);
      expect(patchRes.status).toBe(200);
      expect(patchRes.body.status).toBe('FULFILLED');
    });
  });

  describe('simulate donation', () => {
    it('creates a simulated donation', async () => {
      const email = `sim-${crypto.randomUUID()}@example.com`;
      const res = await request(createApp())
        .post('/api/admin/simulate-donation')
        .send({ email, amount_cents: 1000 })
        .set(AUTH);
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.donor.email).toBe(email);

      const donor = await prisma.donor.findUnique({ where: { email } });
      donorIds.push(donor!.id);
    });

    it('preserves the staging pledge token, external id and complete intake response', async () => {
      const email = `staging-${crypto.randomUUID()}@example.com`;
      const externalId = `staging-${crypto.randomUUID()}`;
      const channel = await createTestChannel(prisma);
      const { pledge_token } = await createPledge({
        email,
        display_name: 'Staging Reader',
        comment: 'Staging pledge',
        items: [],
        top_up_cents: 1000,
        channel_id: channel.id,
      });
      try {
        const res = await request(createApp())
          .post('/api/admin/simulate-donation')
          .set(AUTH)
          .send({ email, amount_cents: 1000, external_id: externalId, pledge_token });
        expect(res.status).toBe(200);
        donorIds.push(res.body.donor.id);
        expect(res.body).toEqual({
          success: true,
          token: expect.any(String),
          donor: { id: expect.any(String), email, balance_remaining: 1000 },
          pledge: { totalSpent: 0, skipped: 0, results: [] },
          donation: { id: expect.any(String), channel_id: channel.id, event_id: channel.event_id },
        });
        expect(
          await prisma.donation.findUnique({ where: { external_id: externalId } }),
        ).toMatchObject({
          id: res.body.donation.id,
          donor_name: 'Staging Reader',
          comment: 'Staging pledge',
        });
        expect(await prisma.pendingPledge.findUnique({ where: { pledge_token } })).toMatchObject({
          status: 'FULFILLED',
          fulfilled_by_donation_id: res.body.donation.id,
        });
      } finally {
        await prisma.pendingPledge.delete({ where: { pledge_token } });
        await prisma.channel.delete({ where: { id: channel.id } });
      }
    });

    it('rejects a missing email', async () => {
      const res = await request(createApp())
        .post('/api/admin/simulate-donation')
        .send({ amount_cents: 1000 })
        .set(AUTH);
      expect(res.status).toBe(400);
    });

    it('records a real donation received externally with a caller-supplied external_id and backdate (#62)', async () => {
      const email = `manual-${crypto.randomUUID()}@example.com`;
      const externalRef = `hekathon-${crypto.randomUUID()}`;
      const occurredAt = '2026-01-15T12:00:00.000Z';

      const res = await request(createApp())
        .post('/api/admin/simulate-donation')
        .send({
          email,
          amount_cents: 2500,
          external_id: externalRef,
          occurred_at: occurredAt,
          donor_name: 'HEKATHON Donor',
        })
        .set(AUTH);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const donor = await prisma.donor.findUnique({ where: { email } });
      donorIds.push(donor!.id);
      const donation = await prisma.donation.findUnique({ where: { external_id: externalRef } });
      expect(donation).toBeTruthy();
      expect(donation!.amount_cents).toBe(2500);
      expect(donation!.created_at.toISOString()).toBe(occurredAt);
    });

    it('rejects a duplicate external_id with 409', async () => {
      const email = `dup-${crypto.randomUUID()}@example.com`;
      const externalRef = `hekathon-${crypto.randomUUID()}`;

      const first = await request(createApp())
        .post('/api/admin/simulate-donation')
        .send({ email, amount_cents: 1000, external_id: externalRef })
        .set(AUTH);
      expect(first.status).toBe(200);
      const donor = await prisma.donor.findUnique({ where: { email } });
      donorIds.push(donor!.id);

      const second = await request(createApp())
        .post('/api/admin/simulate-donation')
        .send({ email, amount_cents: 1000, external_id: externalRef })
        .set(AUTH);
      expect(second.status).toBe(409);
      expect(second.body).toEqual({
        error: `A donation with external_id "${externalRef}" already exists`,
      });
    });

    it('rejects an invalid occurred_at', async () => {
      const res = await request(createApp())
        .post('/api/admin/simulate-donation')
        .send({
          email: `bad-date-${crypto.randomUUID()}@example.com`,
          amount_cents: 1000,
          occurred_at: 'not-a-date',
        })
        .set(AUTH);
      expect(res.status).toBe(400);
    });
  });

  describe('destinations CRUD', () => {
    it('creates, lists, updates, rotates, tests, and deletes an HTTP destination', async () => {
      const createRes = await request(createApp())
        .post('/api/admin/destinations')
        .send({
          destination_type: 'HTTP',
          url: 'https://example.com/webhook',
          event_types: ['donation.created'],
        })
        .set(AUTH);
      expect(createRes.status).toBe(201);
      expect(createRes.body.destination_type).toBe('HTTP');
      destinationIds.push(createRes.body.id);

      const listRes = await request(createApp()).get('/api/admin/destinations').set(AUTH);
      expect(listRes.status).toBe(200);
      expect(listRes.body.some((d: any) => d.id === createRes.body.id)).toBe(true);

      const updateRes = await request(createApp())
        .put(`/api/admin/destinations/${createRes.body.id}`)
        .send({ is_active: false, event_types: ['donation.created'], destination_type: 'HTTP' })
        .set(AUTH);
      expect(updateRes.status).toBe(200);
      expect(updateRes.body.is_active).toBe(false);

      const rotateRes = await request(createApp())
        .post(`/api/admin/destinations/${createRes.body.id}/rotate-secret`)
        .set(AUTH);
      expect(rotateRes.status).toBe(200);
      expect(rotateRes.body.secret).not.toBe(createRes.body.secret);

      const deliveriesRes = await request(createApp())
        .get(`/api/admin/destinations/${createRes.body.id}/deliveries`)
        .set(AUTH);
      expect(deliveriesRes.status).toBe(200);
      expect(deliveriesRes.body).toHaveProperty('deliveries');

      const testRes = await request(createApp())
        .post(`/api/admin/destinations/${createRes.body.id}/test`)
        .set(AUTH);
      expect(testRes.status).toBe(200);
      expect(testRes.body.success).toBe(true);

      // Wire contract (PRD-0002 §V4): the delivery log still says `event_type`,
      // even though the Prisma field is now `message_type`.
      const logRes = await request(createApp())
        .get(`/api/admin/destinations/${createRes.body.id}/deliveries`)
        .set(AUTH);
      expect(logRes.status).toBe(200);
      expect(logRes.body.deliveries[0]).toMatchObject({ event_type: 'ping' });
      expect(logRes.body.deliveries[0]).not.toHaveProperty('message_type');

      const delRes = await request(createApp())
        .delete(`/api/admin/destinations/${createRes.body.id}`)
        .set(AUTH);
      expect(delRes.status).toBe(200);
    });

    it('rejects an HTTP destination without a URL', async () => {
      const res = await request(createApp())
        .post('/api/admin/destinations')
        .send({ destination_type: 'HTTP', event_types: ['donation.created'] })
        .set(AUTH);
      expect(res.status).toBe(400);
    });

    it('rejects a RabbitMQ destination without amqp_url', async () => {
      const res = await request(createApp())
        .post('/api/admin/destinations')
        .send({
          destination_type: 'RABBITMQ',
          amqp_routing_key: 'q',
          event_types: ['donation.created'],
        })
        .set(AUTH);
      expect(res.status).toBe(400);
    });

    it('rejects an invalid event type', async () => {
      const res = await request(createApp())
        .post('/api/admin/destinations')
        .send({ url: 'https://example.com/hook', event_types: ['nope'] })
        .set(AUTH);
      expect(res.status).toBe(400);
    });
  });

  describe('webhook requeue', () => {
    async function createDestination(): Promise<string> {
      const res = await request(createApp())
        .post('/api/admin/destinations')
        .send({
          destination_type: 'HTTP',
          url: 'https://example.com/requeue',
          event_types: ['donation.created'],
        })
        .set(AUTH);
      expect(res.status).toBe(201);
      destinationIds.push(res.body.id);
      return res.body.id as string;
    }

    async function createDelivery(
      destinationId: string,
      overrides: { status: string; payload: string; seq: number },
    ) {
      return prisma.webhookDelivery.create({
        data: {
          destination_id: destinationId,
          seq: overrides.seq,
          message_id: crypto.randomUUID(),
          message_type: 'donation.created',
          payload: overrides.payload,
          status: overrides.status,
          attempts: 5,
          last_error: 'boom',
          last_status_code: 500,
        },
      });
    }

    it('requeues a FAILED delivery and preserves its seq and message_id', async () => {
      const destinationId = await createDestination();
      const delivery = await createDelivery(destinationId, {
        status: 'FAILED',
        payload: '{}',
        seq: 7,
      });

      const res = await request(createApp())
        .post(`/api/admin/destinations/${destinationId}/deliveries/${delivery.id}/requeue`)
        .set(AUTH);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'PENDING',
        attempts: 0,
        event_type: 'donation.created',
      });
      expect(res.body).not.toHaveProperty('message_type');

      const row = await prisma.webhookDelivery.findUnique({ where: { id: delivery.id } });
      expect(row!.seq).toBe(7);
      expect(row!.message_id).toBe(delivery.message_id);
    });

    it('rejects a PENDING delivery with 409', async () => {
      const destinationId = await createDestination();
      const delivery = await createDelivery(destinationId, {
        status: 'PENDING',
        payload: '{}',
        seq: 1,
      });

      const res = await request(createApp())
        .post(`/api/admin/destinations/${destinationId}/deliveries/${delivery.id}/requeue`)
        .set(AUTH);
      expect(res.status).toBe(409);
    });

    it('rejects a FAILED delivery whose payload was never built with 409', async () => {
      const destinationId = await createDestination();
      const delivery = await createDelivery(destinationId, {
        status: 'FAILED',
        payload: '',
        seq: 2,
      });

      const res = await request(createApp())
        .post(`/api/admin/destinations/${destinationId}/deliveries/${delivery.id}/requeue`)
        .set(AUTH);
      expect(res.status).toBe(409);
    });

    it('returns 404 for an unknown delivery id', async () => {
      const destinationId = await createDestination();

      const res = await request(createApp())
        .post(`/api/admin/destinations/${destinationId}/deliveries/${crypto.randomUUID()}/requeue`)
        .set(AUTH);
      expect(res.status).toBe(404);
    });

    it('returns 404 for a delivery id belonging to another destination', async () => {
      const destinationId = await createDestination();
      const otherId = await createDestination();
      const delivery = await createDelivery(otherId, {
        status: 'FAILED',
        payload: '{}',
        seq: 3,
      });

      const res = await request(createApp())
        .post(`/api/admin/destinations/${destinationId}/deliveries/${delivery.id}/requeue`)
        .set(AUTH);
      expect(res.status).toBe(404);
    });

    it('requeues only built FAILED deliveries in bulk', async () => {
      const destinationId = await createDestination();
      await createDelivery(destinationId, { status: 'FAILED', payload: '{}', seq: 1 });
      await createDelivery(destinationId, { status: 'FAILED', payload: '{}', seq: 2 });
      const neverBuilt = await createDelivery(destinationId, {
        status: 'FAILED',
        payload: '',
        seq: 3,
      });
      await createDelivery(destinationId, { status: 'SUCCESS', payload: '{}', seq: 4 });

      const res = await request(createApp())
        .post(`/api/admin/destinations/${destinationId}/requeue-failed`)
        .set(AUTH);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ requeued: 2, skipped_unbuilt: 1 });

      const stillFailed = await prisma.webhookDelivery.findUnique({ where: { id: neverBuilt.id } });
      expect(stillFailed!.status).toBe('FAILED');
    });

    it('returns 404 when requeueing failed for an unknown destination', async () => {
      const res = await request(createApp())
        .post(`/api/admin/destinations/${crypto.randomUUID()}/requeue-failed`)
        .set(AUTH);
      expect(res.status).toBe(404);
    });
  });

  describe('broadcast banner (moved to the moderator tier, #99)', () => {
    it('the removed admin broadcast routes return 404', async () => {
      const app = createApp();
      expect((await request(app).get('/api/admin/broadcast').set(AUTH)).status).toBe(404);
      expect(
        (await request(app).put('/api/admin/broadcast').set(AUTH).send({ message: 'x' })).status,
      ).toBe(404);
      expect((await request(app).delete('/api/admin/broadcast').set(AUTH)).status).toBe(404);
    });
  });
});
