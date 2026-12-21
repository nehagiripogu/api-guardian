import type { User } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { config } from '../../lib/config';
import { randomToken, sha256 } from '../../lib/crypto';
import { AppError } from '../../lib/errors';
import { prisma } from '../../lib/prisma';

export const REFRESH_COOKIE = 'ag_refresh';

interface AccessPayload {
  sub: string;
  role: User['role'];
}

export function signAccessToken(user: Pick<User, 'id' | 'role'>): string {
  return jwt.sign({ role: user.role } satisfies Omit<AccessPayload, 'sub'>, config.JWT_ACCESS_SECRET, {
    subject: user.id,
    expiresIn: config.ACCESS_TOKEN_TTL_SECONDS,
    issuer: 'api-guardian',
  });
}

export function verifyAccessToken(token: string): AccessPayload {
  try {
    const decoded = jwt.verify(token, config.JWT_ACCESS_SECRET, { issuer: 'api-guardian' });
    if (typeof decoded === 'string' || !decoded.sub) throw new Error('bad payload');
    return { sub: decoded.sub, role: decoded.role as User['role'] };
  } catch {
    throw AppError.unauthorized('Invalid or expired access token');
  }
}

interface ClientInfo {
  userAgent?: string;
  ip?: string;
}

/** Issues a new opaque refresh token. Only its SHA-256 is stored. */
export async function issueRefreshToken(userId: string, client: ClientInfo, family = randomToken(16)) {
  const token = randomToken(48);
  const expiresAt = new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
  await prisma.refreshToken.create({
    data: {
      userId,
      family,
      tokenHash: sha256(token),
      expiresAt,
      userAgent: client.userAgent?.slice(0, 500),
      ip: client.ip?.slice(0, 64),
    },
  });
  return { token, expiresAt };
}

export type RotateResult =
  | { ok: true; userId: string; token: string; expiresAt: Date }
  | { ok: false; reason: 'unknown' | 'expired' | 'reused'; userId?: string };

/**
 * Rotation with reuse detection: presenting an already-revoked token means it was stolen
 * (or replayed), so every token in that family is revoked and the user must sign in again.
 */
export async function rotateRefreshToken(token: string, client: ClientInfo): Promise<RotateResult> {
  const existing = await prisma.refreshToken.findUnique({ where: { tokenHash: sha256(token) } });
  if (!existing) return { ok: false, reason: 'unknown' };

  if (existing.revokedAt) {
    await revokeFamily(existing.family);
    return { ok: false, reason: 'reused', userId: existing.userId };
  }
  if (existing.expiresAt <= new Date()) {
    await prisma.refreshToken.update({ where: { id: existing.id }, data: { revokedAt: new Date() } });
    return { ok: false, reason: 'expired', userId: existing.userId };
  }

  // Conditional update guards against two concurrent refreshes both succeeding.
  const { count } = await prisma.refreshToken.updateMany({
    where: { id: existing.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (count === 0) {
    await revokeFamily(existing.family);
    return { ok: false, reason: 'reused', userId: existing.userId };
  }

  const next = await issueRefreshToken(existing.userId, client, existing.family);
  return { ok: true, userId: existing.userId, ...next };
}

export async function revokeRefreshToken(token: string) {
  await prisma.refreshToken.updateMany({
    where: { tokenHash: sha256(token), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function revokeFamily(family: string) {
  await prisma.refreshToken.updateMany({ where: { family, revokedAt: null }, data: { revokedAt: new Date() } });
}

export async function revokeAllForUser(userId: string) {
  await prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
}
