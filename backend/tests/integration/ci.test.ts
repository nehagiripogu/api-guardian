import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { REPORT_MARKER } from '../../src/engine/report';
import { registerUser, type Session } from '../helpers/auth';
import { prisma, resetDb } from '../helpers/db';

const app = createApp();
const as = (s: Session) => ({ Authorization: `Bearer ${s.accessToken}` });
const key = (k: string) => ({ Authorization: `Bearer ${k}` });
const fixture = (name: string) => readFileSync(join(__dirname, '../fixtures/diff', name), 'utf8');

describe('API keys and the CI check', () => {
  let owner: Session;
  let viewer: Session;
  let projectId: string;
  let apiKey: string;
  const keys = () => `/api/projects/${projectId}/api-keys`;

  beforeEach(async () => {
    await resetDb();
    owner = await registerUser(app, 'owner@example.com', 'Owner');
    viewer = await registerUser(app, 'viewer@example.com', 'Viewer');
    projectId = (await request(app).post('/api/projects').set(as(owner)).send({ name: 'Orders' }))
      .body.project.id;
    await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set(as(owner))
      .send({ email: viewer.user.email, role: 'VIEWER' })
      .expect(201);
    const created = await request(app)
      .post(keys())
      .set(as(owner))
      .send({ name: 'GitHub Actions' })
      .expect(201);
    apiKey = created.body.key;
  });

  it('creates keys shown once, stores only a hash, and revokes them', async () => {
    expect(apiKey).toMatch(/^agk_[\w-]{43}$/);
    const row = await prisma.apiKey.findFirstOrThrow();
    expect(row.keyHash).not.toContain(apiKey);
    expect(row.prefix).toBe(apiKey.slice(0, 12));

    const list = await request(app).get(keys()).set(as(owner)).expect(200);
    expect(JSON.stringify(list.body)).not.toContain(apiKey);
    expect(list.body.data[0]).toMatchObject({
      name: 'GitHub Actions',
      prefix: apiKey.slice(0, 12),
      revokedAt: null,
      lastUsedAt: null,
    });

    await request(app)
      .post('/api/ci/check')
      .set(key(apiKey))
      .send({ content: fixture('orders-v1.yaml') })
      .expect(200);
    expect((await request(app).get(keys()).set(as(owner))).body.data[0].lastUsedAt).not.toBeNull();

    const revoked = await request(app).delete(`${keys()}/${row.id}`).set(as(owner)).expect(200);
    expect(revoked.body.apiKey.revokedAt).not.toBeNull();
    const denied = await request(app)
      .post('/api/ci/check')
      .set(key(apiKey))
      .send({ content: fixture('orders-v1.yaml') })
      .expect(401);
    expect(denied.body.error.code).toBe('INVALID_API_KEY');

    await request(app).get(keys()).set(as(viewer)).expect(403);
    await request(app).post(keys()).set(as(owner)).send({ name: '' }).expect(400);
    expect(
      (await prisma.auditLog.findMany({ where: { action: { startsWith: 'apikey.' } } }))
        .map((a) => a.action)
        .sort(),
    ).toEqual(['apikey.created', 'apikey.revoked']);
  });

  it('rejects requests without a valid key', async () => {
    const res = await request(app).post('/api/ci/check').send({ content: 'x' }).expect(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
    // A user access token is not an API key.
    await request(app).post('/api/ci/check').set(as(owner)).send({ content: 'x' }).expect(401);
    await request(app)
      .post('/api/ci/check')
      .set(key('agk_wrong'))
      .send({ content: 'x' })
      .expect(401);
    await request(app)
      .post('/api/ci/check')
      .set({ 'X-Api-Key': apiKey })
      .send({ content: fixture('orders-v1.yaml') })
      .expect(200);
  });

  it('checks a spec against the latest version without storing it, then uploads it', async () => {
    const first = await request(app)
      .post('/api/ci/check')
      .set(key(apiKey))
      .send({ content: fixture('orders-v1.yaml'), upload: true, sourceRef: 'aaaaaaa1111' })
      .expect(200);
    expect(first.body).toMatchObject({
      verdict: 'NO_BASELINE',
      base: null,
      upload: { status: 'created', version: { label: '1.0.0' } },
    });
    expect(first.body.markdown).toContain('this spec is now the first version');

    await request(app)
      .post(`/api/projects/${projectId}/consumers`)
      .set(as(owner))
      .send({ name: 'Mobile app', dependencies: [{ method: 'GET', pathPattern: '/orders/{id}' }] })
      .expect(201);

    const check = await request(app)
      .post('/api/ci/check')
      .set(key(apiKey))
      .send({ content: fixture('orders-v2.yaml') })
      .expect(200);
    expect(check.body).toMatchObject({
      project: { name: 'Orders' },
      base: { label: '1.0.0' },
      verdict: 'BREAKING',
      score: 0,
      summary: { breaking: 8, potentiallyBreaking: 8 },
      upload: null,
    });
    expect(check.body.changes).toHaveLength(22);
    expect(check.body.changes[0]).toHaveProperty('migration');
    expect(check.body.impact.affected[0]).toMatchObject({ name: 'Mobile app', risk: 'BREAKING' });
    expect(check.body.markdown.startsWith(REPORT_MARKER)).toBe(true);
    expect(check.body.markdown).toContain('## API Guardian: 1.0.0 → 2.0.0');
    expect(check.body.markdown).toContain('| **0/100** | 8 | 8 | 5 | 1 |');
    expect(check.body.markdown).toContain('**Affected consumers (1 of 1):** Mobile app (breaking)');
    expect(check.body.markdown).toContain('### Required changes');
    expect(await prisma.apiVersion.count()).toBe(1);

    const uploaded = await request(app)
      .post('/api/ci/check')
      .set(key(apiKey))
      .send({ content: fixture('orders-v2.yaml'), upload: true, sourceRef: 'bbbbbbb2222' })
      .expect(200);
    expect(uploaded.body.upload).toMatchObject({ status: 'created', version: { label: '2.0.0' } });
    expect(uploaded.body.upload.url).toMatch(/\/compare\?base=/);
    const v2 = await prisma.apiVersion.findFirstOrThrow({ where: { label: '2.0.0' } });
    expect(v2).toMatchObject({ source: 'CI', sourceRef: 'bbbbbbb2222', createdById: null });
    expect(await prisma.comparison.count()).toBe(1);

    // Same content again: reported as a duplicate, not an error, so re-runs of a pipeline pass.
    const again = await request(app)
      .post('/api/ci/check')
      .set(key(apiKey))
      .send({ content: fixture('orders-v2.yaml'), upload: true })
      .expect(200);
    expect(again.body).toMatchObject({
      verdict: 'COMPATIBLE',
      score: 100,
      upload: { status: 'duplicate', version: { label: '2.0.0' } },
    });

    // A label clash on an automatic upload gets the short commit SHA appended.
    const relabel = await request(app)
      .post('/api/ci/check')
      .set(key(apiKey))
      .send({
        content: fixture('orders-v2.yaml').replace('Orders API', 'Orders API (beta)'),
        upload: true,
        label: '2.0.0',
        sourceRef: 'ccccccc3333',
      })
      .expect(200);
    expect(relabel.body.upload.version.label).toBe('2.0.0+ccccccc');

    const audit = await prisma.auditLog.findMany({ where: { action: 'version.uploaded' } });
    expect(audit).toHaveLength(3);
    expect(audit.every((a) => a.actorId === null)).toBe(true);
  });

  it('compares with a named base, reports bad specs, and refuses uploads to archived projects', async () => {
    await request(app)
      .post('/api/ci/check')
      .set(key(apiKey))
      .send({ content: fixture('orders-v1.yaml'), upload: true })
      .expect(200);
    await request(app)
      .post('/api/ci/check')
      .set(key(apiKey))
      .send({ content: fixture('orders-v2.yaml'), upload: true })
      .expect(200);
    const named = await request(app)
      .post('/api/ci/check')
      .set(key(apiKey))
      .send({ content: fixture('orders-v2.yaml'), base: '1.0.0' })
      .expect(200);
    expect(named.body).toMatchObject({ base: { label: '1.0.0' }, verdict: 'BREAKING' });
    await request(app)
      .post('/api/ci/check')
      .set(key(apiKey))
      .send({ content: fixture('orders-v2.yaml'), base: '9.9.9' })
      .expect(404);

    const bad = await request(app)
      .post('/api/ci/check')
      .set(key(apiKey))
      .send({ content: 'openapi: 3.0.0\ninfo: {}' })
      .expect(422);
    expect(bad.body.error.code).toBe('INVALID_SPEC');

    await request(app).post(`/api/projects/${projectId}/archive`).set(as(owner)).expect(200);
    await request(app)
      .post('/api/ci/check')
      .set(key(apiKey))
      .send({ content: fixture('orders-v2.yaml') })
      .expect(200);
    await request(app)
      .post('/api/ci/check')
      .set(key(apiKey))
      .send({
        content: fixture('orders-v2.yaml').replace('version: 2.0.0', 'version: 3.0.0'),
        upload: true,
      })
      .expect(409);
  });
});
