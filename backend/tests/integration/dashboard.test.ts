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
/** v2 with only its version number changed: a compatible release. */
const v21 = () => fixture('orders-v2.yaml').replace('version: 2.0.0', 'version: 2.1.0');

describe('dashboards and change history', () => {
  let owner: Session;
  let outsider: Session;
  let projectId: string;
  let ids: string[];

  beforeEach(async () => {
    await resetDb();
    owner = await registerUser(app, 'owner@example.com', 'Owner'); // first user: platform admin
    outsider = await registerUser(app, 'outsider@example.com', 'Outsider');
    projectId = (await request(app).post('/api/projects').set(as(owner)).send({ name: 'Orders' }))
      .body.project.id;
    ids = [];
    for (const content of [fixture('orders-v1.yaml'), fixture('orders-v2.yaml'), v21()]) {
      const res = await request(app)
        .post(`/api/projects/${projectId}/versions`)
        .set(as(owner))
        .send({ content })
        .expect(201);
      ids.push(res.body.version.id);
    }
  });

  it('builds the project dashboard from the upload history', async () => {
    const res = await request(app)
      .get(`/api/projects/${projectId}/dashboard`)
      .set(as(owner))
      .expect(200);
    expect(res.body.totals).toEqual({
      versions: 3,
      consumers: 0,
      comparisons: 2,
      changes:
        res.body.distribution.byClassification.BREAKING +
        res.body.distribution.byClassification.POTENTIALLY_BREAKING +
        res.body.distribution.byClassification.NON_BREAKING +
        res.body.distribution.byClassification.DOCUMENTATION,
      breakingReleases: 1,
      averageScore: 50,
      latestScore: 100,
    });
    expect(res.body.timeline.map((t: { version: { label: string } }) => t.version.label)).toEqual([
      '1.0.0',
      '2.0.0',
      '2.1.0',
    ]);
    expect(res.body.timeline[0].comparison).toBeNull();
    expect(res.body.timeline[1]).toMatchObject({
      previous: { label: '1.0.0' },
      comparison: { score: 0, breaking: 8, potentiallyBreaking: 8, maxSeverity: 'CRITICAL' },
    });
    expect(res.body.timeline[2].comparison).toMatchObject({ score: 100, breaking: 0 });
    expect(res.body.distribution.byClassification.BREAKING).toBe(8);
    expect(res.body.distribution.bySeverity.CRITICAL).toBe(7);

    await request(app).get(`/api/projects/${projectId}/dashboard`).set(as(outsider)).expect(404);
  });

  it('lists, filters and pages changes across versions, newest first', async () => {
    const url = `/api/projects/${projectId}/changes`;
    const all = await request(app).get(url).set(as(owner)).expect(200);
    expect(all.body.versions.map((v: { label: string }) => v.label)).toEqual(['2.1.0', '2.0.0']);
    // 2.1.0 only bumps info.version, which is not a change, so every row comes from 2.0.0.
    expect(all.body.total).toBe(22);
    expect(
      new Set(all.body.data.map((c: { version: { label: string } }) => c.version.label)),
    ).toEqual(new Set(['2.0.0']));

    const breaking = await request(app)
      .get(url)
      .query({ classification: 'BREAKING', severity: 'CRITICAL,HIGH' })
      .set(as(owner))
      .expect(200);
    expect(breaking.body.total).toBe(7);
    expect(
      breaking.body.data.every(
        (c: { classification: string; severity: string; previous: { label: string } }) =>
          c.classification === 'BREAKING' &&
          c.severity === 'CRITICAL' &&
          c.previous.label === '1.0.0',
      ),
    ).toBe(true);
    // Facets ignore their own filter: all classifications at CRITICAL/HIGH, all severities of BREAKING.
    expect(breaking.body.facets.byClassification.BREAKING).toBe(7);
    expect(breaking.body.facets.bySeverity).toMatchObject({ CRITICAL: 7, MEDIUM: 1 });

    const text = await request(app).get(url).query({ q: 'currency' }).set(as(owner)).expect(200);
    expect(text.body.total).toBeGreaterThan(0);
    expect(
      text.body.data.every((c: { message: string; location: string }) =>
        /currency/i.test(c.message + c.location),
      ),
    ).toBe(true);

    const paged = await request(app)
      .get(url)
      .query({ version: ids[1], pageSize: 5, page: 2 })
      .set(as(owner))
      .expect(200);
    expect(paged.body).toMatchObject({ page: 2, pageSize: 5, total: 22 });
    expect(paged.body.data).toHaveLength(5);
    expect(paged.body.data[0].position).toBe(5);

    await request(app).get(url).query({ severity: 'SEVERE' }).set(as(owner)).expect(400);
    await request(app).get(url).set(as(outsider)).expect(404);
  });

  it('summarises the projects a user can see on the global dashboard', async () => {
    const other = (
      await request(app).post('/api/projects').set(as(outsider)).send({ name: 'Billing' })
    ).body.project.id;
    await request(app)
      .post(`/api/projects/${projectId}/consumers`)
      .set(as(owner))
      .send({ name: 'Mobile', dependencies: [{ method: 'GET', pathPattern: '/orders' }] })
      .expect(201);

    const mine = await request(app).get('/api/dashboard').set(as(outsider)).expect(200);
    expect(mine.body.totals).toEqual({ projects: 1, versions: 0, consumers: 0, atRisk: 0 });
    expect(mine.body.projects[0]).toMatchObject({ id: other, latest: null, latestVersion: null });
    expect(mine.body.recentUploads).toEqual([]);

    // The owner is the platform admin and sees every active project.
    const res = await request(app).get('/api/dashboard').set(as(owner)).expect(200);
    expect(res.body.totals).toEqual({ projects: 2, versions: 3, consumers: 1, atRisk: 0 });
    const orders = res.body.projects.find((p: { id: string }) => p.id === projectId);
    expect(orders).toMatchObject({
      latestVersion: { label: '2.1.0' },
      previousVersion: { label: '2.0.0' },
      latest: { score: 100, breaking: 0 },
    });
    expect(
      res.body.recentUploads.map((u: { label: string; score: number | null }) => [
        u.label,
        u.score,
      ]),
    ).toEqual([
      ['2.1.0', 100],
      ['2.0.0', 0],
      ['1.0.0', null],
    ]);
    expect(res.body.recentUploads[1]).toMatchObject({
      breaking: 8,
      previous: { label: '1.0.0' },
      project: { name: 'Orders' },
    });

    // Archived projects drop out.
    await request(app).post(`/api/projects/${projectId}/archive`).set(as(owner)).expect(200);
    expect((await request(app).get('/api/dashboard').set(as(owner))).body.totals.projects).toBe(1);
  });

  it('recomputes outdated history without storing it when the project is archived', async () => {
    await prisma.comparison.updateMany({ data: { rulesVersion: '0.0.0' } });
    await request(app).post(`/api/projects/${projectId}/archive`).set(as(owner)).expect(200);
    const res = await request(app)
      .get(`/api/projects/${projectId}/dashboard`)
      .set(as(owner))
      .expect(200);
    expect(res.body.timeline[1].comparison).toMatchObject({ comparisonId: null, score: 0 });
    expect(await prisma.comparison.count({ where: { rulesVersion: '0.0.0' } })).toBe(2);
  });
});
