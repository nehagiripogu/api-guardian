import type { User } from '@prisma/client';
import { Router, type CookieOptions, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { config } from '../../lib/config';
import { encrypt, randomToken, safeEqual } from '../../lib/crypto';
import { AppError } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { prisma } from '../../lib/prisma';
import { requireAuth } from '../../middleware/auth';
import { recordAudit } from '../audit/service';
import { finishConnectOAuth, isConnectState } from '../github/service';
import { exchangeCodeForToken, fetchGithubProfile, githubAuthorizeUrl, OAUTH_STATE_COOKIE } from './github';
import { changePasswordSchema, loginSchema, registerSchema, updateProfileSchema } from './schemas';
import {
  changePassword,
  registerUser,
  toPublicUser,
  touchLogin,
  upsertGithubUser,
  verifyCredentials,
} from './service';
import {
  issueRefreshToken,
  REFRESH_COOKIE,
  revokeAllForUser,
  revokeRefreshToken,
  rotateRefreshToken,
  signAccessToken,
} from './tokens';

export const authRouter = Router();

const credentialLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => config.isTest,
  handler: (_req, res) => {
    res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many attempts, try again later' } });
  },
});

function refreshCookieOptions(expires?: Date): CookieOptions {
  return {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    path: '/api/auth',
    expires,
  };
}

function clientInfo(req: Request) {
  return { userAgent: req.get('user-agent'), ip: req.ip };
}

/** Starts a new session: refresh cookie + access token in the body. */
async function startSession(req: Request, res: Response, user: User) {
  const { token, expiresAt } = await issueRefreshToken(user.id, clientInfo(req));
  res.cookie(REFRESH_COOKIE, token, refreshCookieOptions(expiresAt));
  return { user: toPublicUser(user), accessToken: signAccessToken(user) };
}

authRouter.get('/providers', (_req, res) => {
  res.json({ password: true, github: config.githubEnabled });
});

authRouter.post('/register', credentialLimiter, async (req, res) => {
  const input = registerSchema.parse(req.body);
  const user = await registerUser(input);
  await recordAudit(req, { action: 'auth.register', entityType: 'User', entityId: user.id, actorId: user.id, metadata: { role: user.role } });
  res.status(201).json(await startSession(req, res, user));
});

authRouter.post('/login', credentialLimiter, async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);
  const result = await verifyCredentials(email, password);
  if ('failure' in result) {
    await recordAudit(req, {
      action: 'auth.login_failed',
      entityType: 'User',
      entityId: result.user?.id,
      actorId: null, // unauthenticated: we know which account was targeted, not who tried
      metadata: { email, reason: result.failure },
    });
    if (result.failure === 'disabled') throw AppError.forbidden('This account has been disabled');
    throw AppError.unauthorized('Invalid email or password');
  }
  const user = await touchLogin(result.user.id);
  await recordAudit(req, { action: 'auth.login', entityType: 'User', entityId: user.id, actorId: user.id, metadata: { method: 'password' } });
  res.json(await startSession(req, res, user));
});

authRouter.post('/refresh', async (req, res) => {
  const token: string | undefined = req.cookies?.[REFRESH_COOKIE];
  if (!token) throw AppError.unauthorized('No active session');

  const result = await rotateRefreshToken(token, clientInfo(req));
  if (!result.ok) {
    res.clearCookie(REFRESH_COOKIE, refreshCookieOptions());
    if (result.reason === 'reused') {
      await recordAudit(req, {
        action: 'auth.refresh_token_reuse',
        entityType: 'User',
        entityId: result.userId,
        actorId: result.userId ?? null,
      });
    }
    throw AppError.unauthorized('Session expired, please sign in again');
  }

  const user = await prisma.user.findUnique({ where: { id: result.userId } });
  if (!user || !user.isActive) {
    await revokeRefreshToken(result.token);
    res.clearCookie(REFRESH_COOKIE, refreshCookieOptions());
    throw AppError.unauthorized('Account is disabled or no longer exists');
  }
  res.cookie(REFRESH_COOKIE, result.token, refreshCookieOptions(result.expiresAt));
  res.json({ user: toPublicUser(user), accessToken: signAccessToken(user) });
});

authRouter.post('/logout', async (req, res) => {
  const token: string | undefined = req.cookies?.[REFRESH_COOKIE];
  if (token) await revokeRefreshToken(token);
  res.clearCookie(REFRESH_COOKIE, refreshCookieOptions());
  res.status(204).end();
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
  res.json({ user: toPublicUser(user) });
});

authRouter.patch('/me', requireAuth, async (req, res) => {
  const { name } = updateProfileSchema.parse(req.body);
  const user = await prisma.user.update({ where: { id: req.user!.id }, data: { name } });
  await recordAudit(req, { action: 'user.profile_updated', entityType: 'User', entityId: user.id });
  res.json({ user: toPublicUser(user) });
});

authRouter.post('/me/password', requireAuth, credentialLimiter, async (req, res) => {
  const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
  await changePassword(req.user!.id, currentPassword, newPassword);
  // Sign out every other session; the caller gets a fresh one.
  await revokeAllForUser(req.user!.id);
  await recordAudit(req, { action: 'user.password_changed', entityType: 'User', entityId: req.user!.id });
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
  res.json(await startSession(req, res, user));
});

// ---------- GitHub OAuth ----------

function requireGithub() {
  if (!config.githubEnabled) throw AppError.notFound('GitHub sign-in is not configured');
}

function oauthStateCookieOptions(): CookieOptions {
  return { httpOnly: true, secure: config.cookieSecure, sameSite: 'lax', path: '/api/auth/github', maxAge: 10 * 60 * 1000 };
}

function redirectToFrontend(res: Response, params: Record<string, string>) {
  const url = new URL('/auth/callback', config.FRONTEND_URL);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  res.redirect(url.toString());
}

authRouter.get('/github', (_req, res) => {
  requireGithub();
  const state = randomToken(24);
  res.cookie(OAUTH_STATE_COOKIE, state, oauthStateCookieOptions());
  res.redirect(githubAuthorizeUrl(state));
});

authRouter.get('/github/callback', async (req, res) => {
  requireGithub();
  // The same registered callback also finishes connecting a project to a repository.
  if (isConnectState(req.query.state)) return finishConnectOAuth(req, res);
  const { code, state, error } = req.query as Record<string, string | undefined>;
  const expectedState: string | undefined = req.cookies?.[OAUTH_STATE_COOKIE];
  res.clearCookie(OAUTH_STATE_COOKIE, oauthStateCookieOptions());

  if (error) return redirectToFrontend(res, { error: 'GitHub sign-in was cancelled' });
  if (!code || !state || !expectedState || !safeEqual(state, expectedState)) {
    return redirectToFrontend(res, { error: 'Sign-in session expired or was tampered with. Please try again.' });
  }

  try {
    const { accessToken } = await exchangeCodeForToken(code);
    const profile = await fetchGithubProfile(accessToken);
    const { user, created } = await upsertGithubUser(profile, encrypt(accessToken));
    if (!user.isActive) return redirectToFrontend(res, { error: 'This account has been disabled' });

    await recordAudit(req, {
      action: created ? 'auth.register' : 'auth.login',
      entityType: 'User',
      entityId: user.id,
      actorId: user.id,
      metadata: { method: 'github', githubLogin: profile.login },
    });
    const { token, expiresAt } = await issueRefreshToken(user.id, clientInfo(req));
    res.cookie(REFRESH_COOKIE, token, refreshCookieOptions(expiresAt));
    redirectToFrontend(res, { status: 'ok' });
  } catch (err) {
    logger.warn({ err }, 'GitHub OAuth callback failed');
    const message = err instanceof AppError ? err.message : 'GitHub sign-in failed';
    redirectToFrontend(res, { error: message });
  }
});
