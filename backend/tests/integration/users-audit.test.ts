import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { registerUser, type Session } from '../helpers/auth';
import { prisma, resetDb } from '../helpers/db';

const app = createApp();
const auth = (s: Session) => ({ Authorization: `Bearer ${s.accessToken}` });

describe('user administration and audit log', () => {
  let admin: Session;
  let user: Session;

  beforeEach(async () => {
    await resetDb();
    admin = await registerUser(app, 'admin@example.com', 'Admin');
    user = await registerUser(app, 'user@example.com', 'Regular');
  });

  it('lets admins list and search users', async () => {
    const res = await request(app).get('/api/users').set(auth(admin));
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    const search = await request(app).get('/api/users?search=regular').set(auth(admin));
    expect(search.body.data.map((u: { email: string }) => u.email)).toEqual(['user@example.com']);
  });

  it('forbids non-admins from the admin endpoints', async () => {
    expect((await request(app).get('/api/users').set(auth(user))).status).toBe(403);
    expect((await request(app).patch(`/api/users/${admin.user.id}`).set(auth(user)).send({ role: 'USER' })).status).toBe(403);
    expect((await request(app).get('/api/audit-logs').set(auth(user))).status).toBe(403);
  });

  it('lets admins promote users and audits the change', async () => {
    const res = await request(app).patch(`/api/users/${user.user.id}`).set(auth(admin)).send({ role: 'ADMIN' });
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('ADMIN');

    const log = await prisma.auditLog.findFirst({ where: { action: 'user.updated', entityId: user.user.id } });
    expect(log?.actorId).toBe(admin.user.id);
    expect(log?.metadata).toMatchObject({ before: { role: 'USER' }, after: { role: 'ADMIN' } });
  });

  it('deactivating a user ends their sessions', async () => {
    await request(app).patch(`/api/users/${user.user.id}`).set(auth(admin)).send({ isActive: false });
    const refresh = await request(app).post('/api/auth/refresh').set('Cookie', user.refreshCookie);
    expect(refresh.status).toBe(401);
  });

  it('prevents admins from changing their own role', async () => {
    const res = await request(app).patch(`/api/users/${admin.user.id}`).set(auth(admin)).send({ role: 'USER' });
    expect(res.status).toBe(400);
  });

  it('keeps at least one active admin', async () => {
    await request(app).patch(`/api/users/${user.user.id}`).set(auth(admin)).send({ role: 'ADMIN' });
    // user is now an admin and demotes the original admin: allowed, one admin remains.
    const userAsAdmin = { ...user, accessToken: (await request(app).post('/api/auth/refresh').set('Cookie', user.refreshCookie)).body.accessToken };
    const ok = await request(app).patch(`/api/users/${admin.user.id}`).set(auth(userAsAdmin)).send({ role: 'USER' });
    expect(ok.status).toBe(200);
    const count = await prisma.user.count({ where: { role: 'ADMIN', isActive: true } });
    expect(count).toBe(1);
  });

  it('looks up users by email for any signed-in user', async () => {
    const res = await request(app).get('/api/users/lookup?email=ADMIN@example.com').set(auth(user));
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({ id: admin.user.id, name: 'Admin', email: 'admin@example.com', avatarUrl: null });
    expect((await request(app).get('/api/users/lookup?email=nobody@example.com').set(auth(user))).status).toBe(404);
  });

  it('returns audit logs newest first with filters and pagination', async () => {
    const all = await request(app).get('/api/audit-logs').set(auth(admin));
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(2);
    expect(all.body.data[0].actor.email).toBe('user@example.com');

    const byNamespace = await request(app).get('/api/audit-logs?action=auth.').set(auth(admin));
    expect(byNamespace.body.total).toBe(2);
    const paged = await request(app).get('/api/audit-logs?pageSize=1&page=2').set(auth(admin));
    expect(paged.body.data).toHaveLength(1);
    expect(paged.body.data[0].actor.email).toBe('admin@example.com');

    const actions = await request(app).get('/api/audit-logs/actions').set(auth(admin));
    expect(actions.body.actions).toEqual(['auth.register']);
  });
});
