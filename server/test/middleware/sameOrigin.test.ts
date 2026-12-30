import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { sameOrigin } from '../../middleware/sameOrigin.js';

const app = express();
app.use(sameOrigin);
app.all('/', (_req, res) => res.json({ ok: true }));

const send = (method: 'get' | 'post', headers: Record<string, string>) => {
  const req = method === 'get' ? request(app).get('/') : request(app).post('/');
  return req.set({ Host: 'donate.example.com', ...headers });
};

describe('sameOrigin', () => {
  it.each([
    ['another subdomain', 'https://evil.example.com'],
    ['an opaque origin', 'null'],
  ])('rejects a change with a session cookie from %s', async (_name, Origin) => {
    expect((await send('post', { Origin, Cookie: 'dono_session=x' })).status).toBe(403);
    expect((await send('post', { Origin, Cookie: 'dono_link=x' })).status).toBe(403);
  });

  it.each([
    ['this host', { Origin: 'https://donate.example.com', Cookie: 'dono_session=x' }],
    ['APP_BASE_URL', { Origin: 'http://localhost:5173', Cookie: 'dono_session=x' }],
    ['a client without Origin', { Cookie: 'dono_session=x' }],
    ['another origin without a cookie', { Origin: 'https://evil.example.com' }],
  ])('allows a change from %s', async (_name, headers) => {
    expect((await send('post', headers)).status).toBe(200);
  });

  it('allows reads from anywhere', async () => {
    const res = await send('get', { Origin: 'https://evil.example.com', Cookie: 'dono_session=x' });
    expect(res.status).toBe(200);
  });
});
