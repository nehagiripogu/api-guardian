import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { analyzeImpact } from '../../engine/impact';
import { buildCheckReport } from '../../engine/report';
import type { NormalizedSpec } from '../../engine/types';
import { config } from '../../lib/config';
import { AppError } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { requireApiKey } from '../apikeys/service';
import { recordAudit } from '../audit/service';
import { consumersForImpact } from '../consumers/service';
import { assertProjectWritable } from '../projects/service';
import { ingestVersion } from '../versions/ingest';
import { findDuplicate, loadOrReject } from '../versions/service';

const checkSchema = z.object({
  content: z.string().min(1, 'content is required'),
  /** Version label to compare against; defaults to the latest version. */
  base: z.string().trim().max(100).optional(),
  /** Store the spec as a new version (source CI) after checking it. */
  upload: z.boolean().default(false),
  label: z.string().trim().min(1).max(100).optional(),
  notes: z.string().trim().max(5000).optional(),
  /** Commit SHA or ref the spec came from, recorded with an uploaded version. */
  sourceRef: z.string().trim().max(255).optional(),
});

const limiter = rateLimit({
  windowMs: 60_000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => config.isTest,
  handler: (_req, res) => {
    res.status(429).json({
      error: { code: 'RATE_LIMITED', message: 'Too many CI requests, try again shortly' },
    });
  },
});

/** `/api/ci`: endpoints for CI pipelines, authenticated with a project API key. */
export const ciRouter = Router();
ciRouter.use(limiter, requireApiKey);

const frontendUrl = () => config.FRONTEND_URL.replace(/\/$/, '');

ciRouter.post('/check', async (req, res) => {
  const { projectId } = req.apiKey!;
  const input = checkSchema.parse(req.body);
  const project = await prisma.project.findUniqueOrThrow({
    where: { id: projectId },
    select: { id: true, name: true, slug: true, archivedAt: true },
  });
  const spec = await loadOrReject(input.content);

  const base = await prisma.apiVersion.findFirst({
    where: { projectId, ...(input.base && { label: input.base }) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, label: true, normalized: true },
  });
  if (input.base && !base)
    throw AppError.notFound(`No version labelled "${input.base}" in ${project.name}`);

  const consumers = await consumersForImpact(projectId);
  const targetLabel = input.label ?? (spec.apiVersion || 'new spec');
  const report = base
    ? buildCheckReport({
        base: { label: base.label, spec: base.normalized as unknown as NormalizedSpec },
        target: { label: targetLabel, spec: spec.normalized },
        impact: (changes) => analyzeImpact(changes, consumers),
      })
    : null;

  let upload: Record<string, unknown> | null = null;
  if (input.upload) {
    await assertProjectWritable(projectId);
    const duplicate = await findDuplicate(projectId, spec.checksum);
    if (duplicate) {
      upload = { status: 'duplicate', version: { id: duplicate.id, label: duplicate.label } };
    } else {
      const { version, release } = await ingestVersion({
        projectId,
        userId: null,
        content: input.content,
        label: input.label,
        notes: input.notes,
        source: 'CI',
        sourceRef: input.sourceRef,
        labelSuffix: input.sourceRef?.slice(0, 7),
      });
      upload = {
        status: 'created',
        version: { id: version.id, label: version.label },
        url: release?.url ?? `${frontendUrl()}/projects/${projectId}/versions/${version.id}`,
      };
      await recordAudit(req, {
        action: 'version.uploaded',
        actorId: null,
        entityType: 'ApiVersion',
        entityId: version.id,
        projectId,
        metadata: {
          label: version.label,
          source: 'CI',
          apiKey: req.apiKey!.name,
          sourceRef: input.sourceRef ?? null,
        },
      });
    }
  }

  res.json({
    project: { id: project.id, name: project.name, slug: project.slug },
    base: base ? { id: base.id, label: base.label } : null,
    target: { label: targetLabel, title: spec.title },
    // With no earlier version there is nothing to break: the check passes.
    verdict: report?.verdict ?? 'NO_BASELINE',
    score: report?.score ?? null,
    summary: report?.summary ?? null,
    changes: report?.changes ?? [],
    impact: report?.impact ?? null,
    markdown:
      report?.markdown ??
      `## API Guardian\n\nNo earlier version of ${project.name} to compare with yet${input.upload ? '; this spec is now the first version' : ''}.\n`,
    warnings: spec.warnings,
    upload,
  });
});
