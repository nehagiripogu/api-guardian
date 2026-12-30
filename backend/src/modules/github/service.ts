import { createHmac } from 'node:crypto';
import type { Request, Response } from 'express';
import { config } from '../../lib/config';
import { decrypt, encrypt, randomToken, safeEqual } from '../../lib/crypto';
import { AppError } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { prisma } from '../../lib/prisma';
import { recordAudit } from '../audit/service';
import { exchangeCodeForToken, githubAuthorizeUrl } from '../auth/github';
import { assertProjectWritable } from '../projects/service';
import { ingestVersion } from '../versions/ingest';
import { findDuplicate, loadOrReject } from '../versions/service';

// ---------- GitHub REST API ----------

class GithubError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function githubRequest(
  path: string,
  token: string | null,
  accept = 'application/vnd.github+json',
) {
  const res = await fetch(`${config.GITHUB_API_URL.replace(/\/$/, '')}${path}`, {
    headers: {
      Accept: accept,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'api-guardian',
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new GithubError(res.status, body?.message ?? `GitHub responded ${res.status}`);
  }
  return res;
}

const enc = encodeURIComponent;
const repoPath = (c: { owner: string; repo: string }) => `/repos/${enc(c.owner)}/${enc(c.repo)}`;
const contentPath = (specPath: string) => specPath.split('/').map(enc).join('/');

/** `owner/repo`, `https://github.com/owner/repo(.git)` or `git@github.com:owner/repo.git`. */
export function parseRepository(input: string): { owner: string; repo: string } | null {
  const m =
    /^(?:https?:\/\/(?:www\.)?github\.com\/|git@github\.com:)?([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/.exec(
      input.trim(),
    );
  return m ? { owner: m[1]!, repo: m[2]! } : null;
}

function explain(err: unknown, what: string): AppError {
  if (err instanceof GithubError) {
    if (err.status === 401)
      return new AppError(
        422,
        'GITHUB_AUTH',
        'GitHub rejected the token. Check it or connect again.',
      );
    if (err.status === 403 && /rate limit/i.test(err.message)) {
      return new AppError(
        422,
        'GITHUB_RATE_LIMIT',
        'GitHub rate limit reached. Add a token or try again later.',
      );
    }
    if (err.status === 404 || err.status === 403)
      return new AppError(
        422,
        'GITHUB_NOT_FOUND',
        `${what} not found, or the token cannot read it.`,
      );
    return new AppError(502, 'GITHUB_ERROR', `GitHub: ${err.message}`);
  }
  if (err instanceof AppError) return err;
  return new AppError(502, 'GITHUB_ERROR', 'Could not reach GitHub');
}

// ---------- Connection ----------

const connectionSelect = {
  id: true,
  owner: true,
  repo: true,
  branch: true,
  specPath: true,
  autoImport: true,
  tokenKind: true,
  accessToken: true,
  lastSyncedSha: true,
  lastSyncedAt: true,
  createdAt: true,
  updatedAt: true,
  connectedBy: { select: { id: true, name: true } },
} as const;

type ConnectionRow = NonNullable<Awaited<ReturnType<typeof findConnection>>>;

function findConnection(projectId: string) {
  return prisma.githubConnection.findUnique({ where: { projectId }, select: connectionSelect });
}

export const webhookUrlFor = (id: string) => `${config.publicApiUrl}/api/github/webhook/${id}`;

function toDto(c: ConnectionRow) {
  const { accessToken, ...rest } = c;
  return {
    ...rest,
    repository: `${c.owner}/${c.repo}`,
    htmlUrl: `https://github.com/${c.owner}/${c.repo}`,
    hasToken: Boolean(accessToken),
    webhookUrl: webhookUrlFor(c.id),
  };
}

export async function getConnection(projectId: string) {
  const c = await findConnection(projectId);
  return c ? toDto(c) : null;
}

async function requireConnection(projectId: string) {
  const c = await findConnection(projectId);
  if (!c) throw AppError.notFound('This project is not connected to a GitHub repository');
  return c;
}

const tokenOf = (c: { accessToken: string | null }) =>
  c.accessToken ? decrypt(c.accessToken) : null;

export interface ConnectionInput {
  repository: string;
  branch: string;
  specPath: string;
  autoImport: boolean;
  /** A personal access token; `null` removes the stored token, `undefined` keeps it. */
  token?: string | null;
}

/** Creates or updates the connection after checking that the repository can be read. */
export async function saveConnection(projectId: string, input: ConnectionInput, userId: string) {
  const parsed = parseRepository(input.repository);
  if (!parsed) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid repository', {
      fieldErrors: { repository: ['Use owner/repo or a github.com URL'] },
    });
  }
  const existing = await prisma.githubConnection.findUnique({ where: { projectId } });
  const token =
    input.token === undefined
      ? existing?.accessToken
        ? decrypt(existing.accessToken)
        : null
      : input.token;
  try {
    await githubRequest(repoPath(parsed), token);
  } catch (err) {
    throw explain(err, `Repository ${parsed.owner}/${parsed.repo}`);
  }

  const tokenData =
    input.token === undefined
      ? {}
      : input.token === null
        ? { accessToken: null, tokenKind: null }
        : { accessToken: encrypt(input.token), tokenKind: 'PAT' };
  const data = {
    ...parsed,
    branch: input.branch,
    specPath: input.specPath.replace(/^\/+/, ''),
    autoImport: input.autoImport,
    ...tokenData,
  };
  const saved = await prisma.githubConnection.upsert({
    where: { projectId },
    create: { projectId, ...data, webhookSecret: encrypt(randomToken(32)), connectedById: userId },
    update: data,
    select: connectionSelect,
  });
  return { connection: toDto(saved), created: !existing };
}

export async function disconnect(projectId: string) {
  const c = await requireConnection(projectId);
  await prisma.githubConnection.delete({ where: { projectId } });
  return toDto(c);
}

/** The secret to paste into the GitHub webhook settings (maintainers only). */
export async function webhookSecret(projectId: string, rotate = false) {
  await requireConnection(projectId);
  if (rotate) {
    const secret = randomToken(32);
    await prisma.githubConnection.update({
      where: { projectId },
      data: { webhookSecret: encrypt(secret) },
    });
    return secret;
  }
  const row = await prisma.githubConnection.findUniqueOrThrow({
    where: { projectId },
    select: { webhookSecret: true },
  });
  return decrypt(row.webhookSecret);
}

// ---------- Import ----------

export type ImportResult =
  | { status: 'created'; sha: string; version: { id: string; label: string }; comparison: unknown }
  | { status: 'unchanged'; sha: string; version: { id: string; label: string } };

/**
 * Imports the spec file at `ref` (a commit SHA or branch; default the connected branch) as a new
 * version with source GITHUB. Content identical to an existing version is reported as unchanged.
 */
export async function importSpec(
  projectId: string,
  opts: { ref?: string; userId: string | null },
): Promise<ImportResult> {
  const c = await requireConnection(projectId);
  await assertProjectWritable(projectId);
  const token = tokenOf(c);
  let sha: string;
  let content: string;
  try {
    const commit = (await (
      await githubRequest(`${repoPath(c)}/commits/${enc(opts.ref ?? c.branch)}`, token)
    ).json()) as {
      sha: string;
    };
    sha = commit.sha;
  } catch (err) {
    throw explain(err, `Branch or commit "${opts.ref ?? c.branch}"`);
  }
  try {
    content = await (
      await githubRequest(
        `${repoPath(c)}/contents/${contentPath(c.specPath)}?ref=${sha}`,
        token,
        'application/vnd.github.raw+json',
      )
    ).text();
  } catch (err) {
    throw explain(err, `${c.specPath} at ${sha.slice(0, 7)}`);
  }

  const spec = await loadOrReject(content);
  const markSynced = () =>
    prisma.githubConnection.update({
      where: { projectId },
      data: { lastSyncedSha: sha, lastSyncedAt: new Date() },
    });
  const duplicate = await findDuplicate(projectId, spec.checksum);
  if (duplicate) {
    await markSynced();
    return { status: 'unchanged', sha, version: { id: duplicate.id, label: duplicate.label } };
  }
  const { version, release } = await ingestVersion({
    projectId,
    userId: opts.userId,
    content,
    source: 'GITHUB',
    sourceRef: sha,
    labelSuffix: sha.slice(0, 7),
    notes: `Imported from ${c.owner}/${c.repo}@${c.branch} (${sha.slice(0, 7)}), ${c.specPath}`,
  });
  await markSynced();
  return {
    status: 'created',
    sha,
    version: { id: version.id, label: version.label },
    comparison: release,
  };
}

// ---------- OAuth connect (private repositories) ----------

export const CONNECT_COOKIE = 'ag_gh_connect';
const CONNECT_SCOPES = ['repo'];
const cookieOptions = () =>
  ({
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    path: '/api/auth/github',
    maxAge: 10 * 60 * 1000,
  }) as const;

const signState = (payload: string) =>
  createHmac('sha256', config.JWT_ACCESS_SECRET)
    .update(`github-connect.${payload}`)
    .digest('base64url');

/**
 * Starts the OAuth flow that gives the connection a token. The state names the project and user and
 * is signed; a nonce in an httpOnly cookie ties it to this browser, so a link crafted by someone else
 * cannot attach the victim's GitHub token to the attacker's project.
 */
export async function startConnectOAuth(res: Response, projectId: string, userId: string) {
  if (!config.githubEnabled)
    throw AppError.notFound('GitHub OAuth is not configured on this server');
  await requireConnection(projectId);
  const nonce = randomToken(16);
  const payload = Buffer.from(
    JSON.stringify({ p: projectId, u: userId, n: nonce, t: Date.now() }),
  ).toString('base64url');
  res.cookie(CONNECT_COOKIE, nonce, cookieOptions());
  return githubAuthorizeUrl(`connect.${payload}.${signState(payload)}`, CONNECT_SCOPES);
}

export const isConnectState = (state: unknown): state is string =>
  typeof state === 'string' && state.startsWith('connect.');

/** Handles the OAuth callback for a `connect.` state and redirects back to the project's integrations page. */
export async function finishConnectOAuth(req: Request, res: Response) {
  const { code, state, error } = req.query as Record<string, string | undefined>;
  const nonce: string | undefined = req.cookies?.[CONNECT_COOKIE];
  res.clearCookie(CONNECT_COOKIE, cookieOptions());
  const [, payload = '', sig = ''] = (state ?? '').split('.');
  let claims: { p: string; u: string; n: string; t: number } | null = null;
  if (payload && safeEqual(sig, signState(payload))) {
    try {
      claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    } catch {
      claims = null;
    }
  }
  const back = (params: Record<string, string>) => {
    const url = new URL(
      claims ? `/projects/${claims.p}/integrations` : '/projects',
      config.FRONTEND_URL,
    );
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    res.redirect(url.toString());
  };

  if (!claims || !nonce || !safeEqual(nonce, claims.n) || Date.now() - claims.t > 10 * 60 * 1000) {
    return back({
      github: 'error',
      message: 'The GitHub authorization expired or was tampered with. Please try again.',
    });
  }
  if (error || !code)
    return back({ github: 'error', message: 'GitHub authorization was cancelled' });

  try {
    // The user must still be able to manage the project (roles can change during the redirect).
    const [user, member] = await Promise.all([
      prisma.user.findUnique({ where: { id: claims.u }, select: { role: true, isActive: true } }),
      prisma.projectMember.findUnique({
        where: { projectId_userId: { projectId: claims.p, userId: claims.u } },
        select: { role: true },
      }),
    ]);
    const allowed =
      user?.isActive &&
      (user.role === 'ADMIN' || member?.role === 'OWNER' || member?.role === 'MAINTAINER');
    if (!allowed)
      return back({ github: 'error', message: 'You can no longer manage this project' });
    const { accessToken } = await exchangeCodeForToken(code);
    await prisma.githubConnection.update({
      where: { projectId: claims.p },
      data: { accessToken: encrypt(accessToken), tokenKind: 'OAUTH' },
    });
    await recordAudit(req, {
      action: 'github.authorized',
      actorId: claims.u,
      entityType: 'GithubConnection',
      projectId: claims.p,
    });
    back({ github: 'connected' });
  } catch (err) {
    logger.warn({ err }, 'GitHub connect callback failed');
    back({
      github: 'error',
      message: err instanceof AppError ? err.message : 'GitHub authorization failed',
    });
  }
}

// ---------- Inbound push webhook ----------

export function verifyGithubSignature(secret: string, raw: Buffer, header: string | undefined) {
  if (!header?.startsWith('sha256=')) return false;
  const expected = `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
  return safeEqual(header, expected);
}

interface PushPayload {
  ref?: string;
  after?: string;
  deleted?: boolean;
  commits?: { added?: string[]; modified?: string[] }[];
  head_commit?: { added?: string[]; modified?: string[] } | null;
}

/** Decides what a verified push event means for the connection, importing when the spec changed. */
export async function handlePush(connectionId: string, push: PushPayload) {
  const c = await prisma.githubConnection.findUniqueOrThrow({
    where: { id: connectionId },
    select: {
      projectId: true,
      branch: true,
      specPath: true,
      autoImport: true,
      project: { select: { archivedAt: true } },
    },
  });
  if (push.ref !== `refs/heads/${c.branch}`)
    return { status: 'ignored' as const, reason: `not the ${c.branch} branch` };
  if (push.deleted || !push.after || /^0+$/.test(push.after))
    return { status: 'ignored' as const, reason: 'branch deleted' };
  if (!c.autoImport) return { status: 'ignored' as const, reason: 'automatic import is off' };
  if (c.project.archivedAt) return { status: 'ignored' as const, reason: 'project is archived' };
  const commits = [...(push.commits ?? []), ...(push.head_commit ? [push.head_commit] : [])];
  const touched = commits.some((x) =>
    [...(x.added ?? []), ...(x.modified ?? [])].includes(c.specPath),
  );
  if (!touched) return { status: 'ignored' as const, reason: `${c.specPath} did not change` };
  return importSpec(c.projectId, { ref: push.after, userId: null });
}
