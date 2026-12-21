import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { requireAuth, requireRole } from '../../middleware/auth';
import { recordAudit } from '../audit/service';
import { toPublicUser } from '../auth/service';
import { revokeAllForUser } from '../auth/tokens';

export const usersRouter = Router();
usersRouter.use(requireAuth);

const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

/** Admin user directory. */
usersRouter.get('/', requireRole('ADMIN'), async (req, res) => {
  const { search, page, pageSize } = listQuery.parse(req.query);
  const where: Prisma.UserWhereInput = search
    ? { OR: [{ email: { contains: search } }, { name: { contains: search } }] }
    : {};
  const [total, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({ where, orderBy: { createdAt: 'asc' }, skip: (page - 1) * pageSize, take: pageSize }),
  ]);
  res.json({
    data: users.map((u) => ({ ...toPublicUser(u), isActive: u.isActive })),
    page,
    pageSize,
    total,
  });
});

/** Lightweight lookup any signed-in user can use, e.g. to add project members by email. */
usersRouter.get('/lookup', async (req, res) => {
  const { email } = z.object({ email: z.string().trim().toLowerCase().email() }).parse(req.query);
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, name: true, email: true, avatarUrl: true, isActive: true },
  });
  if (!user || !user.isActive) throw AppError.notFound('No active user with that email');
  res.json({ user: { id: user.id, name: user.name, email: user.email, avatarUrl: user.avatarUrl } });
});

const updateSchema = z
  .object({ role: z.enum(['ADMIN', 'USER']).optional(), isActive: z.boolean().optional() })
  .refine((v) => v.role !== undefined || v.isActive !== undefined, 'Nothing to update');

usersRouter.patch('/:userId', requireRole('ADMIN'), async (req, res) => {
  const { userId } = req.params as { userId: string };
  const changes = updateSchema.parse(req.body);
  if (userId === req.user!.id) {
    throw AppError.badRequest('You cannot change your own role or status');
  }

  const target = await prisma.user.findUnique({ where: { id: userId } });
  if (!target) throw AppError.notFound('User not found');

  // Never leave the platform without an active admin.
  const losesAdmin =
    target.role === 'ADMIN' && target.isActive && (changes.role === 'USER' || changes.isActive === false);
  if (losesAdmin) {
    const activeAdmins = await prisma.user.count({ where: { role: 'ADMIN', isActive: true } });
    if (activeAdmins <= 1) throw AppError.badRequest('At least one active admin is required');
  }

  const user = await prisma.user.update({ where: { id: userId }, data: changes });
  if (changes.isActive === false) await revokeAllForUser(userId);

  await recordAudit(req, {
    action: 'user.updated',
    entityType: 'User',
    entityId: userId,
    metadata: {
      before: { role: target.role, isActive: target.isActive },
      after: { role: user.role, isActive: user.isActive },
    },
  });
  res.json({ user: { ...toPublicUser(user), isActive: user.isActive } });
});
