import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import crypto from 'crypto';
import { publicMessage } from '../../lib/httpError.js';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import { createTestChannel } from '../helpers/fixtures.js';
import pledgeRouter from '../../routes/pledge.js';

const prisma = createDatabaseClient();
const app = express();
app.use(express.json());
app.use('/api/pledge', pledgeRouter);

describe('unexpected errors', () => {
  let log: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    log = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(() => prisma.$disconnect());

  it('do not reach the client as library text', async () => {
    const channel = await createTestChannel(prisma);
    // An object where an id belongs makes Prisma throw a validation error.
    const res = await request(app)
      .post('/api/pledge')
      .send({
        draft_id: crypto.randomUUID(),
        pledge_amount_cents: 1000,
        channel_id: channel.id,
        items: [{ kind: 'POLL_VOTE', target_id: 'x', poll_id: { nope: 1 }, amount_cents: 500 }],
      });
    expect(JSON.stringify(res.body)).not.toMatch(/prisma|invocation|Argument/i);
    expect(res.body).toEqual({ error: 'Internal server error' });
    expect(log).toHaveBeenCalled();
    await prisma.channel.delete({ where: { id: channel.id } });
  });

  it('keep the text of an error that carries a status', () => {
    expect(publicMessage(Object.assign(new Error('Sold out'), { status: 409 }), 'x')).toBe(
      'Sold out',
    );
    expect(publicMessage(new Error('secret detail'), 'Try again.')).toBe('Try again.');
  });
});
