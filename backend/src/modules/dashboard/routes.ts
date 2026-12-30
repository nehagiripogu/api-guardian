import { Router } from 'express';
import { z } from 'zod';
import { ChangeClassification, Severity } from '@prisma/client';
import { requireAuth, requireProjectRole } from '../../middleware/auth';
import { globalDashboard, listChanges, projectDashboard } from './service';

/** `GET /api/dashboard`: overview across the user's projects. */
export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);
dashboardRouter.get('/', async (req, res) => {
  res.json(await globalDashboard(req.user!));
});

/** Mounted at `/api/projects/:projectId/dashboard`. */
export const projectDashboardRouter = Router({ mergeParams: true });
projectDashboardRouter.get('/', requireProjectRole('VIEWER'), async (req, res) => {
  res.json(await projectDashboard(req.params.projectId as string, req.user!.id));
});

/** Comma-separated list (`?severity=CRITICAL,HIGH`) or repeated parameter. */
const list = <T extends z.ZodType<string, string>>(item: T) =>
  z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) =>
      v === undefined
        ? undefined
        : (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean),
    )
    .pipe(z.array(item).optional());

const changesQuery = z.object({
  classification: list(z.nativeEnum(ChangeClassification)),
  severity: list(z.nativeEnum(Severity)),
  version: z.string().max(64).optional(),
  q: z.string().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

/** Mounted at `/api/projects/:projectId/changes`: every change across the upload history. */
export const projectChangesRouter = Router({ mergeParams: true });
projectChangesRouter.get('/', requireProjectRole('VIEWER'), async (req, res) => {
  const { version, ...q } = changesQuery.parse(req.query);
  res.json(
    await listChanges(req.params.projectId as string, req.user!.id, { ...q, versionId: version }),
  );
});
