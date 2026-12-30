import { describe, it, expect, vi, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import crypto from 'crypto';

vi.mock('../../services/email.js', () => ({
  sendMagicLink: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../middleware/rateLimit.js', () => ({
  authLimit: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

import authRouter from '../../routes/auth.js';
import { sendMagicLink } from '../../services/email.js';
import { createSession } from '../../services/auth.js';

const prisma = createDatabaseClient();

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  return app;
}

describe('POST /api/auth/request-token', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('rotates the magic token and returns uniform success for an existing donor', async () => {
    const email = `rotate-${Date.now()}-${Math.random()}@example.com`;
    const oldToken = crypto.randomBytes(16).toString('hex');
    const donor = await prisma.donor.create({
      data: {
        email,
        magic_token: oldToken,
        token_expires_at: new Date(Date.now() + 60_000),
      },
    });

    const res = await request(createApp()).post('/api/auth/request-token').send({ email });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true });

    const updated = await prisma.donor.findUnique({ where: { id: donor.id } });
    expect(updated!.magic_token).toBeTruthy();
    expect(updated!.magic_token).not.toBe(oldToken);
    expect(updated!.token_expires_at!.getTime()).toBeGreaterThan(Date.now());

    await prisma.donor.delete({ where: { id: donor.id } });
  });

  it('returns uniform success (and does nothing) for an unknown email', async () => {
    const email = `nobody-${Date.now()}-${Math.random()}@example.com`;

    const res = await request(createApp()).post('/api/auth/request-token').send({ email });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true });
    expect(await prisma.donor.count({ where: { email } })).toBe(0);
  });

  it('does not rotate the token for a frozen donor', async () => {
    const email = `frozen-${Date.now()}-${Math.random()}@example.com`;
    const oldToken = crypto.randomBytes(16).toString('hex');
    const donor = await prisma.donor.create({
      data: {
        email,
        magic_token: oldToken,
        token_expires_at: new Date(Date.now() + 60_000),
        is_frozen: true,
      },
    });

    const res = await request(createApp()).post('/api/auth/request-token').send({ email });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true });

    const updated = await prisma.donor.findUnique({ where: { id: donor.id } });
    expect(updated!.magic_token).toBe(oldToken);

    await prisma.donor.delete({ where: { id: donor.id } });
  });

  it('rejects an invalid email with 400', async () => {
    const res = await request(createApp()).post('/api/auth/request-token').send({ email: 'nope' });
    expect(res.status).toBe(400);
  });
});

describe('GET /api/auth/session', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('answers 200 with authenticated:false when there is no session', async () => {
    const res = await request(createApp()).get('/api/auth/session');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ authenticated: false });
  });

  it('answers 200 with the donor identity for a valid session cookie', async () => {
    const email = `probe-${Date.now()}-${Math.random()}@example.com`;
    const donor = await prisma.donor.create({ data: { email, balance_remaining: 750 } });
    const token = await createSession(donor.id);

    const res = await request(createApp())
      .get('/api/auth/session')
      .set('Cookie', `dono_session=${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      authenticated: true,
      donor: {
        id: donor.id,
        email,
        role: 'USER',
        balance_remaining: 750,
      },
    });

    await prisma.donor.delete({ where: { id: donor.id } });
  });

  it('answers 200 with authenticated:false for an expired session', async () => {
    const email = `stale-${Date.now()}-${Math.random()}@example.com`;
    const donor = await prisma.donor.create({ data: { email } });
    const token = await createSession(donor.id);
    await prisma.donorSession.updateMany({
      where: { donor_id: donor.id },
      data: { expires_at: new Date(Date.now() - 60_000) },
    });

    const res = await request(createApp())
      .get('/api/auth/session')
      .set('Cookie', `dono_session=${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ authenticated: false });

    await prisma.donor.delete({ where: { id: donor.id } });
  });
});

describe('sign-in links and sessions', () => {
  const app = createApp();
  const created: string[] = [];

  async function linkDonor(data: { is_frozen?: boolean; token_expires_at?: Date } = {}) {
    const token = crypto.randomBytes(32).toString('hex');
    const donor = await prisma.donor.create({
      data: {
        email: `link-${crypto.randomUUID()}@example.com`,
        magic_token: token,
        token_expires_at: new Date(Date.now() + 60_000),
        ...data,
      },
    });
    created.push(donor.id);
    return { donor, token };
  }

  /** The `name=value` of a cookie the response sets, or undefined. */
  function cookie(res: request.Response, name: string) {
    return ([] as string[])
      .concat(res.headers['set-cookie'] ?? [])
      .find((c) => c.startsWith(`${name}=`) && !c.startsWith(`${name}=;`))
      ?.split(';')[0];
  }
  const whoami = async (session: string) =>
    (await request(app).get('/api/auth/session').set('Cookie', session)).body.donor?.id;

  afterAll(async () => {
    await prisma.donor.deleteMany({ where: { id: { in: created } } });
    await prisma.$disconnect();
  });

  it('signs in only after the donor confirms the opened link', async () => {
    const { donor, token } = await linkDonor();
    const opened = await request(app).get('/api/auth/magic').query({ token });
    expect(opened.headers.location).toMatch(/\/wallet\?sign_in=1$/);
    expect(cookie(opened, 'dono_session')).toBeUndefined();
    const link = cookie(opened, 'dono_link')!;

    const preview = await request(app).get('/api/auth/link').set('Cookie', link);
    expect(preview.body).toEqual({ email: donor.email });

    const confirmed = await request(app).post('/api/auth/session').set('Cookie', link).send({});
    expect(confirmed.status).toBe(200);
    expect(await whoami(cookie(confirmed, 'dono_session')!)).toBe(donor.id);
  });

  it('keeps an existing session when a link of another account is opened', async () => {
    const { donor } = await linkDonor();
    const other = await linkDonor();
    const session = `dono_session=${await createSession(donor.id)}`;
    const opened = await request(app)
      .get('/api/auth/magic')
      .query({ token: other.token })
      .set('Cookie', session);
    expect(cookie(opened, 'dono_session')).toBeUndefined();
    expect(await whoami(session)).toBe(donor.id);
  });

  it('goes straight to the wallet when the link is of the signed-in account', async () => {
    const { donor, token } = await linkDonor();
    const opened = await request(app)
      .get('/api/auth/magic')
      .query({ token })
      .set('Cookie', `dono_session=${await createSession(donor.id)}`);
    expect(opened.headers.location).toMatch(/\/wallet$/);
  });

  it('a link request does not end a session', async () => {
    const { donor, token } = await linkDonor();
    const session = `dono_session=${await createSession(donor.id)}`;
    await request(app).post('/api/auth/request-token').send({ email: donor.email });
    const after = await prisma.donor.findUniqueOrThrow({ where: { id: donor.id } });
    expect(after.magic_token).not.toBe(token);
    expect(await whoami(session)).toBe(donor.id);
  });

  it('sends one link a minute per address', async () => {
    const { donor } = await linkDonor();
    vi.mocked(sendMagicLink).mockClear();
    for (let i = 0; i < 3; i++) {
      const res = await request(app).post('/api/auth/request-token').send({ email: donor.email });
      expect(res.body).toEqual({ success: true });
    }
    expect(sendMagicLink).toHaveBeenCalledTimes(1);
  });

  it('does not accept a link token as a session cookie', async () => {
    const { token } = await linkDonor();
    expect(await whoami(`dono_session=${token}`)).toBeUndefined();
  });

  it('stores only the hash of a session token', async () => {
    const { donor } = await linkDonor();
    const token = await createSession(donor.id);
    const row = await prisma.donorSession.findFirstOrThrow({ where: { donor_id: donor.id } });
    expect(JSON.stringify(row)).not.toContain(token);
  });

  it('logout ends the session on the server', async () => {
    const { donor } = await linkDonor();
    const session = `dono_session=${await createSession(donor.id)}`;
    const other = `dono_session=${await createSession(donor.id)}`;
    await request(app).post('/api/auth/session/logout').set('Cookie', session);
    expect(await whoami(session)).toBeUndefined();
    expect(await whoami(other)).toBe(donor.id);
  });

  it.each([
    ['link_invalid', undefined],
    ['link_expired', { token_expires_at: new Date(0) }],
    ['account_frozen', { is_frozen: true }],
  ])('redirects with the code %s, not text', async (code, data) => {
    const token = data ? (await linkDonor(data)).token : 'unknown';
    const res = await request(app).get('/api/auth/magic').query({ token });
    expect(res.headers.location).toMatch(new RegExp(`/wallet\\?error=${code}$`));
    expect(cookie(res, 'dono_link')).toBeUndefined();
  });
});
