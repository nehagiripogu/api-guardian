import type { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { requireAuth, requireRole } from '../../middleware/auth';

export const auditRouter = Router();
auditRouter.use(requireAuth, requireRole('ADMIN'));

const querySchema = z.object({
  action: z.string().trim().max(100).optional(),
  actorId: z.string().trim().max(50).optional(),
  projectId: z.string().trim().max(50).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

auditRouter.get('/', async (req, res) => {
  const q = querySchema.parse(req.query);
  const where: Prisma.AuditLogWhereInput = {
    // A trailing "." filters a whole namespace, e.g. "auth." matches auth.login, auth.register…
    ...(q.action && (q.action.endsWith('.') ? { action: { startsWith: q.action } } : { action: q.action })),
    ...(q.actorId && { actorId: q.actorId }),
    ...(q.projectId && { projectId: q.projectId }),
    ...((q.from || q.to) && { createdAt: { gte: q.from, lte: q.to } }),
  };
  const [total, logs] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      include: { actor: { select: { id: true, name: true, email: true } } },
    }),
  ]);
  res.json({ data: logs, page: q.page, pageSize: q.pageSize, total });
});

/** Distinct action names, for the filter dropdown. */
auditRouter.get('/actions', async (_req, res) => {
  const rows = await prisma.auditLog.findMany({ distinct: ['action'], select: { action: true }, orderBy: { action: 'asc' } });
  res.json({ actions: rows.map((r) => r.action) });
});
