import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { decrypt } from '../../src/lib/crypto';
import { parseRepository } from '../../src/modules/github/service';
import { registerUser, type Session } from '../helpers/auth';
import { prisma, resetDb } from '../helpers/db';

const app = createApp();
const as = (s: Session) => ({ Authorization: `Bearer ${s.accessToken}` });
const fixture = (name: string) => readFileSync(join(__dirname, '../fixtures/diff', name), 'utf8');
const SHA1 = 'a'.repeat(40);
const SHA2 = 'b'.repeat(40);
/** Same info.version as v1 (1.0.0) but different content. */
const SHA3 = 'd'.repeat(40);

/**
 * A fake GitHub: `acme/orders` is public, `acme/private` needs the token `ghp_private`. Files are
 * served per commit; `heads` maps branch names to commits.
 */
function fakeGithub() {
  const files: Record<string, string> = {
    [SHA1]: fixture('orders-v1.yaml'),
    [SHA2]: fixture('orders-v2.yaml'),
    [SHA3]: fixture('orders-v1.yaml').replace(
      '  title: Orders API\n',
      '  title: Orders API\n  description: Tweaked\n',
    ),
  };
  const heads: Record<string, string> = { main: SHA1 };
  const calls: { url: string; auth: string | null }[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const auth = new Headers(init?.headers).get('authorization');
    calls.push({ url: url.toString(), auth });
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
    if (url.hostname === 'github.com' && url.pathname === '/login/oauth/access_token') {
      return json({ access_token: 'gho_connect_token', scope: 'repo' });
    }
    const m = /^\/repos\/acme\/(orders|private)(\/.*)?$/.exec(url.pathname);
    if (url.hostname !== 'api.github.com' || !m) return json({ message: 'Not Found' }, 404);
    const [, repo, rest = ''] = m;
    if (
      repo === 'private' &&
      auth !== 'Bearer ghp_private' &&
      auth !== 'Bearer gho_connect_token'
    ) {
      return json({ message: 'Not Found' }, 404);
    }
    if (rest === '') return json({ full_name: `acme/${repo}`, private: repo === 'private' });
    const commit = /^\/commits\/(.+)$/.exec(rest);
    if (commit) {
      const ref = decodeURIComponent(commit[1]!);
      const sha = heads[ref] ?? (files[ref] ? ref : undefined);
      return sha ? json({ sha }) : json({ message: 'No commit found' }, 422);
    }
    if (rest === '/contents/docs/openapi.yaml') {
      const content = files[url.searchParams.get('ref') ?? ''];
      return content ? new Response(content, { status: 200 }) : json({ message: 'Not Found' }, 404);
    }
    return json({ message: 'Not Found' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { heads, calls };
}

const signed = (secret: string, body: string) =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

describe('GitHub repository connection', () => {
  let owner: Session;
  let viewer: Session;
  let projectId: string;
  const base = () => `/api/projects/${projectId}/github`;

  beforeEach(async () => {
    await resetDb();
    owner = await registerUser(app, 'owner@example.com', 'Owner');
    viewer = await registerUser(app, 'viewer@example.com', 'Viewer');
    projectId = (await request(app).post('/api/projects').set(as(owner)).send({ name: 'Orders' }))
      .body.project.id;
    await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set(as(owner))
      .send({ email: viewer.user.email, role: 'VIEWER' })
      .expect(201);
  });
  afterEach(() => vi.unstubAllGlobals());

  const connect = (body: Record<string, unknown> = {}) =>
    request(app)
      .put(base())
      .set(as(owner))
      .send({
        repository: 'https://github.com/acme/orders.git',
        branch: 'main',
        specPath: 'docs/openapi.yaml',
        ...body,
      });

  it('parses repository references', () => {
    expect(parseRepository('acme/orders')).toEqual({ owner: 'acme', repo: 'orders' });
    expect(parseRepository('https://github.com/acme/orders')).toEqual({
      owner: 'acme',
      repo: 'orders',
    });
    expect(parseRepository('git@github.com:acme/my.api.git')).toEqual({
      owner: 'acme',
      repo: 'my.api',
    });
    expect(parseRepository('https://gitlab.com/acme/orders')).toBeNull();
    expect(parseRepository('acme')).toBeNull();
  });

  it('connects a public repository, imports the spec and skips unchanged content', async () => {
    const gh = fakeGithub();
    const created = await connect().expect(201);
    expect(created.body.connection).toMatchObject({
      repository: 'acme/orders',
      branch: 'main',
      specPath: 'docs/openapi.yaml',
      autoImport: true,
      hasToken: false,
      lastSyncedSha: null,
    });
    expect(created.body.connection.webhookUrl).toMatch(/\/api\/github\/webhook\/\w+$/);
    expect(JSON.stringify(created.body)).not.toContain('webhookSecret');

    const imported = await request(app)
      .post(`${base()}/import`)
      .set(as(owner))
      .send({})
      .expect(201);
    expect(imported.body).toMatchObject({
      status: 'created',
      sha: SHA1,
      version: { label: '1.0.0' },
    });
    const v1 = await prisma.apiVersion.findFirstOrThrow();
    expect(v1).toMatchObject({ source: 'GITHUB', sourceRef: SHA1 });
    expect(v1.notes).toContain('acme/orders@main (aaaaaaa)');
    expect(gh.calls.every((c) => c.auth === null)).toBe(true); // public repo: no token sent

    const again = await request(app).post(`${base()}/import`).set(as(owner)).send({}).expect(200);
    expect(again.body).toMatchObject({ status: 'unchanged', version: { label: '1.0.0' } });
    // A different spec that keeps info.version gets the short commit appended, not a generic label.
    const tweaked = await request(app)
      .post(`${base()}/import`)
      .set(as(owner))
      .send({ ref: SHA3 })
      .expect(201);
    expect(tweaked.body.version.label).toBe('1.0.0+ddddddd');

    const status = await request(app).get(base()).set(as(viewer)).expect(200);
    expect(status.body).toMatchObject({ oauthEnabled: true, connection: { lastSyncedSha: SHA3 } });
  });

  it('imports on signed push events that change the spec on the connected branch', async () => {
    const gh = fakeGithub();
    const { body } = await connect().expect(201);
    const hook = `/api/github/webhook/${body.connection.id}`;
    const secret = (await request(app).get(`${base()}/webhook-secret`).set(as(owner)).expect(200))
      .body.secret;
    const push = (payload: unknown, event = 'push', sig?: string) => {
      const raw = JSON.stringify(payload);
      return request(app)
        .post(hook)
        .set('Content-Type', 'application/json')
        .set('X-GitHub-Event', event)
        .set('X-Hub-Signature-256', sig ?? signed(secret, raw))
        .send(raw);
    };

    await push({ zen: 'hi' }, 'ping').expect(200, { status: 'ok' });
    await push({}, 'push', 'sha256=deadbeef').expect(401);
    await request(app).post('/api/github/webhook/nope').send('{}').expect(404);

    const other = await push({
      ref: 'refs/heads/dev',
      after: SHA1,
      commits: [{ modified: ['docs/openapi.yaml'] }],
    }).expect(202);
    expect(other.body).toEqual({ status: 'ignored', reason: 'not the main branch' });
    const untouched = await push({
      ref: 'refs/heads/main',
      after: SHA1,
      commits: [{ modified: ['README.md'] }],
    }).expect(202);
    expect(untouched.body.reason).toBe('docs/openapi.yaml did not change');

    await push({
      ref: 'refs/heads/main',
      after: SHA1,
      commits: [{ added: ['docs/openapi.yaml'] }],
    }).expect(201);
    gh.heads.main = SHA2;
    const second = await push({
      ref: 'refs/heads/main',
      after: SHA2,
      head_commit: { modified: ['docs/openapi.yaml'] },
    }).expect(201);
    expect(second.body).toMatchObject({
      status: 'created',
      sha: SHA2,
      version: { label: '2.0.0' },
      comparison: { verdict: 'BREAKING', score: 0 },
    });
    expect(await prisma.comparison.count()).toBe(1);
    const audit = await prisma.auditLog.findMany({ where: { action: 'version.uploaded' } });
    expect(audit.map((a) => a.actorId)).toEqual([null, null]);

    // A failed import is reported to GitHub with 200 and recorded.
    const broken = await push({
      ref: 'refs/heads/main',
      after: 'c'.repeat(40),
      commits: [{ modified: ['docs/openapi.yaml'] }],
    }).expect(200);
    expect(broken.body.status).toBe('failed');
    expect(await prisma.auditLog.count({ where: { action: 'github.import_failed' } })).toBe(1);

    await request(app).patch(`/api/projects/${projectId}`).set(as(owner)).send({});
    await connect({ autoImport: false }).expect(200);
    const off = await push({
      ref: 'refs/heads/main',
      after: SHA2,
      commits: [{ modified: ['docs/openapi.yaml'] }],
    }).expect(202);
    expect(off.body.reason).toBe('automatic import is off');

    const rotated = await request(app)
      .post(`${base()}/webhook-secret/rotate`)
      .set(as(owner))
      .expect(200);
    expect(rotated.body.secret).not.toBe(secret);
    await push({ zen: 'hi' }, 'ping', signed(secret, JSON.stringify({ zen: 'hi' }))).expect(401);
  });

  it('uses a stored token for private repositories without ever returning it', async () => {
    const gh = fakeGithub();
    const denied = await connect({ repository: 'acme/private' }).expect(422);
    expect(denied.body.error.code).toBe('GITHUB_NOT_FOUND');

    const ok = await connect({ repository: 'acme/private', token: 'ghp_private' }).expect(201);
    expect(ok.body.connection).toMatchObject({ hasToken: true, tokenKind: 'PAT' });
    expect(JSON.stringify(ok.body)).not.toContain('ghp_private');
    const row = await prisma.githubConnection.findFirstOrThrow();
    expect(row.accessToken).not.toContain('ghp_private');
    expect(decrypt(row.accessToken!)).toBe('ghp_private');

    await request(app).post(`${base()}/import`).set(as(owner)).send({}).expect(201);
    expect(gh.calls.at(-1)!.auth).toBe('Bearer ghp_private');

    // Saving without a token keeps it; null removes it.
    await connect({ repository: 'acme/private', branch: 'main' }).expect(200);
    await connect({ repository: 'acme/orders', token: null }).expect(200);
    expect((await prisma.githubConnection.findFirstOrThrow()).accessToken).toBeNull();
  });

  it('validates input, enforces roles and refuses imports into archived projects', async () => {
    fakeGithub();
    const bad = await connect({
      repository: 'gitlab.com/acme/orders',
      specPath: '../secrets.yaml',
      branch: 'has space',
    }).expect(400);
    expect(Object.keys(bad.body.error.details.fieldErrors).sort()).toEqual(['branch', 'specPath']);
    const badRepo = await connect({ repository: 'not a repo' }).expect(400);
    expect(badRepo.body.error.details.fieldErrors.repository).toBeDefined();
    await connect({ specPath: 'docs/openapi.txt' }).expect(400);

    await connect().expect(201);
    await request(app).put(base()).set(as(viewer)).send({}).expect(403);
    await request(app).get(`${base()}/webhook-secret`).set(as(viewer)).expect(403);
    await request(app).post(`${base()}/import`).set(as(viewer)).expect(403);

    await request(app).post(`/api/projects/${projectId}/archive`).set(as(owner)).expect(200);
    await request(app).post(`${base()}/import`).set(as(owner)).send({}).expect(409);
    await request(app).delete(base()).set(as(owner)).expect(204);
    expect((await request(app).get(base()).set(as(owner))).body.connection).toBeNull();
  });

  it('attaches an OAuth token through the shared callback, bound to the browser that started it', async () => {
    fakeGithub();
    await connect({ repository: 'acme/private', token: 'ghp_private' }).expect(201);
    const start = await request(app).post(`${base()}/authorize`).set(as(owner)).expect(200);
    const authorize = new URL(start.body.url);
    expect(authorize.searchParams.get('scope')).toBe('repo');
    const state = authorize.searchParams.get('state')!;
    expect(state).toMatch(/^connect\./);
    const cookie = ([] as string[])
      .concat(start.headers['set-cookie'] ?? [])
      .find((c) => c.startsWith('ag_gh_connect='))!;
    expect(cookie).toMatch(/Path=\/api\/auth\/github/);
    expect(cookie).toMatch(/HttpOnly/);
    const nonce = cookie.split(';')[0]!;

    // Without the cookie (someone else's browser), or with a tampered state, nothing is stored.
    const noCookie = await request(app)
      .get(`/api/auth/github/callback?code=x&state=${encodeURIComponent(state)}`)
      .expect(302);
    expect(noCookie.headers.location).toContain('github=error');
    const tampered = await request(app)
      .get(`/api/auth/github/callback?code=x&state=${encodeURIComponent(state + 'x')}`)
      .set('Cookie', nonce)
      .expect(302);
    expect(tampered.headers.location).toContain('github=error');
    expect((await prisma.githubConnection.findFirstOrThrow()).tokenKind).toBe('PAT');

    const done = await request(app)
      .get(`/api/auth/github/callback?code=x&state=${encodeURIComponent(state)}`)
      .set('Cookie', nonce)
      .expect(302);
    expect(done.headers.location).toBe(
      `http://localhost:5173/projects/${projectId}/integrations?github=connected`,
    );
    const row = await prisma.githubConnection.findFirstOrThrow();
    expect(row.tokenKind).toBe('OAUTH');
    expect(decrypt(row.accessToken!)).toBe('gho_connect_token');
    expect(await prisma.auditLog.count({ where: { action: 'github.authorized' } })).toBe(1);

    await request(app).post(`${base()}/authorize`).set(as(viewer)).expect(403);
  });
});
