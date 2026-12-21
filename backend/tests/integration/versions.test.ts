import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { registerUser, type Session } from '../helpers/auth';
import { prisma, resetDb } from '../helpers/db';

const app = createApp();
const as = (s: Session) => ({ Authorization: `Bearer ${s.accessToken}` });
const fixture = (name: string) => readFileSync(join(__dirname, '../fixtures/specs', name), 'utf8');
const petstore = fixture('petstore-3.0.yaml');

describe('API versions', () => {
  let owner: Session;
  let maintainer: Session;
  let viewer: Session;
  let outsider: Session;
  let projectId: string;
  let base: string;

  beforeEach(async () => {
    await resetDb();
    owner = await registerUser(app, 'owner@example.com', 'Owner');
    maintainer = await registerUser(app, 'maint@example.com', 'Maintainer');
    viewer = await registerUser(app, 'viewer@example.com', 'Viewer');
    outsider = await registerUser(app, 'outsider@example.com', 'Outsider');
    const project = await request(app)
      .post('/api/projects')
      .set(as(owner))
      .send({ name: 'Petstore' });
    projectId = project.body.project.id;
    base = `/api/projects/${projectId}/versions`;
    for (const [s, role] of [
      [maintainer, 'MAINTAINER'],
      [viewer, 'VIEWER'],
    ] as const) {
      await request(app)
        .post(`/api/projects/${projectId}/members`)
        .set(as(owner))
        .send({ email: s.user.email, role })
        .expect(201);
    }
  });

  const upload = (s: Session, body: Record<string, unknown>) =>
    request(app).post(base).set(as(s)).send(body);

  it('uploads a YAML spec, stores the raw text and the normalized model, and audits it', async () => {
    const res = await upload(maintainer, { content: petstore, notes: 'Initial import' });
    expect(res.status).toBe(201);
    expect(res.body.version).toMatchObject({
      label: '1.0.0',
      semver: '1.0.0',
      notes: 'Initial import',
      format: 'YAML',
      specVersion: '3.0.3',
      title: 'Petstore',
      apiVersion: '1.0.0',
      endpointCount: 4,
      source: 'UPLOAD',
      createdBy: { id: maintainer.user.id, name: 'Maintainer' },
    });
    expect(res.body.warnings).toEqual([]);

    const stored = await prisma.apiVersion.findUniqueOrThrow({
      where: { id: res.body.version.id },
    });
    expect(stored.rawSpec).toBe(petstore);
    expect(Object.keys((stored.normalized as { operations: object }).operations)).toHaveLength(4);

    const audit = await prisma.auditLog.findFirst({ where: { action: 'version.uploaded' } });
    expect(audit).toMatchObject({
      actorId: maintainer.user.id,
      projectId,
      entityId: res.body.version.id,
    });

    const project = await request(app).get(`/api/projects/${projectId}`).set(as(viewer));
    expect(project.body.project.counts.versions).toBe(1);
    expect(project.body.project.latestVersion.label).toBe('1.0.0');
  });

  it('accepts Swagger 2.0 JSON with a custom label', async () => {
    const res = await upload(owner, {
      content: fixture('petstore-2.0.json'),
      label: 'v0.9-legacy',
    });
    expect(res.status).toBe(201);
    expect(res.body.version).toMatchObject({
      label: 'v0.9-legacy',
      semver: null,
      format: 'JSON',
      specVersion: '2.0',
      endpointCount: 1,
    });
  });

  it('returns validation issues as a 422 and stores nothing', async () => {
    const bad = JSON.stringify({ openapi: '3.0.3', info: { title: 'x' }, paths: {} });
    const res = await upload(maintainer, { content: bad });
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({
      code: 'INVALID_SPEC',
      details: { issues: [{ path: '/info', message: 'missing required property "version"' }] },
    });

    const syntax = await upload(maintainer, {
      content: 'openapi: 3.0.0\ninfo:\n  title: x\n   version: 1',
    });
    expect(syntax.status).toBe(422);
    expect(syntax.body.error.details.issues[0].line).toBe(4);
    expect(await prisma.apiVersion.count()).toBe(0);
  });

  it('rejects an identical spec (even reformatted) and duplicate labels', async () => {
    await upload(maintainer, { content: petstore }).expect(201);

    // Same document as JSON: different text, same content.
    const asJson = JSON.stringify((await import('js-yaml')).load(petstore));
    const dup = await upload(maintainer, { content: asJson, label: 'again' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('DUPLICATE_SPEC');

    const changed = petstore.replace('version: 1.0.0', 'version: 1.1.0');
    const label = await upload(maintainer, { content: changed, label: '1.0.0' });
    expect(label.status).toBe(409);
    expect(label.body.error.code).toBe('LABEL_TAKEN');
  });

  it('suggests the next free label when info.version is already used', async () => {
    await upload(maintainer, { content: petstore }).expect(201);
    const changed = petstore.replace('summary: List pets', 'summary: List all pets');
    const dry = await request(app)
      .post(`${base}/validate`)
      .set(as(maintainer))
      .send({ content: changed });
    expect(dry.status).toBe(200);
    expect(dry.body.summary).toMatchObject({
      suggestedLabel: 'v2',
      endpointCount: 4,
      duplicateOf: null,
      title: 'Petstore',
    });

    const dupe = await request(app)
      .post(`${base}/validate`)
      .set(as(maintainer))
      .send({ content: petstore });
    expect(dupe.body.summary.duplicateOf).toMatchObject({ label: '1.0.0' });

    const created = await upload(maintainer, { content: changed });
    expect(created.body.version.label).toBe('v2');
  });

  it('lists versions newest first and serves detail, raw and normalized views', async () => {
    const first = (await upload(maintainer, { content: petstore }).expect(201)).body.version;
    const second = (
      await upload(maintainer, { content: fixture('users-3.1.yaml'), label: '2.0.0' }).expect(201)
    ).body.version;

    const list = await request(app).get(base).set(as(viewer));
    expect(list.body.data.map((v: { label: string }) => v.label)).toEqual(['2.0.0', '1.0.0']);
    expect(list.body.data[0]).not.toHaveProperty('rawSpec');

    const detail = await request(app).get(`${base}/${first.id}`).set(as(viewer));
    expect(detail.status).toBe(200);
    expect(detail.body.version).not.toHaveProperty('rawSpec');
    expect(detail.body.version.operations).toContainEqual(
      expect.objectContaining({
        key: 'GET /pets/{}',
        path: '/pets/{petId}',
        authenticated: false,
        responseCodes: ['200', '4XX'],
      }),
    );
    expect(detail.body.version.securitySchemes).toEqual([
      { name: 'bearerAuth', type: 'http', scheme: 'bearer' },
      { name: 'oauth', type: 'oauth2', scheme: null },
    ]);

    const raw = await request(app).get(`${base}/${first.id}/raw?download=1`).set(as(viewer));
    expect(raw.status).toBe(200);
    expect(raw.headers['content-type']).toMatch(/yaml/);
    expect(raw.headers['content-disposition']).toBe('attachment; filename=petstore-1.0.0.yaml');
    expect(raw.text).toBe(petstore);

    const normalized = await request(app).get(`${base}/${second.id}/normalized`).set(as(viewer));
    expect(normalized.body.normalized).toMatchObject({ specVersion: '3.1.0', title: 'Users' });
  });

  it('lets maintainers relabel and delete versions', async () => {
    const v = (await upload(maintainer, { content: petstore }).expect(201)).body.version;
    const renamed = await request(app)
      .patch(`${base}/${v.id}`)
      .set(as(maintainer))
      .send({ label: 'v1.0.1', notes: '' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.version).toMatchObject({ label: 'v1.0.1', semver: '1.0.1', notes: null });

    await request(app).delete(`${base}/${v.id}`).set(as(maintainer)).expect(204);
    expect(await prisma.apiVersion.count()).toBe(0);
    expect(
      await prisma.auditLog.count({
        where: { action: { in: ['version.updated', 'version.deleted'] } },
      }),
    ).toBe(2);
  });

  it('enforces project roles', async () => {
    await upload(viewer, { content: petstore }).expect(403);
    await request(app)
      .post(`${base}/validate`)
      .set(as(viewer))
      .send({ content: petstore })
      .expect(403);
    await request(app).get(base).set(as(outsider)).expect(404);

    const v = (await upload(owner, { content: petstore }).expect(201)).body.version;
    await request(app).get(`${base}/${v.id}/raw`).set(as(outsider)).expect(404);
    await request(app).patch(`${base}/${v.id}`).set(as(viewer)).send({ label: 'x' }).expect(403);
    await request(app).delete(`${base}/${v.id}`).set(as(viewer)).expect(403);

    // A version id from another project is not reachable through this one.
    const other = (
      await request(app).post('/api/projects').set(as(outsider)).send({ name: 'Other' })
    ).body.project;
    await request(app)
      .get(`/api/projects/${other.id}/versions/${v.id}`)
      .set(as(outsider))
      .expect(404);
  });

  it('blocks uploads, edits and deletes while the project is archived', async () => {
    const v = (await upload(maintainer, { content: petstore }).expect(201)).body.version;
    await request(app).post(`/api/projects/${projectId}/archive`).set(as(owner)).expect(200);

    const changed = petstore.replace('version: 1.0.0', 'version: 1.1.0');
    expect((await upload(maintainer, { content: changed })).status).toBe(409);
    await request(app)
      .patch(`${base}/${v.id}`)
      .set(as(maintainer))
      .send({ label: 'x' })
      .expect(409);
    await request(app).delete(`${base}/${v.id}`).set(as(maintainer)).expect(409);
    // Reading still works.
    await request(app).get(`${base}/${v.id}`).set(as(viewer)).expect(200);
  });
});
