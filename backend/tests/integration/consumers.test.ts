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

describe('consumers and impact', () => {
  let owner: Session;
  let viewer: Session;
  let outsider: Session;
  let projectId: string;
  const base = () => `/api/projects/${projectId}/consumers`;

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
  });

  const upload = async (file: string) =>
    (
      await request(app)
        .post(`/api/projects/${projectId}/versions`)
        .set(as(owner))
        .send({ content: fixture(file) })
        .expect(201)
    ).body.version.id as string;

  it('creates, lists, updates and deletes consumers with their endpoints', async () => {
    await upload('orders-v2.yaml');
    const created = await request(app)
      .post(base())
      .set(as(owner))
      .send({
        name: 'Checkout',
        team: 'Payments',
        contactEmail: 'payments@example.com',
        repositoryUrl: '',
        dependencies: [
          { method: 'post', pathPattern: '/orders' },
          { method: 'POST', pathPattern: '/orders' }, // duplicate, dropped
          { method: '*', pathPattern: '/invoices/**' },
        ],
      })
      .expect(201);
    const consumer = created.body.consumer;
    expect(consumer).toMatchObject({ name: 'Checkout', team: 'Payments', repositoryUrl: null });
    expect(
      consumer.dependencies.map(
        (d: { method: string; pathPattern: string }) => `${d.method} ${d.pathPattern}`,
      ),
    ).toEqual(['* /invoices/**', 'POST /orders']);

    const list = await request(app).get(base()).set(as(viewer)).expect(200);
    expect(list.body.latestVersion).toBe('2.0.0');
    // Each pattern says how many endpoints of the latest version it matches.
    expect(list.body.data[0].dependencies.map((d: { matches: number }) => d.matches)).toEqual([
      0, 1,
    ]);

    const updated = await request(app)
      .put(`${base()}/${consumer.id}`)
      .set(as(owner))
      .send({
        name: 'Checkout web',
        dependencies: [{ method: 'GET', pathPattern: '/orders/{id}' }],
      })
      .expect(200);
    expect(updated.body.consumer).toMatchObject({ name: 'Checkout web', team: null });
    expect(updated.body.consumer.dependencies).toHaveLength(1);

    await request(app).delete(`${base()}/${consumer.id}`).set(as(owner)).expect(204);
    expect(await prisma.consumerDependency.count()).toBe(0);
    const actions = (
      await prisma.auditLog.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' } })
    )
      .map((a) => a.action)
      .filter((a) => a.startsWith('consumer.'));
    expect(actions).toEqual(['consumer.created', 'consumer.updated', 'consumer.deleted']);
  });

  it('validates input and enforces unique names and roles', async () => {
    const bad = await request(app)
      .post(base())
      .set(as(owner))
      .send({
        name: '',
        contactEmail: 'nope',
        dependencies: [{ method: 'FETCH', pathPattern: 'orders?x=1' }],
      })
      .expect(400);
    expect(Object.keys(bad.body.error.details.fieldErrors).sort()).toEqual([
      'contactEmail',
      'dependencies',
      'name',
    ]);
    await request(app)
      .post(base())
      .set(as(owner))
      .send({ name: 'A', dependencies: [{ method: 'GET', pathPattern: '/a/**/b' }] })
      .expect(400);

    await request(app).post(base()).set(as(owner)).send({ name: 'Mobile' }).expect(201);
    const dup = await request(app).post(base()).set(as(owner)).send({ name: 'Mobile' }).expect(409);
    expect(dup.body.error.code).toBe('NAME_TAKEN');
    expect(dup.body.error.details.fieldErrors.name).toBeDefined();

    await request(app).post(base()).set(as(viewer)).send({ name: 'X' }).expect(403);
    await request(app).get(base()).set(as(outsider)).expect(404);

    await request(app).post(`/api/projects/${projectId}/archive`).set(as(owner)).expect(200);
    await request(app).post(base()).set(as(owner)).send({ name: 'Late' }).expect(409);
  });

  it('shows which consumers a comparison affects', async () => {
    const v1 = await upload('orders-v1.yaml');
    const v2 = await upload('orders-v2.yaml');
    const add = (name: string, dependencies: { method: string; pathPattern: string }[]) =>
      request(app).post(base()).set(as(owner)).send({ name, dependencies }).expect(201);
    await add('Mobile app', [{ method: 'GET', pathPattern: '/orders/{id}' }]);
    await add('Billing', [{ method: '*', pathPattern: '/invoices/**' }]);

    const res = await request(app)
      .get(`/api/projects/${projectId}/compare`)
      .query({ base: v1, target: v2 })
      .set(as(viewer))
      .expect(200);
    const { impact, changes } = res.body;
    expect(impact.consumersTotal).toBe(2);
    expect(impact.affected.map((a: { name: string; risk: string }) => [a.name, a.risk])).toEqual([
      ['Mobile app', 'BREAKING'],
      ['Billing', 'POTENTIALLY_BREAKING'],
    ]);
    const mobile = impact.affected[0];
    expect(mobile.endpoints).toEqual(['GET /orders/{orderId}']);
    expect(mobile.changeIndexes.map((i: number) => changes[i].ruleId)).toContain(
      'response.schema.type.changed',
    );
  });
});
