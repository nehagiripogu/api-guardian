import { Router } from 'express';
import { requireProjectRole } from '../../middleware/auth';
import { listComparisons } from './service';

// Mounted at /api/projects/:projectId/comparisons (requireAuth already applied by the parent).
export const comparisonsRouter = Router({ mergeParams: true });

/** Stored comparisons (score history), most recent target version first. */
comparisonsRouter.get('/', requireProjectRole('VIEWER'), async (req, res) => {
  res.json({ data: await listComparisons(req.params.projectId as string) });
});
