import { config } from '../../lib/config';
import { AppError } from '../../lib/errors';
import type { GithubProfile } from './service';

const GITHUB_OAUTH = 'https://github.com/login/oauth';
const GITHUB_API = 'https://api.github.com';

export const OAUTH_STATE_COOKIE = 'ag_oauth_state';
export const LOGIN_SCOPES = ['read:user', 'user:email'];

export function githubAuthorizeUrl(state: string, scopes: string[] = LOGIN_SCOPES): string {
  const url = new URL(`${GITHUB_OAUTH}/authorize`);
  url.searchParams.set('client_id', config.GITHUB_CLIENT_ID!);
  url.searchParams.set('redirect_uri', config.GITHUB_CALLBACK_URL);
  url.searchParams.set('scope', scopes.join(' '));
  url.searchParams.set('state', state);
  url.searchParams.set('allow_signup', 'true');
  return url.toString();
}

export async function exchangeCodeForToken(code: string): Promise<{ accessToken: string; scope: string }> {
  const res = await fetch(`${GITHUB_OAUTH}/access_token`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: config.GITHUB_CLIENT_ID,
      client_secret: config.GITHUB_CLIENT_SECRET,
      code,
      redirect_uri: config.GITHUB_CALLBACK_URL,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    scope?: string;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !body.access_token) {
    throw AppError.badRequest(body.error_description ?? 'GitHub did not return an access token');
  }
  return { accessToken: body.access_token, scope: body.scope ?? '' };
}

async function githubGet<T>(path: string, token: string): Promise<T> {
  const res = await fetch(`${GITHUB_API}${path}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'api-guardian',
    },
  });
  if (!res.ok) throw AppError.badRequest(`GitHub API ${path} failed with status ${res.status}`);
  return res.json() as Promise<T>;
}

export async function fetchGithubProfile(token: string): Promise<GithubProfile> {
  const user = await githubGet<{ id: number; login: string; name: string | null; avatar_url: string | null }>(
    '/user',
    token,
  );
  const emails = await githubGet<Array<{ email: string; primary: boolean; verified: boolean }>>(
    '/user/emails',
    token,
  );
  const primary = emails.find((e) => e.primary && e.verified) ?? emails.find((e) => e.verified);
  return {
    id: user.id,
    login: user.login,
    name: user.name,
    avatarUrl: user.avatar_url,
    email: primary?.email ?? null,
  };
}
