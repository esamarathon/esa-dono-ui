import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import crypto from 'crypto';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import adminRouter from '../../routes/admin.js';
import moderatorRouter from '../../routes/moderator.js';
import { WEBHOOK_MESSAGE_TYPES } from '@dono/shared';

/**
 * Milestones (#499, ADR-0014 Decision 9): admin setup — create, edit, deactivate and
 * hard delete until the Event ends; read-only after. Moderators get only the edit/
 * deactivate route (#536), same body semantics, for Kollekt's Activate/Deactivate
 * control.
 */

const prisma = createDatabaseClient();
const AUTH = { Authorization: 'Bearer key_admin_test-admin-key' };
const rand = () => crypto.randomUUID().replace(/-/g, '').slice(0, 8);

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/admin', adminRouter);
  app.use('/api/moderator', moderatorRouter);
  return app;
}
const admin = () => request(createApp());

describe('Admin milestones (#499)', () => {
  const eventIds: string[] = [];
  const donorIds: string[] = [];
  const destinationIds: string[] = [];
  let eventId = '';
  let channelId = '';

  async function makeEvent(data: { ended_at?: Date } = {}) {
    const event = await prisma.event.create({
      data: { name: `Milestones ${rand()}`, slug: `milestones-${rand()}`, ...data },
    });
    eventIds.push(event.id);
    return event;
  }

  beforeAll(async () => {
    process.env.ADMIN_API_KEY = 'test-admin-key';
    eventId = (await makeEvent()).id;
    channelId = (
      await prisma.channel.create({
        data: { name: `Milestones ${rand()}`, slug: `milestones-ch-${rand()}`, event_id: eventId },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.milestone.deleteMany({ where: { event_id: { in: eventIds } } });
    await prisma.channel.deleteMany({ where: { event_id: { in: eventIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.donor.deleteMany({ where: { id: { in: donorIds } } });
    await prisma.webhookDelivery.deleteMany({ where: { destination_id: { in: destinationIds } } });
    await prisma.webhookDestinationSeq.deleteMany({
      where: { destination_id: { in: destinationIds } },
    });
    await prisma.webhookDestination.deleteMany({ where: { id: { in: destinationIds } } });
    await prisma.$disconnect();
  });

  it('creates Event and Channel milestones and lists them by amount, then creation', async () => {
    const create = (body: object) =>
      admin().post('/api/admin/milestones').set(AUTH).send(body).expect(200);
    const big = (await create({ title: 'Big', amount_cents: 500000, event_id: eventId })).body;
    const first = (await create({ title: 'First', amount_cents: 100000, event_id: eventId })).body;
    const second = (await create({ title: 'Second', amount_cents: 100000, channel_id: channelId }))
      .body;
    expect(big).toMatchObject({
      title: 'Big',
      amount_cents: 500000,
      is_active: true,
      event_id: eventId,
      channel_id: null,
    });
    expect(second).toMatchObject({ event_id: eventId, channel_id: channelId });

    const listed = (await admin().get('/api/admin/milestones').set(AUTH).expect(200)).body
      .filter((m: { event_id: string }) => m.event_id === eventId)
      .map((m: { id: string }) => m.id);
    expect(listed).toEqual([first.id, second.id, big.id]);
  });

  it('rejects an amount that is not a positive integer, and a Channel of another Event', async () => {
    for (const amount_cents of [0, -100, 12.5, '500', undefined]) {
      await admin()
        .post('/api/admin/milestones')
        .set(AUTH)
        .send({ title: 'Bad', amount_cents, event_id: eventId })
        .expect(400);
    }
    const other = await makeEvent();
    const res = await admin()
      .post('/api/admin/milestones')
      .set(AUTH)
      .send({ title: 'Elsewhere', amount_cents: 100, event_id: other.id, channel_id: channelId })
      .expect(400);
    expect(res.body.error).toMatch(/channel_id/);
    expect(await prisma.milestone.count({ where: { event_id: other.id } })).toBe(0);
  });

  it('edits, deactivates and hard deletes', async () => {
    const { id } = (
      await admin()
        .post('/api/admin/milestones')
        .set(AUTH)
        .send({ title: 'Edit me', amount_cents: 1000, event_id: eventId })
        .expect(200)
    ).body;
    const edited = await admin()
      .put(`/api/admin/milestones/${id}`)
      .set(AUTH)
      .send({ title: 'Edited', amount_cents: 2000, channel_id: channelId })
      .expect(200);
    expect(edited.body).toMatchObject({
      title: 'Edited',
      amount_cents: 2000,
      channel_id: channelId,
    });
    await admin()
      .put(`/api/admin/milestones/${id}`)
      .set(AUTH)
      .send({ amount_cents: 0 })
      .expect(400);
    const other = await makeEvent();
    await admin()
      .put(`/api/admin/milestones/${id}`)
      .set(AUTH)
      .send({ event_id: other.id })
      .expect(400);
    const off = await admin()
      .put(`/api/admin/milestones/${id}`)
      .set(AUTH)
      .send({ is_active: false })
      .expect(200);
    expect(off.body).toMatchObject({ is_active: false, title: 'Edited' });

    await admin().delete(`/api/admin/milestones/${id}`).set(AUTH).expect(200);
    expect(await prisma.milestone.findUnique({ where: { id } })).toBeNull();
    await admin().delete(`/api/admin/milestones/${id}`).set(AUTH).expect(404);
  });

  it('patches only the fields in the body (#549)', async () => {
    const { id } = (
      await admin()
        .post('/api/admin/milestones')
        .set(AUTH)
        .send({ title: 'Patch me', amount_cents: 1000, event_id: eventId })
        .expect(200)
    ).body;
    const patched = await admin()
      .patch(`/api/admin/milestones/${id}`)
      .set(AUTH)
      .send({ is_active: false })
      .expect(200);
    expect(patched.body).toMatchObject({
      is_active: false,
      title: 'Patch me',
      amount_cents: 1000,
    });
    await admin()
      .patch(`/api/admin/milestones/${id}`)
      .set(AUTH)
      .send({ amount_cents: 0 })
      .expect(400);
    await admin().patch(`/api/admin/milestones/${id}`).set(AUTH).send({}).expect(400);
    await admin().patch(`/api/admin/milestones/${id}`).set(AUTH).send({ amount: 5 }).expect(400);
    expect(await prisma.milestone.findUnique({ where: { id } })).toMatchObject({
      is_active: false,
      title: 'Patch me',
      amount_cents: 1000,
    });
    await admin().delete(`/api/admin/milestones/${id}`).set(AUTH).expect(200);
  });

  it('is read-only after the Event ends', async () => {
    const ended = await makeEvent();
    const { id } = (
      await admin()
        .post('/api/admin/milestones')
        .set(AUTH)
        .send({ title: 'Before the end', amount_cents: 1000, event_id: ended.id })
        .expect(200)
    ).body;
    await prisma.event.update({ where: { id: ended.id }, data: { ended_at: new Date() } });

    await admin()
      .post('/api/admin/milestones')
      .set(AUTH)
      .send({ title: 'Too late', amount_cents: 1000, event_id: ended.id })
      .expect(409);
    await admin().put(`/api/admin/milestones/${id}`).set(AUTH).send({ title: 'No' }).expect(409);
    await admin().delete(`/api/admin/milestones/${id}`).set(AUTH).expect(409);
    expect(await prisma.milestone.findUnique({ where: { id } })).toMatchObject({
      title: 'Before the end',
    });
    const listed = (await admin().get('/api/admin/milestones').set(AUTH).expect(200)).body;
    expect(listed.map((m: { id: string }) => m.id)).toContain(id);
  });

  it('exposes only the update to moderators (#536)', async () => {
    const token = crypto.randomBytes(16).toString('hex');
    const moderator = await prisma.donor.create({
      data: {
        email: `mod-${rand()}@example.com`,
        role: 'MODERATOR',
        magic_token: token,
        token_expires_at: new Date(Date.now() + 60_000),
      },
    });
    donorIds.push(moderator.id);
    const auth = { Authorization: `Bearer ${token}` };
    const { id } = (
      await admin()
        .post('/api/admin/milestones')
        .set(AUTH)
        .send({ title: 'Toggle me', amount_cents: 1000, event_id: eventId })
        .expect(200)
    ).body;

    await admin().get('/api/moderator/milestones').set(auth).expect(404);
    await admin()
      .post('/api/moderator/milestones')
      .set(auth)
      .send({ title: 'Mod', amount_cents: 100, event_id: eventId })
      .expect(404);
    await admin().delete(`/api/moderator/milestones/${id}`).set(auth).expect(404);
    await admin().get('/api/admin/milestones').set(auth).expect(403);

    // Same body semantics as the admin route: is_active in the body, undefined
    // fields unchanged.
    const off = await admin()
      .put(`/api/moderator/milestones/${id}`)
      .set(auth)
      .send({ is_active: false })
      .expect(200);
    expect(off.body).toMatchObject({ is_active: false, title: 'Toggle me', amount_cents: 1000 });
    const on = await admin()
      .put(`/api/moderator/milestones/${id}`)
      .set(auth)
      .send({ is_active: true, title: 'Renamed' })
      .expect(200);
    expect(on.body).toMatchObject({ is_active: true, title: 'Renamed', amount_cents: 1000 });
    await admin()
      .put(`/api/moderator/milestones/${id}`)
      .set(auth)
      .send({ amount_cents: 0 })
      .expect(400);

    // The strict partial PATCH (#549) is mounted for moderators too: is_active
    // alone cannot touch the title or amount.
    const patched = await admin()
      .patch(`/api/moderator/milestones/${id}`)
      .set(auth)
      .send({ is_active: false })
      .expect(200);
    expect(patched.body).toMatchObject({ is_active: false, title: 'Renamed', amount_cents: 1000 });
    await admin().patch(`/api/moderator/milestones/${id}`).set(auth).send({ title: 5 }).expect(400);
    await admin().patch(`/api/moderator/milestones/${id}`).set(auth).send({}).expect(400);

    // Read-only after the Event ends, like the admin route.
    const ended = await makeEvent({ ended_at: new Date() });
    const stale = (
      await prisma.milestone.create({
        data: { title: 'Stale', amount_cents: 100, event_id: ended.id },
      })
    ).id;
    await admin()
      .put(`/api/moderator/milestones/${stale}`)
      .set(auth)
      .send({ is_active: false })
      .expect(409);
  });

  it('emits no webhook message, in either payload format (ADR-0014 Decision 9)', async () => {
    expect(WEBHOOK_MESSAGE_TYPES.filter((type) => /milestone/i.test(type))).toEqual([]);
    for (const payload_format of ['NATIVE', 'TILTIFY']) {
      const destination = await prisma.webhookDestination.create({
        data: {
          url: 'http://127.0.0.1:1',
          secret: 's',
          payload_format,
          event_types: JSON.stringify(WEBHOOK_MESSAGE_TYPES),
        },
      });
      destinationIds.push(destination.id);
    }
    const { id } = (
      await admin()
        .post('/api/admin/milestones')
        .set(AUTH)
        .send({ title: 'Quiet', amount_cents: 1000, channel_id: channelId })
        .expect(200)
    ).body;
    await admin()
      .put(`/api/admin/milestones/${id}`)
      .set(AUTH)
      .send({ title: 'Still quiet', is_active: false })
      .expect(200);
    await admin()
      .put(`/api/admin/milestones/${id}`)
      .set(AUTH)
      .send({ is_active: true })
      .expect(200);
    await admin().delete(`/api/admin/milestones/${id}`).set(AUTH).expect(200);
    // Other test files share the database and may emit to these Destinations meanwhile.
    expect(
      await prisma.webhookDelivery.count({
        where: { destination_id: { in: destinationIds }, payload: { contains: id } },
      }),
    ).toBe(0);
  });
});
