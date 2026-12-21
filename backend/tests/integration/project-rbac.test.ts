import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { errorHandler } from '../../src/middleware/error';
import { requireAuth, requireProjectRole } from '../../src/middleware/auth';
import { registerUser, type Session } from '../helpers/auth';
import { prisma, resetDb } from '../helpers/db';

const authApp = createApp();

// A throwaway router exercising the middleware exactly as feature routes will.
const app = express();
app.get('/p/:projectId/view', requireAuth, requireProjectRole('VIEWER'), (req, res) => {
  res.json({ role: req.projectRole });
});
app.get('/p/:projectId/edit', requireAuth, requireProjectRole('MAINTAINER'), (_req, res) => {
  res.json({ ok: true });
});
app.get('/p/:projectId/own', requireAuth, requireProjectRole('OWNER'), (_req, res) => {
  res.json({ ok: true });
});
app.use(errorHandler);

describe('project role middleware', () => {
  let admin: Session;
  let owner: Session;
  let viewer: Session;
  let outsider: Session;
  let projectId: string;

  beforeEach(async () => {
    await resetDb();
    admin = await registerUser(authApp, 'admin@example.com');
    owner = await registerUser(authApp, 'owner@example.com');
    viewer = await registerUser(authApp, 'viewer@example.com');
    outsider = await registerUser(authApp, 'outsider@example.com');
    const project = await prisma.project.create({
      data: {
        name: 'Payments API',
        slug: 'payments-api',
        members: {
          create: [
            { userId: owner.user.id, role: 'OWNER' },
            { userId: viewer.user.id, role: 'VIEWER' },
          ],
        },
      },
    });
    projectId = project.id;
  });

  const get = (s: Session, path: string) =>
    request(app).get(`/p/${projectId}/${path}`).set('Authorization', `Bearer ${s.accessToken}`);

  it('allows members whose role is high enough', async () => {
    expect((await get(viewer, 'view')).body.role).toBe('VIEWER');
    expect((await get(owner, 'own')).status).toBe(200);
    expect((await get(owner, 'edit')).status).toBe(200);
  });

  it('returns 403 when the member role is too low', async () => {
    expect((await get(viewer, 'edit')).status).toBe(403);
    expect((await get(viewer, 'own')).status).toBe(403);
  });

  it('hides the project from non-members with 404', async () => {
    expect((await get(outsider, 'view')).status).toBe(404);
  });

  it('treats platform admins as owners', async () => {
    const res = await get(admin, 'view');
    expect(res.body.role).toBe('OWNER');
    expect((await get(admin, 'own')).status).toBe(200);
  });

  it('returns 404 for a project that does not exist', async () => {
    const res = await request(app).get('/p/does-not-exist/view').set('Authorization', `Bearer ${owner.accessToken}`);
    expect(res.status).toBe(404);
  });
});
