import type { ProjectRole, UserRole } from '@prisma/client';
import type { RequestHandler } from 'express';
import { AppError } from '../lib/errors';
import { prisma } from '../lib/prisma';
import { verifyAccessToken } from '../modules/auth/tokens';

/** Verifies the Bearer access token and loads the (still active) user onto req.user. */
export const requireAuth: RequestHandler = async (req, _res, next) => {
  const header = req.get('authorization');
  if (!header?.startsWith('Bearer ')) throw AppError.unauthorized();
  const { sub } = verifyAccessToken(header.slice(7));

  const user = await prisma.user.findUnique({
    where: { id: sub },
    select: { id: true, email: true, name: true, role: true, isActive: true },
  });
  if (!user || !user.isActive) throw AppError.unauthorized('Account is disabled or no longer exists');

  req.user = { id: user.id, email: user.email, name: user.name, role: user.role };
  next();
};

export function requireRole(...roles: UserRole[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) throw AppError.unauthorized();
    if (!roles.includes(req.user.role)) throw AppError.forbidden();
    next();
  };
}

const PROJECT_ROLE_RANK: Record<ProjectRole, number> = { VIEWER: 1, MAINTAINER: 2, OWNER: 3 };

export function hasProjectRole(actual: ProjectRole, minimum: ProjectRole): boolean {
  return PROJECT_ROLE_RANK[actual] >= PROJECT_ROLE_RANK[minimum];
}

/**
 * Requires membership of the project in req.params[param] with at least `minimum` role.
 * Platform admins act as OWNER everywhere. Non-members get 404 so project IDs don't leak.
 */
export function requireProjectRole(minimum: ProjectRole, param = 'projectId'): RequestHandler {
  return async (req, _res, next) => {
    if (!req.user) throw AppError.unauthorized();
    const projectId = req.params[param];
    if (typeof projectId !== 'string' || !projectId) {
      throw AppError.badRequest(`Missing route parameter ${param}`);
    }

    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, members: { where: { userId: req.user.id }, select: { role: true } } },
    });
    if (!project) throw AppError.notFound('Project not found');

    const role: ProjectRole | undefined =
      req.user.role === 'ADMIN' ? 'OWNER' : project.members[0]?.role;
    if (!role) throw AppError.notFound('Project not found');
    if (!hasProjectRole(role, minimum)) {
      throw AppError.forbidden(`This action requires the ${minimum} role on this project`);
    }
    req.projectRole = role;
    next();
  };
}
