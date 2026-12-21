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

  it('works in reverse, storing that direction separately', async () => {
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
    expect(await prisma.comparison.count()).toBe(2);
  });

  it('stores the comparison with the previous version on upload, with its score', async () => {
    const stored = await prisma.comparison.findUniqueOrThrow({
      where: { baseVersionId_targetVersionId: { baseVersionId: v1, targetVersionId: v2 } },
      include: { changes: { orderBy: { position: 'asc' } } },
    });
    expect(stored).toMatchObject({
      projectId,
      score: 0,
      breakingCount: 8,
      potentiallyBreakingCount: 8,
      nonBreakingCount: 5,
      documentationCount: 1,
      totalChanges: 22,
      maxSeverity: 'CRITICAL',
      createdById: owner.user.id,
    });
    expect(stored.changes.map((c) => c.position)).toEqual([...Array(22).keys()]);
    expect(stored.changes[0]).toMatchObject({
      ruleId: 'server.added',
      operationKey: null,
      migration: expect.stringMatching(/^Optional: https:\/\//),
    });

    const res = await request(app)
      .get(url())
      .query({ base: v1, target: v2 })
      .set(as(viewer))
      .expect(200);
    expect(res.body.comparisonId).toBe(stored.id);
    expect(res.body.score).toBe(0);
    expect(res.body.scoreBreakdown).toMatchObject({ totalDeduction: 249.6, clamped: true });
    expect(res.body.scoreBreakdown.lines[0]).toEqual({
      classification: 'BREAKING',
      severity: 'CRITICAL',
      count: 7,
      pointsEach: 30,
      points: 210,
    });
    const removed = res.body.changes.find(
      (c: { ruleId: string }) => c.ruleId === 'operation.removed',
    );
    expect(removed.points).toBe(30);
  });

  it('reads back exactly what a fresh comparison computes', async () => {
    const stored = (await request(app).get(url()).query({ base: v1, target: v2 }).set(as(owner)))
      .body;
    expect(stored.comparisonId).toBeTruthy();

    // Archived projects are read-only, so there the comparison is computed live and not stored.
    await prisma.comparison.deleteMany();
    await request(app).post(`/api/projects/${projectId}/archive`).set(as(owner)).expect(200);
    const live = (await request(app).get(url()).query({ base: v1, target: v2 }).set(as(owner)))
      .body;
    expect(live.comparisonId).toBeNull();
    expect(await prisma.comparison.count()).toBe(0);

    expect(live.changes).toEqual(stored.changes);
    expect(live.summary).toEqual(stored.summary);
    expect(live.scoreBreakdown).toEqual(stored.scoreBreakdown);
  });

  it('recomputes a comparison made by an older rule table', async () => {
    const old = await prisma.comparison.findFirstOrThrow();
    await prisma.comparison.update({
      where: { id: old.id },
      data: { rulesVersion: '0.0.1', score: 99 },
    });
    const res = await request(app)
      .get(url())
      .query({ base: v1, target: v2 })
      .set(as(viewer))
      .expect(200);
    expect(res.body.comparisonId).not.toBe(old.id);
    expect(res.body.score).toBe(0);
    expect(await prisma.comparison.count()).toBe(1);
  });

  it('lists the score history and keeps it linked when a version is deleted', async () => {
    const v3 = (
      await request(app)
        .post(`/api/projects/${projectId}/versions`)
        .set(as(owner))
        .send({
          content: fixture('orders-v2.yaml').replace('title: Orders API', 'title: Orders API v3'),
        })
        .expect(201)
    ).body.version.id;

    const list = async (s: Session) =>
      (await request(app).get(`/api/projects/${projectId}/comparisons`).set(as(s)).expect(200)).body
        .data;
    expect(
      (await list(viewer)).map(
        (c: { base: { id: string }; target: { id: string }; score: number }) => [
          c.base.id,
          c.target.id,
          c.score,
        ],
      ),
    ).toEqual([
      [v2, v3, 100],
      [v1, v2, 0],
    ]);
    expect((await list(viewer))[0]).toMatchObject({
      current: true,
      totalChanges: 1,
      documentationCount: 1,
      maxSeverity: 'INFO',
    });

    await request(app)
      .delete(`/api/projects/${projectId}/versions/${v2}`)
      .set(as(owner))
      .expect(204);
    expect(
      (await list(owner)).map((c: { base: { id: string }; target: { id: string } }) => [
        c.base.id,
        c.target.id,
      ]),
    ).toEqual([[v1, v3]]);

    await request(app).get(`/api/projects/${projectId}/comparisons`).set(as(outsider)).expect(404);
  });

  it('stores a migration for every change and serves the migration guide', async () => {
    const stored = await prisma.change.findMany();
    expect(stored).toHaveLength(22);
    expect(stored.every((c) => c.migration && c.migration.length > 5)).toBe(true);

    const res = await request(app)
      .get(url() + '/guide')
      .query({ base: v1, target: v2 })
      .set(as(viewer))
      .expect(200);
    expect(res.body.guide).toMatchObject({
      base: '1.0.0',
      target: '2.0.0',
      score: 0,
      verdict: 'BREAKING',
    });
    expect(res.body.guide.required.length).toBeGreaterThan(0);

    const md = await request(app)
      .get(url() + '/guide')
      .query({ base: v1, target: v2, format: 'markdown', download: '1' })
      .set(as(viewer))
      .expect(200);
    expect(md.headers['content-type']).toMatch(/^text\/markdown/);
    expect(md.headers['content-disposition']).toBe(
      'attachment; filename=migration-1.0.0-to-2.0.0.md',
    );
    expect(md.text).toMatch(/^# Migration guide: 1\.0\.0 → 2\.0\.0/);

    await request(app)
      .get(url() + '/guide')
      .query({ base: v1, target: v2 })
      .set(as(outsider))
      .expect(404);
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
