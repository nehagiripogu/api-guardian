import type { NextFunction, Request, Response } from 'express';
import { randomToken, sha256 } from '../../lib/crypto';
import { AppError } from '../../lib/errors';
import { prisma } from '../../lib/prisma';

/** Keys look like `agk_<random>`; only their SHA-256 is stored, plus a short prefix for display. */
export const KEY_PREFIX = 'agk_';
const PREFIX_LENGTH = 12;

const keySelect = {
  id: true,
  name: true,
  prefix: true,
  lastUsedAt: true,
  revokedAt: true,
  createdAt: true,
  createdBy: { select: { id: true, name: true } },
} as const;

export async function listApiKeys(projectId: string) {
  return prisma.apiKey.findMany({
    where: { projectId },
    orderBy: [{ revokedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }],
    select: keySelect,
  });
}

export async function createApiKey(projectId: string, name: string, userId: string) {
  const key = `${KEY_PREFIX}${randomToken(32)}`;
  const apiKey = await prisma.apiKey.create({
    data: {
      projectId,
      name,
      prefix: key.slice(0, PREFIX_LENGTH),
      keyHash: sha256(key),
      createdById: userId,
    },
    select: keySelect,
  });
  // The full key is returned once and never again.
  return { apiKey, key };
}

/** Revoking keeps the row (and its last-used time) for the audit trail. */
export async function revokeApiKey(projectId: string, id: string) {
  const key = await prisma.apiKey.findFirst({
    where: { id, projectId },
    select: { id: true, revokedAt: true },
  });
  if (!key) throw AppError.notFound('API key not found');
  if (key.revokedAt) return prisma.apiKey.findUniqueOrThrow({ where: { id }, select: keySelect });
  return prisma.apiKey.update({
    where: { id },
    data: { revokedAt: new Date() },
    select: keySelect,
  });
}

/** Authenticates CI requests with `Authorization: Bearer agk_…` (or `X-Api-Key`). */
export async function requireApiKey(req: Request, _res: Response, next: NextFunction) {
  const header = req.get('authorization');
  const raw = header?.startsWith('Bearer ') ? header.slice(7).trim() : req.get('x-api-key')?.trim();
  if (!raw || !raw.startsWith(KEY_PREFIX)) {
    throw new AppError(
      401,
      'UNAUTHENTICATED',
      'Send a project API key as "Authorization: Bearer agk_…"',
    );
  }
  const key = await prisma.apiKey.findUnique({
    where: { keyHash: sha256(raw) },
    select: { id: true, name: true, projectId: true, revokedAt: true, lastUsedAt: true },
  });
  if (!key || key.revokedAt)
    throw new AppError(401, 'INVALID_API_KEY', 'This API key is invalid or has been revoked');
  // Record use at most once a minute to avoid a write on every request.
  if (!key.lastUsedAt || Date.now() - key.lastUsedAt.getTime() > 60_000) {
    await prisma.apiKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } });
  }
  req.apiKey = { id: key.id, projectId: key.projectId, name: key.name };
  next();
}
