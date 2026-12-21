import { Prisma, type Severity } from '@prisma/client';
import { diffSpecs, ENGINE_VERSION, type DetectedChange } from '../../engine/diff';
import {
  classify,
  RULES_VERSION,
  summarizeClassified,
  type ClassifiedChange,
} from '../../engine/rules';
import { pointsFor, SCORE_VERSION, scoreChanges, type ScoreBreakdown } from '../../engine/score';
import type { NormalizedSpec } from '../../engine/types';
import { sortKeys } from '../../engine/util';
import { AppError } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { prisma } from '../../lib/prisma';

const versionRef = {
  id: true,
  label: true,
  title: true,
  specVersion: true,
  createdAt: true,
} as const;
type VersionRef = Prisma.ApiVersionGetPayload<{ select: typeof versionRef }>;

export interface ComparisonResult {
  /** Null when the comparison was computed but not stored (archived project). */
  comparisonId: string | null;
  base: VersionRef;
  target: VersionRef;
  engineVersion: string;
  rulesVersion: string;
  scoreVersion: string;
  score: number;
  scoreBreakdown: ScoreBreakdown;
  summary: ReturnType<typeof summarize>;
  changes: (ClassifiedChange & { points: number })[];
  createdAt: Date | null;
}

/** Counts of endpoints added/removed/changed plus classification counts. */
export function summarize(changes: ClassifiedChange[]) {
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
    apiWide: changes.filter((c) => !c.operation).length,
    operationsAdded: added,
    operationsRemoved: removed,
    operationsChanged: touched.size,
    ...summarizeClassified(changes),
  };
}

/**
 * Before/after/details go through MySQL JSON columns, which reorder object keys; sorting keys on the
 * way out makes stored and freshly computed results identical.
 */
function present(changes: ClassifiedChange[]) {
  return changes.map((c) => {
    const out: ClassifiedChange & { points: number } = {
      ruleId: c.ruleId,
      operation: c.operation,
      location: c.location,
      message: c.message,
      classification: c.classification,
      severity: c.severity,
      explanation: c.explanation,
      migration: c.migration,
      points: pointsFor(c),
    };
    if (c.before !== undefined) out.before = sortKeys(c.before);
    if (c.after !== undefined) out.after = sortKeys(c.after);
    if (c.details !== undefined) out.details = sortKeys(c.details) as Record<string, unknown>;
    return out;
  });
}

function build(
  base: VersionRef,
  target: VersionRef,
  changes: ClassifiedChange[],
  stored: { id: string; createdAt: Date } | null,
): ComparisonResult {
  const scoreBreakdown = scoreChanges(changes);
  return {
    comparisonId: stored?.id ?? null,
    base,
    target,
    engineVersion: ENGINE_VERSION,
    rulesVersion: RULES_VERSION,
    scoreVersion: SCORE_VERSION,
    score: scoreBreakdown.score,
    scoreBreakdown,
    summary: summarize(changes),
    changes: present(changes),
    createdAt: stored?.createdAt ?? null,
  };
}

/** A JSON column value; JSON null is stored as such, an absent value as SQL NULL. */
const json = (v: unknown) =>
  v === undefined ? undefined : v === null ? Prisma.JsonNull : (v as Prisma.InputJsonValue);

/** Back from a JSON column. Prisma reads SQL NULL and JSON null alike as null, so both become absent. */
const unjson = (v: Prisma.JsonValue | null) => (v === null ? undefined : v);

function fromRow(row: {
  ruleId: string;
  operationKey: string | null;
  method: string | null;
  path: string | null;
  location: string;
  message: string;
  classification: ClassifiedChange['classification'];
  severity: Severity;
  explanation: string;
  migration: string | null;
  before: Prisma.JsonValue | null;
  after: Prisma.JsonValue | null;
  details: Prisma.JsonValue | null;
}): ClassifiedChange {
  const change: ClassifiedChange = {
    ruleId: row.ruleId,
    operation:
      row.operationKey && row.method && row.path
        ? {
            key: row.operationKey,
            method: row.method as NonNullable<DetectedChange['operation']>['method'],
            path: row.path,
          }
        : null,
    location: row.location,
    message: row.message,
    classification: row.classification,
    severity: row.severity,
    explanation: row.explanation,
    // Rows are only reused when made by the current rule table, which always sets a migration.
    migration: row.migration ?? '',
  };
  const before = unjson(row.before);
  const after = unjson(row.after);
  const details = unjson(row.details);
  if (before !== undefined) change.before = before;
  if (after !== undefined) change.after = after;
  if (details !== undefined) change.details = details as Record<string, unknown>;
  return change;
}

export const isCurrent = (c: {
  engineVersion: string;
  rulesVersion: string;
  scoreVersion: string;
}) =>
  c.engineVersion === ENGINE_VERSION &&
  c.rulesVersion === RULES_VERSION &&
  c.scoreVersion === SCORE_VERSION;

async function readStored(baseVersionId: string, targetVersionId: string) {
  return prisma.comparison.findUnique({
    where: { baseVersionId_targetVersionId: { baseVersionId, targetVersionId } },
    include: { changes: { orderBy: { position: 'asc' } } },
  });
}

/**
 * Compares two versions of a project. A stored comparison made by the current engine, rule table and
 * scoring formula is returned as is; otherwise the diff is computed and, when `store` is set, saved
 * (replacing an outdated one). Archived projects pass `store: false` because they are read-only.
 */
export async function compareVersions(
  projectId: string,
  baseId: string,
  targetId: string,
  opts: { store: boolean; userId?: string | null },
): Promise<ComparisonResult> {
  if (baseId === targetId) throw AppError.badRequest('Choose two different versions');
  const versions = await prisma.apiVersion.findMany({
    where: { projectId, id: { in: [baseId, targetId] } },
    select: versionRef,
  });
  const base = versions.find((v) => v.id === baseId);
  const target = versions.find((v) => v.id === targetId);
  if (!base || !target) throw AppError.notFound('Version not found');

  const existing = await readStored(baseId, targetId);
  if (existing && isCurrent(existing))
    return build(base, target, existing.changes.map(fromRow), existing);

  const specs = await prisma.apiVersion.findMany({
    where: { id: { in: [baseId, targetId] } },
    select: { id: true, normalized: true },
  });
  const spec = (id: string) =>
    specs.find((s) => s.id === id)!.normalized as unknown as NormalizedSpec;
  const changes = diffSpecs(spec(baseId), spec(targetId)).map(classify);
  if (!opts.store) return build(base, target, changes, null);

  const breakdown = scoreChanges(changes);
  const summary = summarizeClassified(changes);
  try {
    const saved = await prisma.$transaction(async (tx) => {
      if (existing) await tx.comparison.delete({ where: { id: existing.id } });
      return tx.comparison.create({
        data: {
          projectId,
          baseVersionId: baseId,
          targetVersionId: targetId,
          score: breakdown.score,
          scoreBreakdown: breakdown as unknown as Prisma.InputJsonValue,
          breakingCount: summary.breaking,
          potentiallyBreakingCount: summary.potentiallyBreaking,
          nonBreakingCount: summary.nonBreaking,
          documentationCount: summary.documentation,
          totalChanges: summary.total,
          maxSeverity: summary.maxSeverity,
          engineVersion: ENGINE_VERSION,
          rulesVersion: RULES_VERSION,
          scoreVersion: SCORE_VERSION,
          createdById: opts.userId ?? null,
          changes: {
            createMany: {
              data: changes.map((c, position) => ({
                position,
                ruleId: c.ruleId,
                classification: c.classification,
                severity: c.severity,
                operationKey: c.operation?.key ?? null,
                method: c.operation?.method ?? null,
                path: c.operation?.path ?? null,
                location: c.location,
                message: c.message,
                explanation: c.explanation,
                migration: c.migration,
                before: json(c.before),
                after: json(c.after),
                details: json(c.details),
              })),
            },
          },
        },
        select: { id: true, createdAt: true },
      });
    });
    return build(base, target, changes, saved);
  } catch (err) {
    // Someone else stored the same pair at the same moment: use theirs.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const winner = await readStored(baseId, targetId);
      if (winner) return build(base, target, winner.changes.map(fromRow), winner);
    }
    throw err;
  }
}

/** Versions of a project, newest first (ties broken by id so the order is stable). */
export async function orderedVersionIds(projectId: string) {
  const rows = await prisma.apiVersion.findMany({
    where: { projectId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/**
 * Stores the comparison between `versionId` and the version uploaded just before it. Used after an
 * upload, and after a delete to link the versions on either side of the gap. Never throws: a failed
 * comparison must not fail the upload, and it is recomputed when someone opens it.
 */
export async function compareWithPrevious(
  projectId: string,
  versionId: string,
  userId: string | null,
) {
  try {
    const ids = await orderedVersionIds(projectId);
    const previous = ids[ids.indexOf(versionId) + 1];
    if (ids.includes(versionId) && previous) {
      return await compareVersions(projectId, previous, versionId, { store: true, userId });
    }
  } catch (err) {
    logger.warn({ err, projectId, versionId }, 'Could not store comparison with previous version');
  }
  return null;
}

/** Version ids around `versionId` in upload order, read before it is deleted. */
export async function neighbours(projectId: string, versionId: string) {
  const ids = await orderedVersionIds(projectId);
  const i = ids.indexOf(versionId);
  return { newer: i > 0 ? ids[i - 1] : undefined, older: ids[i + 1] };
}

/** Stored comparisons of a project, most recent target first. */
export async function listComparisons(projectId: string) {
  const rows = await prisma.comparison.findMany({
    where: { projectId },
    orderBy: [{ targetVersion: { createdAt: 'desc' } }, { createdAt: 'desc' }],
    select: {
      id: true,
      score: true,
      breakingCount: true,
      potentiallyBreakingCount: true,
      nonBreakingCount: true,
      documentationCount: true,
      totalChanges: true,
      maxSeverity: true,
      engineVersion: true,
      rulesVersion: true,
      scoreVersion: true,
      createdAt: true,
      baseVersion: { select: versionRef },
      targetVersion: { select: versionRef },
    },
  });
  return rows.map(
    ({ baseVersion, targetVersion, engineVersion, rulesVersion, scoreVersion, ...r }) => ({
      ...r,
      base: baseVersion,
      target: targetVersion,
      /** False when produced by an older engine, rule table or formula; reopening it recomputes it. */
      current: isCurrent({ engineVersion, rulesVersion, scoreVersion }),
    }),
  );
}
