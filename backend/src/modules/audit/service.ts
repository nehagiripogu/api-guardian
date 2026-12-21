import type { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { logger } from '../../lib/logger';
import { prisma } from '../../lib/prisma';

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string | null;
  projectId?: string | null;
  actorId?: string | null;
  metadata?: Prisma.InputJsonValue;
}

/**
 * Records an audit event. Never throws: a failed audit write is logged but must not
 * turn a successful user action into an error.
 */
export async function recordAudit(req: Request | null, entry: AuditEntry): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        projectId: entry.projectId ?? null,
        actorId: entry.actorId !== undefined ? entry.actorId : (req?.user?.id ?? null),
        metadata: entry.metadata,
        ip: req?.ip?.slice(0, 64),
        userAgent: req?.get('user-agent')?.slice(0, 500),
      },
    });
  } catch (err) {
    logger.error({ err, action: entry.action }, 'Failed to write audit log');
  }
}
