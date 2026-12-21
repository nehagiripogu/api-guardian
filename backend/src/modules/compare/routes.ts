import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { requireProjectRole } from '../../middleware/auth';
import { buildComparisonReport, reportFileBase, reportToCsv } from '../../engine/export';
import { buildMigrationGuide, guideToMarkdown } from '../../engine/guide';
import { config } from '../../lib/config';
import { recordAudit } from '../audit/service';
import { analyzeImpact } from '../../engine/impact';
import { compareVersions } from '../comparisons/service';
import { consumersForImpact } from '../consumers/service';
import { renderReportPdf } from '../reports/pdf';

// Mounted at /api/projects/:projectId/compare (requireAuth already applied by the parent).
export const compareRouter = Router({ mergeParams: true });

const query = z
  .object({
    base: z.string().min(1, 'Choose the base version'),
    target: z.string().min(1, 'Choose the target version'),
  })
  .refine((q) => q.base !== q.target, {
    message: 'Choose two different versions',
    path: ['target'],
  });

/**
 * Classified, scored comparison of two versions. The result is stored the first time a pair is
 * compared (and reused afterwards); archived projects are read-only, so there it is computed live.
 * Includes the impact on the project's registered consumers.
 */
async function compare(req: Request) {
  const projectId = req.params.projectId as string;
  const { base, target } = query.parse(req.query);
  const project = await prisma.project.findUniqueOrThrow({
    where: { id: projectId },
    select: { archivedAt: true },
  });
  return compareVersions(projectId, base, target, {
    store: !project.archivedAt,
    userId: req.user!.id,
  });
}

compareRouter.get('/', requireProjectRole('VIEWER'), async (req, res) => {
  const projectId = req.params.projectId as string;
  const result = await compare(req);
  // Consumers change independently of versions, so impact is always worked out fresh.
  const impact = analyzeImpact(result.changes, await consumersForImpact(projectId));
  res.json({ ...result, impact });
});

/**
 * Migration guide for upgrading clients from base to target: JSON by default, or Markdown with
 * `?format=markdown` (add `&download=1` to save it as a file).
 */
compareRouter.get('/guide', requireProjectRole('VIEWER'), async (req, res) => {
  const result = await compare(req);
  const guide = buildMigrationGuide({
    base: result.base.label,
    target: result.target.label,
    score: result.score,
    changes: result.changes,
  });
  if (req.query.format !== 'markdown') {
    res.json({ guide });
    return;
  }
  if (req.query.download) {
    const safe = (s: string) => s.replace(/[^\w.-]+/g, '_');
    res.attachment(`migration-${safe(result.base.label)}-to-${safe(result.target.label)}.md`);
  }
  res.type('text/markdown; charset=utf-8').send(guideToMarkdown(guide));
});

const reportQuery = z.object({ format: z.enum(['json', 'csv', 'pdf']).default('json') });
const CONTENT_TYPES = {
  json: 'application/json; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  pdf: 'application/pdf',
} as const;

/**
 * Downloadable report of a comparison: `?format=json` (full data, including impact and the
 * migration guide), `csv` (one row per change) or `pdf` (summary, score breakdown, impact, changes).
 * Always sent as an attachment.
 */
compareRouter.get('/report', requireProjectRole('VIEWER'), async (req, res) => {
  const projectId = req.params.projectId as string;
  const { format } = reportQuery.parse({ format: req.query.format });
  const result = await compare(req);
  const project = await prisma.project.findUniqueOrThrow({
    where: { id: projectId },
    select: { name: true, slug: true },
  });
  const report = buildComparisonReport({
    ...result,
    project,
    impact: analyzeImpact(result.changes, await consumersForImpact(projectId)),
    url: `${config.FRONTEND_URL.replace(/\/$/, '')}/projects/${projectId}/compare?base=${result.base.id}&target=${result.target.id}`,
  });

  let body: string | Buffer;
  if (format === 'pdf') body = await renderReportPdf(report);
  else if (format === 'csv') body = reportToCsv(report);
  else body = `${JSON.stringify(report, null, 2)}\n`;

  await recordAudit(req, {
    action: 'report.exported',
    entityType: 'Comparison',
    entityId: result.comparisonId,
    projectId,
    metadata: { format, base: result.base.label, target: result.target.label },
  });
  res.attachment(`api-guardian_${reportFileBase(report)}.${format}`);
  res.type(CONTENT_TYPES[format]).send(body);
});
