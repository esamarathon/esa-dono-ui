import { beforeAll, describe, it, expect, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import crypto from 'crypto';
import moderatorRouter from '../../routes/moderator.js';
import { DEFAULT_EVENT_ID, ensureDefaultEvent } from '../helpers/fixtures.js';
import { access, writeFile, unlink } from 'fs/promises';
import { join } from 'path';
import { UPLOADS_DIR, ensureUploadsDir } from '../../lib/uploads.js';

beforeAll(async () => {
  await ensureDefaultEvent(prisma);
});

const prisma = createDatabaseClient();

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/moderator', moderatorRouter);
  return app;
}

async function makeModerator() {
  const token = crypto.randomBytes(16).toString('hex');
  const donor = await prisma.donor.create({
    data: {
      email: `mod-${crypto.randomUUID()}@example.com`,
      role: 'MODERATOR',
      magic_token: token,
      token_expires_at: new Date(Date.now() + 60_000),
    },
  });
  return { donor, token };
}

describe('Moderator CRUD routes', () => {
  const pollIds: string[] = [];
  const rewardIds: string[] = [];
  const targetIds: string[] = [];
  const donorIds: string[] = [];
  const imagePaths: string[] = [];

  afterAll(async () => {
    for (const path of imagePaths) await unlink(path).catch(() => {});
    await prisma.rewardClaim.deleteMany({ where: { donor_id: { in: donorIds } } });
    await prisma.pollVote.deleteMany({ where: { donor_id: { in: donorIds } } });
    await prisma.donation.deleteMany({ where: { donor_id: { in: donorIds } } });
    await prisma.donor.deleteMany({ where: { id: { in: donorIds } } });
    await prisma.pollOption.deleteMany({ where: { poll_id: { in: pollIds } } });
    await prisma.pollCustomEntry.deleteMany({ where: { poll_id: { in: pollIds } } });
    await prisma.poll.deleteMany({ where: { id: { in: pollIds } } });
    await prisma.reward.deleteMany({ where: { id: { in: rewardIds } } });
    await prisma.fundTarget.deleteMany({ where: { id: { in: targetIds } } });
    await prisma.$disconnect();
  });

  it('rejects a non-moderator request', async () => {
    const res = await request(createApp()).get('/api/moderator/polls');
    expect(res.status).toBe(401);
  });

  describe('polls CRUD', () => {
    it('creates, lists, updates, and deletes a poll', async () => {
      const { token, donor } = await makeModerator();
      donorIds.push(donor.id);

      const createRes = await request(createApp())
        .post('/api/moderator/polls')
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Mod Poll', options: [{ label: 'A' }], event_id: DEFAULT_EVENT_ID });
      expect(createRes.status).toBe(200);
      expect(createRes.body.options).toHaveLength(1);
      pollIds.push(createRes.body.id);

      const listRes = await request(createApp())
        .get('/api/moderator/polls')
        .set('Authorization', `Bearer ${token}`);
      expect(listRes.status).toBe(200);

      const updateRes = await request(createApp())
        .put(`/api/moderator/polls/${createRes.body.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Renamed Poll', is_active: false });
      expect(updateRes.status).toBe(200);
      expect(updateRes.body.title).toBe('Renamed Poll');

      const delRes = await request(createApp())
        .delete(`/api/moderator/polls/${createRes.body.id}`)
        .set('Authorization', `Bearer ${token}`);
      expect(delRes.status).toBe(200);
    });

    it('adds, renames, and removes a poll option', async () => {
      const { token, donor } = await makeModerator();
      donorIds.push(donor.id);
      const poll = await prisma.poll.create({
        data: { event_id: DEFAULT_EVENT_ID, title: 'Opt Poll' },
      });
      pollIds.push(poll.id);

      const addRes = await request(createApp())
        .post(`/api/moderator/polls/${poll.id}/options`)
        .set('Authorization', `Bearer ${token}`)
        .send({ label: 'First' });
      expect(addRes.status).toBe(200);

      const renameRes = await request(createApp())
        .patch(`/api/moderator/polls/options/${addRes.body.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ label: 'Renamed' });
      expect(renameRes.status).toBe(200);
      expect(renameRes.body.label).toBe('Renamed');

      const delRes = await request(createApp())
        .delete(`/api/moderator/polls/options/${addRes.body.id}`)
        .set('Authorization', `Bearer ${token}`);
      expect(delRes.status).toBe(200);
    });

    it('creates a poll option with its image in one request', async () => {
      const { token, donor } = await makeModerator();
      donorIds.push(donor.id);
      const poll = await prisma.poll.create({
        data: { event_id: DEFAULT_EVENT_ID, title: 'Create Image Poll' },
      });
      pollIds.push(poll.id);

      const res = await request(createApp())
        .post(`/api/moderator/polls/${poll.id}/options`)
        .set('Authorization', `Bearer ${token}`)
        .send({ label: 'Pictured', image_url: '/api/uploads/new.webp' });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        label: 'Pictured',
        image_url: '/api/uploads/new.webp',
      });
    });

    it('sets, replaces, and clears a poll option image, deleting replaced uploads', async () => {
      const { token, donor } = await makeModerator();
      donorIds.push(donor.id);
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
      const auth = { Authorization: `Bearer ${token}` };
      const addRes = await request(createApp())
        .post(`/api/moderator/polls/${poll.id}/options`)
        .set(auth)
        .send({ label: 'Pictured' });
      expect(addRes.status).toBe(200);
      expect(addRes.body.image_url).toBeNull();

      // Set an image.
      const setRes = await request(createApp())
        .patch(`/api/moderator/polls/options/${addRes.body.id}`)
        .set(auth)
        .send({ label: 'Pictured', image_url: `/api/uploads/${names[0]}` });
      expect(setRes.status).toBe(200);
      expect(setRes.body.image_url).toBe(`/api/uploads/${names[0]}`);

      // Replace: the old upload is deleted, the new one kept.
      const replaceRes = await request(createApp())
        .patch(`/api/moderator/polls/options/${addRes.body.id}`)
        .set(auth)
        .send({ label: 'Pictured', image_url: `/api/uploads/${names[1]}` });
      expect(replaceRes.body.image_url).toBe(`/api/uploads/${names[1]}`);
      await expect(access(paths[0]!)).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(access(paths[1]!)).resolves.toBeUndefined();

      // Omitting image_url keeps the current image.
      const renameRes = await request(createApp())
        .patch(`/api/moderator/polls/options/${addRes.body.id}`)
        .set(auth)
        .send({ label: 'Renamed' });
      expect(renameRes.body.label).toBe('Renamed');
      expect(renameRes.body.image_url).toBe(`/api/uploads/${names[1]}`);
      await expect(access(paths[1]!)).resolves.toBeUndefined();

      // Clear: the upload is deleted too.
      const clearRes = await request(createApp())
        .patch(`/api/moderator/polls/options/${addRes.body.id}`)
        .set(auth)
        .send({ label: 'Renamed', image_url: null });
      expect(clearRes.body.image_url).toBeNull();
      await expect(access(paths[1]!)).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('deletes the option upload when the option is removed', async () => {
      const { token, donor } = await makeModerator();
      donorIds.push(donor.id);
      await ensureUploadsDir();
      const name = `${crypto.randomUUID()}.webp`;
      const path = join(UPLOADS_DIR, name);
      await writeFile(path, 'fake image');
      imagePaths.push(path);
      const poll = await prisma.poll.create({
        data: {
          event_id: DEFAULT_EVENT_ID,
          title: 'Image Option Poll',
          options: { create: [{ label: 'Imaged', image_url: `/api/uploads/${name}` }] },
        },
      });
      pollIds.push(poll.id);
      const option = await prisma.pollOption.findFirstOrThrow({ where: { poll_id: poll.id } });

      const delRes = await request(createApp())
        .delete(`/api/moderator/polls/options/${option.id}`)
        .set('Authorization', `Bearer ${token}`);
      expect(delRes.status).toBe(200);
      await expect(access(path)).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('lists custom entries for a poll', async () => {
      const { token, donor } = await makeModerator();
      donorIds.push(donor.id);
      const poll = await prisma.poll.create({
        data: { event_id: DEFAULT_EVENT_ID, title: 'Entries Poll', allow_custom_entries: true },
      });
      pollIds.push(poll.id);

      const res = await request(createApp())
        .get(`/api/moderator/polls/${poll.id}/custom-entries`)
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
    });
  });

  describe('rewards CRUD', () => {
    it('creates, lists, updates, and deletes a reward', async () => {
      const { token, donor } = await makeModerator();
      donorIds.push(donor.id);

      const createRes = await request(createApp())
        .post('/api/moderator/rewards')
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: 'Mod Reward',
          type: 'DIGITAL',
          cost_cents: 200,
          event_id: DEFAULT_EVENT_ID,
        });
      expect(createRes.status).toBe(200);
      rewardIds.push(createRes.body.id);

      const listRes = await request(createApp())
        .get('/api/moderator/rewards')
        .set('Authorization', `Bearer ${token}`);
      expect(listRes.status).toBe(200);

      const updateRes = await request(createApp())
        .put(`/api/moderator/rewards/${createRes.body.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Renamed Reward' });
      expect(updateRes.status).toBe(200);
      expect(updateRes.body.title).toBe('Renamed Reward');

      const delRes = await request(createApp())
        .delete(`/api/moderator/rewards/${createRes.body.id}`)
        .set('Authorization', `Bearer ${token}`);
      expect(delRes.status).toBe(200);
    });
  });

  describe('targets CRUD', () => {
    it('creates, lists, updates, and deletes a target', async () => {
      const { token, donor } = await makeModerator();
      donorIds.push(donor.id);

      const createRes = await request(createApp())
        .post('/api/moderator/targets')
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Mod Target', target_cents: 5000, event_id: DEFAULT_EVENT_ID });
      expect(createRes.status).toBe(200);
      targetIds.push(createRes.body.id);

      const listRes = await request(createApp())
        .get('/api/moderator/targets')
        .set('Authorization', `Bearer ${token}`);
      expect(listRes.status).toBe(200);

      const updateRes = await request(createApp())
        .put(`/api/moderator/targets/${createRes.body.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Renamed Target' });
      expect(updateRes.status).toBe(200);
      expect(updateRes.body.title).toBe('Renamed Target');

      const delRes = await request(createApp())
        .delete(`/api/moderator/targets/${createRes.body.id}`)
        .set('Authorization', `Bearer ${token}`);
      expect(delRes.status).toBe(200);
    });
  });

  describe('claims', () => {
    it('lists claims with a human-readable donor_name (never email/id) alongside the reward (#57)', async () => {
      const { token, donor } = await makeModerator();
      donorIds.push(donor.id);
      const reward = await prisma.reward.create({
        data: {
          event_id: DEFAULT_EVENT_ID,
          title: 'Mod Claim Reward',
          type: 'DIGITAL',
          cost_cents: 100,
        },
      });
      rewardIds.push(reward.id);
      // donor_name lives on Donation (self-reported at checkout), not on
      // Donor — the claims list joins to the donor's most recent donation.
      await prisma.donation.create({
        data: {
          external_id: `ext-${crypto.randomUUID()}`,
          donor_id: donor.id,
          amount_cents: 500,
          donor_name: 'Jane Donor',
        },
      });
      const claim = await prisma.rewardClaim.create({
        data: { donor_id: donor.id, reward_id: reward.id, status: 'PENDING' },
      });

      const listRes = await request(createApp())
        .get('/api/moderator/claims')
        .set('Authorization', `Bearer ${token}`);
      expect(listRes.status).toBe(200);
      const found = listRes.body.find((c: { id: string }) => c.id === claim.id);
      expect(found).toBeTruthy();
      expect(found.donor_name).toBe('Jane Donor');
      expect(found.reward.title).toBe('Mod Claim Reward');
      // Never expose the donor object itself (id/email) — only the flat,
      // human-readable donor_name field.
      expect(found.donor).toBeUndefined();

      // The moderator status-toggle endpoint was removed — fulfillment is not
      // moderator-managed. The admin side retains its own PATCH /claims/:id
      // (unaffected, different router).
      const patchRes = await request(createApp())
        .patch(`/api/moderator/claims/${claim.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ status: 'FULFILLED' });
      expect(patchRes.status).toBe(404);
    });

    it('falls back to null donor_name (never a raw donor id) when the donor has no donation on record', async () => {
      const { token, donor } = await makeModerator();
      donorIds.push(donor.id);
      const reward = await prisma.reward.create({
        data: {
          event_id: DEFAULT_EVENT_ID,
          title: 'No-donation Claim Reward',
          type: 'DIGITAL',
          cost_cents: 100,
        },
      });
      rewardIds.push(reward.id);
      const claim = await prisma.rewardClaim.create({
        data: { donor_id: donor.id, reward_id: reward.id, status: 'PENDING' },
      });

      const listRes = await request(createApp())
        .get('/api/moderator/claims')
        .set('Authorization', `Bearer ${token}`);
      const found = listRes.body.find((c: { id: string }) => c.id === claim.id);
      expect(found.donor_name).toBeNull();
      // No nested donor object (id/email) is ever exposed — just the flat,
      // human-readable (here, absent) donor_name field.
      expect(found.donor).toBeUndefined();
    });
  });

  describe('uploads', () => {
    it('rejects a request with no file', async () => {
      const { token, donor } = await makeModerator();
      donorIds.push(donor.id);

      const res = await request(createApp())
        .post('/api/moderator/uploads')
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(400);
    });
  });
});
