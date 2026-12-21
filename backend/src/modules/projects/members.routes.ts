import { Router } from 'express';
import { AppError } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { requireProjectRole } from '../../middleware/auth';
import { recordAudit } from '../audit/service';
import { addMemberSchema, updateMemberSchema } from './schemas';
import { assertKeepsAnOwner, assertProjectWritable } from './service';

// Mounted at /api/projects/:projectId/members (requireAuth already applied by the parent).
export const membersRouter = Router({ mergeParams: true });

const memberSelect = {
  id: true,
  role: true,
  createdAt: true,
  user: { select: { id: true, name: true, email: true, avatarUrl: true } },
} as const;

const ids = (params: Record<string, unknown>) => ({
  projectId: params.projectId as string,
  memberId: params.memberId as string,
});

membersRouter.get('/', requireProjectRole('VIEWER'), async (req, res) => {
  const { projectId } = ids(req.params);
  const members = await prisma.projectMember.findMany({
    where: { projectId },
    select: memberSelect,
    orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
  });
  res.json({ data: members });
});

membersRouter.post('/', requireProjectRole('OWNER'), async (req, res) => {
  const { projectId } = ids(req.params);
  const { email, role } = addMemberSchema.parse(req.body);
  await assertProjectWritable(projectId);

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !user.isActive) {
    throw AppError.notFound('No active API Guardian account uses that email. Ask them to sign up first.');
  }
  const existing = await prisma.projectMember.findUnique({ where: { projectId_userId: { projectId, userId: user.id } } });
  if (existing) throw AppError.conflict(`${user.name} is already a member of this project`);

  const member = await prisma.projectMember.create({
    data: { projectId, userId: user.id, role },
    select: memberSelect,
  });
  await recordAudit(req, {
    action: 'project.member_added',
    entityType: 'ProjectMember',
    entityId: member.id,
    projectId,
    metadata: { userId: user.id, email: user.email, role },
  });
  res.status(201).json({ member });
});

membersRouter.patch('/:memberId', requireProjectRole('OWNER'), async (req, res) => {
  const { projectId, memberId } = ids(req.params);
  const { role } = updateMemberSchema.parse(req.body);
  await assertProjectWritable(projectId);
  const before = await assertKeepsAnOwner(projectId, memberId, role);

  const member = await prisma.projectMember.update({ where: { id: memberId }, data: { role }, select: memberSelect });
  await recordAudit(req, {
    action: 'project.member_role_changed',
    entityType: 'ProjectMember',
    entityId: memberId,
    projectId,
    metadata: { userId: member.user.id, email: member.user.email, from: before.role, to: role },
  });
  res.json({ member });
});

/** Owners can remove anyone; any member can remove themselves (leave the project). */
membersRouter.delete('/:memberId', requireProjectRole('VIEWER'), async (req, res) => {
  const { projectId, memberId } = ids(req.params);
  const target = await prisma.projectMember.findFirst({ where: { id: memberId, projectId }, select: memberSelect });
  if (!target) throw AppError.notFound('Member not found');

  const isSelf = target.user.id === req.user!.id;
  if (!isSelf && req.projectRole !== 'OWNER') throw AppError.forbidden('Only project owners can remove members');
  await assertProjectWritable(projectId);
  await assertKeepsAnOwner(projectId, memberId, null);

  await prisma.projectMember.delete({ where: { id: memberId } });
  await recordAudit(req, {
    action: isSelf ? 'project.member_left' : 'project.member_removed',
    entityType: 'ProjectMember',
    entityId: memberId,
    projectId,
    metadata: { userId: target.user.id, email: target.user.email, role: target.role },
  });
  res.status(204).end();
});
