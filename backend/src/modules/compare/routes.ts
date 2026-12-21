import { Router } from 'express';
import { z } from 'zod';
import { diffSpecs, ENGINE_VERSION, type DetectedChange } from '../../engine/diff';
import { classify, RULES_VERSION, summarizeClassified } from '../../engine/rules';
import type { NormalizedSpec } from '../../engine/types';
import { AppError } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { requireProjectRole } from '../../middleware/auth';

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
 * Live, classified diff of two versions of this project. Nothing is stored yet: stored comparisons
 * also need the compatibility score (Phase 7).
 */
compareRouter.get('/', requireProjectRole('VIEWER'), async (req, res) => {
  const projectId = req.params.projectId as string;
  const { base, target } = query.parse(req.query);

  const versions = await prisma.apiVersion.findMany({
    where: { projectId, id: { in: [base, target] } },
    select: {
      id: true,
      label: true,
      title: true,
      specVersion: true,
      createdAt: true,
      normalized: true,
    },
  });
  const a = versions.find((v) => v.id === base);
  const b = versions.find((v) => v.id === target);
  if (!a || !b) throw AppError.notFound('Version not found');

  const changes = diffSpecs(
    a.normalized as unknown as NormalizedSpec,
    b.normalized as unknown as NormalizedSpec,
  ).map(classify);
  const strip = ({ normalized: _n, ...meta }: typeof a) => meta;
  res.json({
    base: strip(a),
    target: strip(b),
    engineVersion: ENGINE_VERSION,
    rulesVersion: RULES_VERSION,
    summary: { ...summarize(changes), ...summarizeClassified(changes) },
    changes,
  });
});

function summarize(changes: DetectedChange[]) {
  const touched = new Set<string>();
  let added = 0;
  let removed = 0;
  for (const c of changes) {
    if (!c.operation) continue;
    if (c.ruleId === 'operation.added') added++;
    else if (c.ruleId === 'operation.removed') removed++;
    else touched.add(c.operation.key);
  }
  return {
    total: changes.length,
    apiWide: changes.filter((c) => !c.operation).length,
    operationsAdded: added,
    operationsRemoved: removed,
    operationsChanged: touched.size,
  };
}
