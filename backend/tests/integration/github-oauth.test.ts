import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { decrypt } from '../../src/lib/crypto';
import { registerUser } from '../helpers/auth';
import { prisma, resetDb } from '../helpers/db';

const app = createApp();

/** Fakes GitHub's token endpoint and REST API. */
function mockGithub(profile: { id: number; login: string; email: string | null; name?: string }) {
  const fetchMock = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (url.endsWith('/login/oauth/access_token')) return json({ access_token: 'gho_test_token', scope: 'read:user,user:email' });
    if (url.endsWith('/user')) return json({ id: profile.id, login: profile.login, name: profile.name ?? null, avatar_url: 'https://avatars.example/1' });
    if (url.endsWith('/user/emails')) {
      return json(profile.email ? [{ email: profile.email, primary: true, verified: true }] : []);
    }
    return json({ message: 'not found' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** Starts the flow to get a valid state cookie, then hits the callback with it. */
async function completeFlow() {
  const start = await request(app).get('/api/auth/github');
  const location = new URL(start.headers.location as string);
  const state = location.searchParams.get('state')!;
  const stateCookie = ([] as string[]).concat(start.headers['set-cookie'] ?? []).find((c) => c.startsWith('ag_oauth_state='))!.split(';')[0]!;
  return request(app).get(`/api/auth/github/callback?code=abc&state=${state}`).set('Cookie', stateCookie);
}

describe('GitHub OAuth sign-in', () => {
  beforeEach(resetDb);
  afterEach(() => vi.unstubAllGlobals());

  it('advertises GitHub as a provider when configured', async () => {
    const res = await request(app).get('/api/auth/providers');
    expect(res.body).toEqual({ password: true, github: true });
  });

  it('redirects to GitHub with client id, scopes and a state cookie', async () => {
    const res = await request(app).get('/api/auth/github');
    expect(res.status).toBe(302);
    const location = new URL(res.headers.location as string);
    expect(location.origin + location.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(location.searchParams.get('client_id')).toBe('test-client-id');
    expect(location.searchParams.get('scope')).toBe('read:user user:email');
    expect(location.searchParams.get('state')).toHaveLength(32);
  });

  it('creates an account on first sign-in, stores the token encrypted and starts a session', async () => {
    mockGithub({ id: 42, login: 'octocat', email: 'octo@example.com', name: 'Octo Cat' });
    const res = await completeFlow();

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('http://localhost:5173/auth/callback?status=ok');
    expect(([] as string[]).concat(res.headers['set-cookie'] ?? []).some((c) => c.startsWith('ag_refresh='))).toBe(true);

    const user = await prisma.user.findUniqueOrThrow({ where: { githubId: '42' } });
    expect(user).toMatchObject({ email: 'octo@example.com', name: 'Octo Cat', githubLogin: 'octocat', passwordHash: null });
    expect(user.githubAccessToken).not.toContain('gho_test_token');
    expect(decrypt(user.githubAccessToken!)).toBe('gho_test_token');
  });

  it('links GitHub to an existing account with the same verified email', async () => {
    const existing = await registerUser(app, 'octo@example.com');
    mockGithub({ id: 7, login: 'octocat', email: 'OCTO@example.com' });
    await completeFlow();
    const user = await prisma.user.findUniqueOrThrow({ where: { id: existing.user.id } });
    expect(user.githubId).toBe('7');
    expect(await prisma.user.count()).toBe(1);
  });

  it('rejects a callback whose state does not match', async () => {
    mockGithub({ id: 1, login: 'x', email: 'x@example.com' });
    const res = await request(app)
      .get('/api/auth/github/callback?code=abc&state=forged')
      .set('Cookie', 'ag_oauth_state=something-else');
    expect(res.headers.location).toMatch(/\/auth\/callback\?error=/);
    expect(await prisma.user.count()).toBe(0);
  });

  it('reports an error when GitHub has no verified email', async () => {
    mockGithub({ id: 9, login: 'noemail', email: null });
    const res = await completeFlow();
    const url = new URL(res.headers.location as string);
    expect(url.searchParams.get('error')).toMatch(/verified email/);
  });
});
