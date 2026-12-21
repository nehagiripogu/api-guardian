import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { extractRefreshCookie, PASSWORD, registerUser } from '../helpers/auth';
import { prisma, resetDb } from '../helpers/db';

const app = createApp();

describe('auth', () => {
  beforeEach(resetDb);

  describe('register', () => {
    it('creates the account, makes the first user ADMIN and starts a session', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({ name: 'Ada Lovelace', email: 'Ada@Example.com', password: PASSWORD });

      expect(res.status).toBe(201);
      expect(res.body.user).toMatchObject({ email: 'ada@example.com', name: 'Ada Lovelace', role: 'ADMIN' });
      expect(res.body.user).not.toHaveProperty('passwordHash');
      expect(res.body.accessToken).toEqual(expect.any(String));

      const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('ag_refresh='));
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/Path=\/api\/auth/);

      const stored = await prisma.user.findUniqueOrThrow({ where: { email: 'ada@example.com' } });
      expect(stored.passwordHash).not.toBe(PASSWORD);
    });

    it('gives later accounts the USER role', async () => {
      await registerUser(app, 'first@example.com');
      const second = await registerUser(app, 'second@example.com');
      expect(second.user.role).toBe('USER');
    });

    it('rejects a duplicate email with 409', async () => {
      await registerUser(app, 'dup@example.com');
      const res = await request(app)
        .post('/api/auth/register')
        .send({ name: 'Other', email: 'DUP@example.com', password: PASSWORD });
      expect(res.status).toBe(409);
    });

    it('validates input and reports field errors', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({ name: 'A', email: 'not-an-email', password: 'short' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(Object.keys(res.body.error.details.fieldErrors)).toEqual(
        expect.arrayContaining(['name', 'email', 'password']),
      );
    });

    it('records an audit entry', async () => {
      const { user } = await registerUser(app, 'audit@example.com');
      const log = await prisma.auditLog.findFirst({ where: { action: 'auth.register', actorId: user.id } });
      expect(log).not.toBeNull();
    });
  });

  describe('login', () => {
    it('signs in with correct credentials', async () => {
      await registerUser(app, 'login@example.com');
      const res = await request(app).post('/api/auth/login').send({ email: 'login@example.com', password: PASSWORD });
      expect(res.status).toBe(200);
      expect(res.body.user.email).toBe('login@example.com');
      expect(extractRefreshCookie(res)).toMatch(/^ag_refresh=/);
    });

    it('rejects a wrong password with a generic message and audits the failure', async () => {
      const { user } = await registerUser(app, 'wrong@example.com');
      const res = await request(app).post('/api/auth/login').send({ email: 'wrong@example.com', password: 'Nope12345' });
      expect(res.status).toBe(401);
      expect(res.body.error.message).toBe('Invalid email or password');

      const unknown = await request(app).post('/api/auth/login').send({ email: 'ghost@example.com', password: 'Nope12345' });
      expect(unknown.status).toBe(401);
      expect(unknown.body.error.message).toBe('Invalid email or password');

      const failures = await prisma.auditLog.findMany({ where: { action: 'auth.login_failed' } });
      expect(failures).toHaveLength(2);
      expect(failures.some((f) => f.entityId === user.id && f.actorId === null)).toBe(true);
    });

    it('refuses disabled accounts', async () => {
      await registerUser(app, 'admin@example.com');
      const { user } = await registerUser(app, 'disabled@example.com');
      await prisma.user.update({ where: { id: user.id }, data: { isActive: false } });
      const res = await request(app).post('/api/auth/login').send({ email: 'disabled@example.com', password: PASSWORD });
      expect(res.status).toBe(403);
    });
  });

  describe('session', () => {
    it('returns the current user for a valid access token', async () => {
      const session = await registerUser(app, 'me@example.com');
      const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${session.accessToken}`);
      expect(res.status).toBe(200);
      expect(res.body.user.email).toBe('me@example.com');
    });

    it('rejects missing and forged access tokens', async () => {
      expect((await request(app).get('/api/auth/me')).status).toBe(401);
      const forged = await request(app).get('/api/auth/me').set('Authorization', 'Bearer abc.def.ghi');
      expect(forged.status).toBe(401);
    });

    it('rotates the refresh token on every refresh', async () => {
      const session = await registerUser(app, 'rotate@example.com');
      const res = await request(app).post('/api/auth/refresh').set('Cookie', session.refreshCookie);
      expect(res.status).toBe(200);
      expect(res.body.accessToken).toEqual(expect.any(String));
      expect(extractRefreshCookie(res)).not.toBe(session.refreshCookie);
    });

    it('detects refresh token reuse and revokes the whole session family', async () => {
      const session = await registerUser(app, 'reuse@example.com');
      const first = await request(app).post('/api/auth/refresh').set('Cookie', session.refreshCookie);
      const rotated = extractRefreshCookie(first);

      // Replaying the old (already rotated) token is treated as theft…
      const replay = await request(app).post('/api/auth/refresh').set('Cookie', session.refreshCookie);
      expect(replay.status).toBe(401);
      // …so the legitimate newer token is revoked too.
      const after = await request(app).post('/api/auth/refresh').set('Cookie', rotated);
      expect(after.status).toBe(401);

      const log = await prisma.auditLog.findFirst({ where: { action: 'auth.refresh_token_reuse' } });
      expect(log?.actorId).toBe(session.user.id);
    });

    it('logout revokes the refresh token', async () => {
      const session = await registerUser(app, 'logout@example.com');
      const out = await request(app).post('/api/auth/logout').set('Cookie', session.refreshCookie);
      expect(out.status).toBe(204);
      const res = await request(app).post('/api/auth/refresh').set('Cookie', session.refreshCookie);
      expect(res.status).toBe(401);
    });

    it('refresh fails without a cookie', async () => {
      expect((await request(app).post('/api/auth/refresh')).status).toBe(401);
    });

    it('an access token stops working once the account is disabled', async () => {
      await registerUser(app, 'admin@example.com');
      const session = await registerUser(app, 'soon-disabled@example.com');
      await prisma.user.update({ where: { id: session.user.id }, data: { isActive: false } });
      const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${session.accessToken}`);
      expect(res.status).toBe(401);
    });
  });

  describe('profile', () => {
    it('updates the display name', async () => {
      const session = await registerUser(app, 'profile@example.com');
      const res = await request(app)
        .patch('/api/auth/me')
        .set('Authorization', `Bearer ${session.accessToken}`)
        .send({ name: 'New Name' });
      expect(res.status).toBe(200);
      expect(res.body.user.name).toBe('New Name');
    });

    it('changes the password, requiring the current one, and signs out other sessions', async () => {
      const session = await registerUser(app, 'pw@example.com');
      const bad = await request(app)
        .post('/api/auth/me/password')
        .set('Authorization', `Bearer ${session.accessToken}`)
        .send({ currentPassword: 'wrong-one-1', newPassword: 'An0therPass!' });
      expect(bad.status).toBe(400);

      const ok = await request(app)
        .post('/api/auth/me/password')
        .set('Authorization', `Bearer ${session.accessToken}`)
        .send({ currentPassword: PASSWORD, newPassword: 'An0therPass!' });
      expect(ok.status).toBe(200);

      expect((await request(app).post('/api/auth/refresh').set('Cookie', session.refreshCookie)).status).toBe(401);
      const login = await request(app).post('/api/auth/login').send({ email: 'pw@example.com', password: 'An0therPass!' });
      expect(login.status).toBe(200);
    });
  });
});
