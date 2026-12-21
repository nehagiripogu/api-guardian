import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { slugify } from '../../src/modules/projects/service';
import { registerUser, type Session } from '../helpers/auth';
import { prisma, resetDb } from '../helpers/db';

const app = createApp();
const as = (s: Session) => ({ Authorization: `Bearer ${s.accessToken}` });

async function createProject(s: Session, name = 'Payments API', description?: string) {
  const res = await request(app).post('/api/projects').set(as(s)).send({ name, description });
  expect(res.status).toBe(201);
  return res.body.project as { id: string; slug: string; name: string };
}

describe('projects', () => {
  let admin: Session;
  let alice: Session;
  let bob: Session;
  let carol: Session;

  beforeEach(async () => {
    await resetDb();
    admin = await registerUser(app, 'admin@example.com', 'Platform Admin');
    alice = await registerUser(app, 'alice@example.com', 'Alice');
    bob = await registerUser(app, 'bob@example.com', 'Bob');
    carol = await registerUser(app, 'carol@example.com', 'Carol');
  });

  describe('create and read', () => {
    it('creates a project, makes the creator OWNER and audits it', async () => {
      const res = await request(app)
        .post('/api/projects')
        .set(as(alice))
        .send({ name: 'Payments API', description: 'Card and wallet payments' });
      expect(res.status).toBe(201);
      expect(res.body.project).toMatchObject({
        name: 'Payments API',
        slug: 'payments-api',
        description: 'Card and wallet payments',
        role: 'OWNER',
        counts: { members: 1, versions: 0 },
        latestVersion: null,
      });
      const log = await prisma.auditLog.findFirst({ where: { action: 'project.created' } });
      expect(log).toMatchObject({ actorId: alice.user.id, projectId: res.body.project.id });
    });

    it('generates unique slugs', async () => {
      const a = await createProject(alice, 'Payments API');
      const b = await createProject(bob, 'Payments  API!');
      expect(a.slug).toBe('payments-api');
      expect(b.slug).toBe('payments-api-2');
      expect(slugify('  Ünïcode — Café API  ')).toBe('unicode-cafe-api');
    });

    it('validates input', async () => {
      const res = await request(app).post('/api/projects').set(as(alice)).send({ name: 'x' });
      expect(res.status).toBe(400);
      expect(res.body.error.details.fieldErrors.name).toBeDefined();
    });

    it('lists only projects the user belongs to; admins see all', async () => {
      await createProject(alice, 'Alice Project');
      await createProject(bob, 'Bob Project');
      const aliceList = await request(app).get('/api/projects').set(as(alice));
      expect(aliceList.body.data.map((p: { name: string }) => p.name)).toEqual(['Alice Project']);

      const adminList = await request(app).get('/api/projects').set(as(admin));
      expect(adminList.body.data).toHaveLength(2);
      expect(adminList.body.data.every((p: { role: string }) => p.role === 'OWNER')).toBe(true);
    });

    it('searches by name and separates archived projects', async () => {
      const p = await createProject(alice, 'Orders Service');
      await createProject(alice, 'Inventory');
      await request(app).post(`/api/projects/${p.id}/archive`).set(as(alice));

      const active = await request(app).get('/api/projects').set(as(alice));
      expect(active.body.data.map((x: { name: string }) => x.name)).toEqual(['Inventory']);
      const archived = await request(app).get('/api/projects?archived=true').set(as(alice));
      expect(archived.body.data.map((x: { name: string }) => x.name)).toEqual(['Orders Service']);
      const search = await request(app).get('/api/projects?search=invent').set(as(alice));
      expect(search.body.data).toHaveLength(1);
    });

    it('hides a project from non-members', async () => {
      const p = await createProject(alice);
      expect((await request(app).get(`/api/projects/${p.id}`).set(as(bob))).status).toBe(404);
      expect((await request(app).get(`/api/projects/${p.id}`).set(as(alice))).body.project.role).toBe('OWNER');
    });
  });

  describe('update, archive and delete', () => {
    it('lets maintainers edit details but not viewers', async () => {
      const p = await createProject(alice);
      await request(app).post(`/api/projects/${p.id}/members`).set(as(alice)).send({ email: 'bob@example.com', role: 'MAINTAINER' });
      await request(app).post(`/api/projects/${p.id}/members`).set(as(alice)).send({ email: 'carol@example.com', role: 'VIEWER' });

      const ok = await request(app).patch(`/api/projects/${p.id}`).set(as(bob)).send({ description: 'Updated' });
      expect(ok.status).toBe(200);
      expect(ok.body.project).toMatchObject({ description: 'Updated', role: 'MAINTAINER', slug: 'payments-api' });

      expect((await request(app).patch(`/api/projects/${p.id}`).set(as(carol)).send({ name: 'Nope' })).status).toBe(403);
    });

    it('makes archived projects read-only until restored, and only owners can archive', async () => {
      const p = await createProject(alice);
      await request(app).post(`/api/projects/${p.id}/members`).set(as(alice)).send({ email: 'bob@example.com', role: 'MAINTAINER' });
      expect((await request(app).post(`/api/projects/${p.id}/archive`).set(as(bob))).status).toBe(403);

      const archived = await request(app).post(`/api/projects/${p.id}/archive`).set(as(alice));
      expect(archived.body.project.archivedAt).not.toBeNull();
      const blocked = await request(app).patch(`/api/projects/${p.id}`).set(as(alice)).send({ name: 'Renamed' });
      expect(blocked.status).toBe(409);

      await request(app).post(`/api/projects/${p.id}/restore`).set(as(alice));
      expect((await request(app).patch(`/api/projects/${p.id}`).set(as(alice)).send({ name: 'Renamed' })).status).toBe(200);
    });

    it('deletes only with the exact project name as confirmation', async () => {
      const p = await createProject(alice, 'Payments API');
      const wrong = await request(app).delete(`/api/projects/${p.id}`).set(as(alice)).send({ confirm: 'payments api' });
      expect(wrong.status).toBe(400);

      const ok = await request(app).delete(`/api/projects/${p.id}`).set(as(alice)).send({ confirm: 'Payments API' });
      expect(ok.status).toBe(204);
      expect(await prisma.project.count()).toBe(0);
      expect(await prisma.projectMember.count()).toBe(0);
      // The audit trail outlives the project.
      expect(await prisma.auditLog.count({ where: { projectId: p.id, action: 'project.deleted' } })).toBe(1);
    });
  });

  describe('members', () => {
    it('adds a member by email with a role', async () => {
      const p = await createProject(alice);
      const res = await request(app)
        .post(`/api/projects/${p.id}/members`)
        .set(as(alice))
        .send({ email: 'BOB@example.com', role: 'MAINTAINER' });
      expect(res.status).toBe(201);
      expect(res.body.member).toMatchObject({ role: 'MAINTAINER', user: { email: 'bob@example.com', name: 'Bob' } });

      const list = await request(app).get(`/api/projects/${p.id}/members`).set(as(bob));
      expect(list.body.data.map((m: { role: string }) => m.role)).toEqual(['OWNER', 'MAINTAINER']);
      expect((await request(app).get(`/api/projects/${p.id}`).set(as(bob))).status).toBe(200);
    });

    it('rejects unknown emails, duplicates and non-owners', async () => {
      const p = await createProject(alice);
      expect((await request(app).post(`/api/projects/${p.id}/members`).set(as(alice)).send({ email: 'nobody@example.com' })).status).toBe(404);
      await request(app).post(`/api/projects/${p.id}/members`).set(as(alice)).send({ email: 'bob@example.com', role: 'MAINTAINER' });
      expect((await request(app).post(`/api/projects/${p.id}/members`).set(as(alice)).send({ email: 'bob@example.com' })).status).toBe(409);
      // Maintainers cannot manage membership.
      expect((await request(app).post(`/api/projects/${p.id}/members`).set(as(bob)).send({ email: 'carol@example.com' })).status).toBe(403);
    });

    it('changes roles but never leaves a project without an owner', async () => {
      const p = await createProject(alice);
      const members = await request(app).get(`/api/projects/${p.id}/members`).set(as(alice));
      const aliceMemberId = members.body.data[0].id;

      const demoteLast = await request(app).patch(`/api/projects/${p.id}/members/${aliceMemberId}`).set(as(alice)).send({ role: 'VIEWER' });
      expect(demoteLast.status).toBe(400);

      const bobMember = (await request(app).post(`/api/projects/${p.id}/members`).set(as(alice)).send({ email: 'bob@example.com' })).body.member;
      const promote = await request(app).patch(`/api/projects/${p.id}/members/${bobMember.id}`).set(as(alice)).send({ role: 'OWNER' });
      expect(promote.status).toBe(200);
      const demoteNow = await request(app).patch(`/api/projects/${p.id}/members/${aliceMemberId}`).set(as(alice)).send({ role: 'VIEWER' });
      expect(demoteNow.status).toBe(200);

      const log = await prisma.auditLog.findFirst({ where: { action: 'project.member_role_changed', entityId: bobMember.id } });
      expect(log?.metadata).toMatchObject({ from: 'VIEWER', to: 'OWNER' });
    });

    it('lets owners remove members and members leave, but not the last owner', async () => {
      const p = await createProject(alice);
      const bobMember = (await request(app).post(`/api/projects/${p.id}/members`).set(as(alice)).send({ email: 'bob@example.com' })).body.member;
      const carolMember = (await request(app).post(`/api/projects/${p.id}/members`).set(as(alice)).send({ email: 'carol@example.com' })).body.member;

      // A viewer cannot remove someone else…
      expect((await request(app).delete(`/api/projects/${p.id}/members/${carolMember.id}`).set(as(bob))).status).toBe(403);
      // …but can leave.
      expect((await request(app).delete(`/api/projects/${p.id}/members/${bobMember.id}`).set(as(bob))).status).toBe(204);
      expect((await request(app).get(`/api/projects/${p.id}`).set(as(bob))).status).toBe(404);

      expect((await request(app).delete(`/api/projects/${p.id}/members/${carolMember.id}`).set(as(alice))).status).toBe(204);

      const aliceMemberId = (await request(app).get(`/api/projects/${p.id}/members`).set(as(alice))).body.data[0].id;
      expect((await request(app).delete(`/api/projects/${p.id}/members/${aliceMemberId}`).set(as(alice))).status).toBe(400);

      const actions = (await prisma.auditLog.findMany({ where: { projectId: p.id }, select: { action: true } })).map((a) => a.action);
      expect(actions).toEqual(expect.arrayContaining(['project.member_left', 'project.member_removed']));
    });

    it('blocks membership changes on archived projects', async () => {
      const p = await createProject(alice);
      await request(app).post(`/api/projects/${p.id}/archive`).set(as(alice));
      expect((await request(app).post(`/api/projects/${p.id}/members`).set(as(alice)).send({ email: 'bob@example.com' })).status).toBe(409);
    });
  });
});
