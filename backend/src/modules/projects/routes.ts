import { Router } from 'express';
import { AppError } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { requireAuth, requireProjectRole } from '../../middleware/auth';
import { recordAudit } from '../audit/service';
import { apiKeysRouter } from '../apikeys/routes';
import { compareRouter } from '../compare/routes';
import { comparisonsRouter } from '../comparisons/routes';
import { consumersRouter } from '../consumers/routes';
import { projectChangesRouter, projectDashboardRouter } from '../dashboard/routes';
import { projectGithubRouter } from '../github/routes';
import { versionsRouter } from '../versions/routes';
import { webhooksRouter } from '../webhooks/routes';
import { membersRouter } from './members.routes';
import {
  deleteProjectSchema,
  listProjectsQuery,
  projectInputSchema,
  projectUpdateSchema,
} from './schemas';
import {
  assertProjectWritable,
  createProject,
  getProject,
  listProjects,
  toProjectDto,
} from './service';

export const projectsRouter = Router();
projectsRouter.use(requireAuth);

const pid = (params: Record<string, unknown>) => params.projectId as string;

projectsRouter.get('/', async (req, res) => {
  const query = listProjectsQuery.parse(req.query);
  res.json({ data: await listProjects(req.user!, query) });
});

projectsRouter.post('/', async (req, res) => {
  const input = projectInputSchema.parse(req.body);
  const project = await createProject(req.user!, input);
  await recordAudit(req, {
    action: 'project.created',
    entityType: 'Project',
    entityId: project.id,
    projectId: project.id,
    metadata: { name: project.name, slug: project.slug },
  });
  res.status(201).json({ project: toProjectDto(project, 'OWNER') });
});

projectsRouter.get('/:projectId', requireProjectRole('VIEWER'), async (req, res) => {
  const project = await getProject(pid(req.params));
  res.json({ project: toProjectDto(project, req.projectRole!) });
});

projectsRouter.patch('/:projectId', requireProjectRole('MAINTAINER'), async (req, res) => {
  const projectId = pid(req.params);
  const changes = projectUpdateSchema.parse(req.body);
  await assertProjectWritable(projectId);
  const before = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
  await prisma.project.update({ where: { id: projectId }, data: changes });
  await recordAudit(req, {
    action: 'project.updated',
    entityType: 'Project',
    entityId: projectId,
    projectId,
    metadata: {
      before: { name: before.name, description: before.description },
      after: changes,
    },
  });
  res.json({ project: toProjectDto(await getProject(projectId), req.projectRole!) });
});

projectsRouter.post('/:projectId/archive', requireProjectRole('OWNER'), async (req, res) => {
  const projectId = pid(req.params);
  await prisma.project.update({ where: { id: projectId }, data: { archivedAt: new Date() } });
  await recordAudit(req, {
    action: 'project.archived',
    entityType: 'Project',
    entityId: projectId,
    projectId,
  });
  res.json({ project: toProjectDto(await getProject(projectId), req.projectRole!) });
});

projectsRouter.post('/:projectId/restore', requireProjectRole('OWNER'), async (req, res) => {
  const projectId = pid(req.params);
  await prisma.project.update({ where: { id: projectId }, data: { archivedAt: null } });
  await recordAudit(req, {
    action: 'project.restored',
    entityType: 'Project',
    entityId: projectId,
    projectId,
  });
  res.json({ project: toProjectDto(await getProject(projectId), req.projectRole!) });
});

/** Permanent. The caller must echo the project name back, mirroring the UI confirmation. */
projectsRouter.delete('/:projectId', requireProjectRole('OWNER'), async (req, res) => {
  const projectId = pid(req.params);
  const { confirm } = deleteProjectSchema.parse(req.body ?? {});
  const project = await prisma.project.findUniqueOrThrow({
    where: { id: projectId },
    include: { _count: { select: { versions: true, members: true } } },
  });
  if (confirm !== project.name)
    throw AppError.badRequest('Type the project name exactly to confirm deletion');

  await prisma.project.delete({ where: { id: projectId } });
  await recordAudit(req, {
    action: 'project.deleted',
    entityType: 'Project',
    entityId: projectId,
    projectId,
    metadata: {
      name: project.name,
      slug: project.slug,
      versions: project._count.versions,
      members: project._count.members,
    },
  });
  res.status(204).end();
});

projectsRouter.use('/:projectId/members', membersRouter);
projectsRouter.use('/:projectId/versions', versionsRouter);
projectsRouter.use('/:projectId/compare', compareRouter);
projectsRouter.use('/:projectId/comparisons', comparisonsRouter);
projectsRouter.use('/:projectId/consumers', consumersRouter);
projectsRouter.use('/:projectId/dashboard', projectDashboardRouter);
projectsRouter.use('/:projectId/changes', projectChangesRouter);
projectsRouter.use('/:projectId/webhooks', webhooksRouter);
projectsRouter.use('/:projectId/api-keys', apiKeysRouter);
projectsRouter.use('/:projectId/github', projectGithubRouter);
