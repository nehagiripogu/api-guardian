import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../src/app';

// A plain function rather than vi.fn(): vitest tracks the settled result of spies,
// which surfaces an intentionally rejected promise as a test failure.
const db = vi.hoisted(() => ({ healthy: true }));
vi.mock('../../src/lib/prisma', () => ({
  prisma: {
    $queryRaw: () =>
      db.healthy ? Promise.resolve([{ 1: 1 }]) : Promise.reject(new Error('connect ECONNREFUSED')),
  },
}));

describe('app shell', () => {
  beforeEach(() => {
    db.healthy = true;
  });

  it('reports healthy when the database answers', async () => {
    const res = await request(createApp()).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'up' });
  });

  it('reports degraded with 503 when the database is unreachable', async () => {
    db.healthy = false;
    const res = await request(createApp()).get('/api/health');
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ status: 'degraded', db: 'down' });
  });

  it('returns a JSON 404 for unknown routes', async () => {
    const res = await request(createApp()).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('sets security headers', async () => {
    const res = await request(createApp()).get('/api/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});
