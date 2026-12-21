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

/** Supertest buffers unknown content types only when told to. */
const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

describe('comparison reports', () => {
  let owner: Session;
  let viewer: Session;
  let outsider: Session;
  let projectId: string;
  let v1: string;
  let v2: string;
  const url = () => `/api/projects/${projectId}/compare/report`;

  beforeEach(async () => {
    await resetDb();
    owner = await registerUser(app, 'owner@example.com', 'Owner');
    viewer = await registerUser(app, 'viewer@example.com', 'Viewer');
    outsider = await registerUser(app, 'outsider@example.com', 'Outsider');
    projectId = (
      await request(app).post('/api/projects').set(as(owner)).send({ name: 'Orders API' })
    ).body.project.id;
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
    await request(app)
      .post(`/api/projects/${projectId}/consumers`)
      .set(as(owner))
      .send({ name: 'Mobile app', dependencies: [{ method: 'GET', pathPattern: '/orders/{id}' }] })
      .expect(201);
  });

  it('exports JSON matching the comparison, with impact and the migration guide', async () => {
    const compare = (
      await request(app)
        .get(`/api/projects/${projectId}/compare`)
        .query({ base: v1, target: v2 })
        .set(as(viewer))
        .expect(200)
    ).body;
    const res = await request(app)
      .get(url())
      .query({ base: v1, target: v2 })
      .set(as(viewer))
      .expect(200);
    expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(res.headers['content-disposition']).toBe(
      'attachment; filename=api-guardian_orders-api_1.0.0-to-2.0.0.json',
    );
    const report = JSON.parse(res.text);
    expect(report).toMatchObject({
      reportFormat: '1',
      project: { name: 'Orders API', slug: 'orders-api' },
      base: { label: '1.0.0' },
      target: { label: '2.0.0' },
      verdict: 'BREAKING',
      score: compare.score,
      scoreBreakdown: compare.scoreBreakdown,
      impact: { consumersTotal: 1, affected: [{ name: 'Mobile app' }] },
      url: `http://localhost:5173/projects/${projectId}/compare?base=${v1}&target=${v2}`,
    });
    expect(report.changes.map((c: { message: string }) => c.message)).toEqual(
      compare.changes.map((c: { message: string }) => c.message),
    );
    expect(report.migrationGuide.required.length).toBeGreaterThan(0);

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'report.exported' } });
    expect(audit).toMatchObject({
      actorId: viewer.user.id,
      projectId,
      metadata: { format: 'json', base: '1.0.0', target: '2.0.0' },
    });
  });

  it('exports CSV and PDF', async () => {
    const csv = await request(app)
      .get(url())
      .query({ base: v1, target: v2, format: 'csv' })
      .set(as(viewer))
      .expect(200);
    expect(csv.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(csv.headers['content-disposition']).toContain('orders-api_1.0.0-to-2.0.0.csv');
    expect(csv.text.split('\r\n')[0]).toBe(
      '\uFEFF#,Classification,Severity,Points,Method,Path,Location,Rule,Change,Why it matters,What to do,Before,After',
    );

    const pdf = await request(app)
      .get(url())
      .query({ base: v1, target: v2, format: 'pdf' })
      .set(as(viewer))
      .buffer(true)
      .parse(binary)
      .expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['content-disposition']).toContain('orders-api_1.0.0-to-2.0.0.pdf');
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    expect((pdf.body as Buffer).length).toBeGreaterThan(5000);
  });

  it('validates the request and hides projects from non-members', async () => {
    const bad = await request(app)
      .get(url())
      .query({ base: v1, target: v2, format: 'xlsx' })
      .set(as(viewer))
      .expect(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    await request(app).get(url()).query({ base: v1, target: v1 }).set(as(viewer)).expect(400);
    await request(app).get(url()).query({ base: v1, target: v2 }).set(as(outsider)).expect(404);
    await request(app).get(url()).query({ base: v1, target: v2 }).expect(401);
  });

  it('works for archived projects without storing anything', async () => {
    await prisma.comparison.deleteMany();
    await request(app).post(`/api/projects/${projectId}/archive`).set(as(owner)).expect(200);
    const res = await request(app)
      .get(url())
      .query({ base: v2, target: v1, format: 'csv' })
      .set(as(viewer))
      .expect(200);
    expect(res.text.split('\r\n').length).toBeGreaterThan(10);
    expect(await prisma.comparison.count()).toBe(0);
  });
});
