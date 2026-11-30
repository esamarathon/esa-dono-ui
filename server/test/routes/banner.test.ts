import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('../../lib/prisma.js', () => ({
  default: {
    broadcast: {
      findFirst: vi.fn(),
    },
  },
}));

import prisma from '../../lib/prisma.js';
import bannerRouter from '../../routes/banner.js';

function createApp() {
  const app = express();
  app.use('/api/banner', bannerRouter);
  return app;
}

describe('GET /api/banner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the all-null shape when no banner row exists', async () => {
    vi.mocked(prisma.broadcast.findFirst).mockResolvedValue(null as never);

    const res = await request(createApp()).get('/api/banner');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: null, message: null, level: null, updated_at: null });
  });

  it('returns the all-null shape when the banner is inactive', async () => {
    vi.mocked(prisma.broadcast.findFirst).mockResolvedValue({
      id: '1',
      message: 'hidden',
      level: 'CRITICAL',
      is_active: false,
      updated_by: 'admin',
      updated_at: '2026-01-02T03:04:05.000Z',
    } as never);

    const res = await request(createApp()).get('/api/banner');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: null, message: null, level: null, updated_at: null });
  });

  it('returns the message with a null level for backward-compatible banners', async () => {
    vi.mocked(prisma.broadcast.findFirst).mockResolvedValue({
      id: '1',
      message: 'hello',
      level: null,
      is_active: true,
      updated_by: 'mod@example.com',
      updated_at: '2026-01-02T03:04:05.000Z',
    } as never);

    const res = await request(createApp()).get('/api/banner');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: '1',
      message: 'hello',
      level: null,
      updated_at: '2026-01-02T03:04:05.000Z',
    });
  });

  it('returns the message, level and updated_at for an active banner with a severity', async () => {
    vi.mocked(prisma.broadcast.findFirst).mockResolvedValue({
      id: '1',
      message: 'server maintenance soon',
      level: 'WARNING',
      is_active: true,
      updated_by: 'admin',
      updated_at: '2026-01-02T03:04:05.000Z',
    } as never);

    const res = await request(createApp()).get('/api/banner');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: '1',
      message: 'server maintenance soon',
      level: 'WARNING',
      updated_at: '2026-01-02T03:04:05.000Z',
    });
  });

  it('never exposes updated_by or is_active', async () => {
    vi.mocked(prisma.broadcast.findFirst).mockResolvedValue({
      id: '1',
      message: 'hello',
      level: 'INFO',
      is_active: true,
      updated_by: 'mod@example.com',
      updated_at: '2026-01-02T03:04:05.000Z',
    } as never);

    const res = await request(createApp()).get('/api/banner');

    expect(Object.keys(res.body).sort()).toEqual(['id', 'level', 'message', 'updated_at']);
    expect(res.body).not.toHaveProperty('updated_by');
    expect(res.body).not.toHaveProperty('is_active');
  });

  it('returns 500 when the lookup fails', async () => {
    vi.mocked(prisma.broadcast.findFirst).mockRejectedValue(new Error('DB error'));

    const res = await request(createApp()).get('/api/banner');

    expect(res.status).toBe(500);
    expect(res.body.error).toBe('Failed to fetch banner');
  });
});
