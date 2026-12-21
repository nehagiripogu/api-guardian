import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { registerUser, type Session } from '../helpers/auth';
import { prisma, resetDb } from '../helpers/db';

const app = createApp();
const as = (s: Session) => ({ Authorization: `Bearer ${s.accessToken}` });
const fixture = (name: string) => readFileSync(join(__dirname, '../fixtures/diff', name), 'utf8');

describe('compare versions', () => {
  let owner: Session;
  let viewer: Session;
  let outsider: Session;
  let projectId: string;
  let v1: string;
  let v2: string;
  const url = () => `/api/projects/${projectId}/compare`;

  beforeEach(async () => {
    await resetDb();
    owner = await registerUser(app, 'owner@example.com', 'Owner');
    viewer = await registerUser(app, 'viewer@example.com', 'Viewer');
    outsider = await registerUser(app, 'outsider@example.com', 'Outsider');
    projectId = (await request(app).post('/api/projects').set(as(owner)).send({ name: 'Orders' }))
      .body.project.id;
    await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set(as(owner))
      .send({ email: viewer.user.email, role: 'VIEWER' })
      .expect(201);
    const upload = async (file: string) =>
      (
        await request(app)
          .post(`/api/projects/${projectId}/versions`)
          .set(as(owner))
          .send({ content: fixture(file) })
          .expect(201)
      ).body.version.id as string;
    v1 = await upload('orders-v1.yaml');
    v2 = await upload('orders-v2.yaml');
  });

  it('diffs two stored versions and summarizes the result', async () => {
    const res = await request(app).get(url()).query({ base: v1, target: v2 }).set(as(viewer));
    expect(res.status).toBe(200);
    expect(res.body.base).toMatchObject({ id: v1, label: '1.0.0', title: 'Orders API' });
    expect(res.body.target).toMatchObject({ id: v2, label: '2.0.0' });
    expect(res.body.base).not.toHaveProperty('normalized');
    expect(res.body.engineVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(res.body.summary).toEqual({
      total: 22,
      apiWide: 2,
      operationsAdded: 1,
      operationsRemoved: 1,
      operationsChanged: 4,
      breaking: 8,
      potentiallyBreaking: 8,
      nonBreaking: 5,
      documentation: 1,
      maxSeverity: 'CRITICAL',
      bySeverity: { CRITICAL: 7, HIGH: 0, MEDIUM: 8, LOW: 1, INFO: 6 },
    });
    expect(res.body.rulesVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(res.body.changes[0]).toMatchObject({
      ruleId: 'server.added',
      operation: null,
      location: 'servers',
      classification: 'NON_BREAKING',
      severity: 'INFO',
    });
    expect(res.body.changes).toContainEqual(
      expect.objectContaining({
        ruleId: 'request.schema.property.added.required',
        operation: { key: 'POST /orders', method: 'POST', path: '/orders' },
        message: 'Required property "currency" added',
        classification: 'BREAKING',
        severity: 'CRITICAL',
        explanation: 'Requests without the field "currency" in the request body will be rejected.',
      }),
    );
  });

  it('works in reverse and stores nothing', async () => {
    const res = await request(app).get(url()).query({ base: v2, target: v1 }).set(as(viewer));
    expect(res.status).toBe(200);
    const ids = res.body.changes.map((c: { ruleId: string }) => c.ruleId);
    expect(ids).toContain('request.schema.property.removed'); // currency no longer accepted
    expect(ids).toContain('parameter.removed'); // customerId
    // Going back, dropping a field clients send is only potentially breaking.
    expect(
      res.body.changes.find(
        (c: { ruleId: string }) => c.ruleId === 'request.schema.property.removed',
      ).classification,
    ).toBe('POTENTIALLY_BREAKING');
    expect(await prisma.comparison.count()).toBe(0);
  });

  it('validates the version pair', async () => {
    const same = await request(app).get(url()).query({ base: v1, target: v1 }).set(as(viewer));
    expect(same.status).toBe(400);
    expect(same.body.error.code).toBe('VALIDATION_ERROR');
    await request(app).get(url()).query({ base: v1 }).set(as(viewer)).expect(400);
    await request(app).get(url()).query({ base: v1, target: 'nope' }).set(as(viewer)).expect(404);

    // A version from another project can't be pulled in.
    const other = (
      await request(app).post('/api/projects').set(as(outsider)).send({ name: 'Other' })
    ).body.project.id;
    const foreign = (
      await request(app)
        .post(`/api/projects/${other}/versions`)
        .set(as(outsider))
        .send({ content: fixture('orders-v1.yaml') })
        .expect(201)
    ).body.version.id;
    await request(app).get(url()).query({ base: v1, target: foreign }).set(as(viewer)).expect(404);
  });

  it('is only available to project members', async () => {
    await request(app).get(url()).query({ base: v1, target: v2 }).set(as(outsider)).expect(404);
    await request(app).get(url()).query({ base: v1, target: v2 }).expect(401);
  });
});
