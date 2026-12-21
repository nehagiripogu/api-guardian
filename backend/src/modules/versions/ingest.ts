import type { VersionSource } from '@prisma/client';
import { config } from '../../lib/config';
import { AppError } from '../../lib/errors';
import { compareWithPrevious, type ComparisonResult } from '../comparisons/service';
import { emitEvent } from '../webhooks/service';
import { createVersion, findDuplicate, labelTaken, loadOrReject, suggestLabel } from './service';

export interface IngestInput {
  projectId: string;
  userId: string | null;
  content: string;
  label?: string;
  notes?: string | null;
  source: VersionSource;
  sourceRef?: string | null;
  /** For automatic imports: if the label is taken, append the short commit SHA instead of failing. */
  labelSuffix?: string;
}

/** Short summary of a release, as sent in webhooks and returned to CI. */
export function releaseSummary(projectId: string, c: ComparisonResult) {
  const s = c.summary;
  return {
    base: { id: c.base.id, label: c.base.label },
    target: { id: c.target.id, label: c.target.label },
    score: c.score,
    verdict: s.breaking
      ? 'BREAKING'
      : s.potentiallyBreaking
        ? 'POTENTIALLY_BREAKING'
        : 'COMPATIBLE',
    breaking: s.breaking,
    potentiallyBreaking: s.potentiallyBreaking,
    nonBreaking: s.nonBreaking,
    documentation: s.documentation,
    total: s.total,
    maxSeverity: s.maxSeverity,
    url: `${config.FRONTEND_URL.replace(/\/$/, '')}/projects/${projectId}/compare?base=${c.base.id}&target=${c.target.id}`,
  };
}

/**
 * Stores a new version from an upload, a GitHub import or CI: validates it, rejects duplicates,
 * picks a label, scores it against the previous version and notifies webhooks. Callers check
 * permissions and that the project is writable first.
 */
export async function ingestVersion(input: IngestInput) {
  const spec = await loadOrReject(input.content);
  const duplicate = await findDuplicate(input.projectId, spec.checksum);
  if (duplicate) {
    throw new AppError(
      409,
      'DUPLICATE_SPEC',
      `This spec is identical to version "${duplicate.label}"`,
      {
        versionId: duplicate.id,
      },
    );
  }

  // Automatic imports (labelSuffix set) keep the spec's own version and add the commit, e.g. 1.0.0+4f86429,
  // rather than falling back to the generic v<n> that suggestLabel picks when info.version is taken.
  const preferred =
    input.label ??
    (input.labelSuffix && spec.apiVersion ? spec.apiVersion.slice(0, 100) : undefined);
  let label = preferred ?? (await suggestLabel(input.projectId, spec.apiVersion));
  if (preferred && input.labelSuffix && (await labelTaken(input.projectId, label))) {
    label = `${label}+${input.labelSuffix}`.slice(0, 100);
  }
  if (await labelTaken(input.projectId, label)) {
    throw new AppError(409, 'LABEL_TAKEN', `A version labelled "${label}" already exists`);
  }

  const version = await createVersion({
    projectId: input.projectId,
    userId: input.userId,
    content: input.content,
    spec,
    label,
    notes: input.notes ?? null,
    source: input.source,
    sourceRef: input.sourceRef ?? null,
  });
  // Score the new version against the previous one straight away, so history and dashboards have it.
  const comparison = await compareWithPrevious(input.projectId, version.id, input.userId);
  const release = comparison ? releaseSummary(input.projectId, comparison) : null;

  const versionData = {
    id: version.id,
    label: version.label,
    title: spec.title,
    source: input.source,
    sourceRef: input.sourceRef ?? null,
    endpointCount: version.endpointCount,
    createdAt: version.createdAt,
  };
  await emitEvent(input.projectId, 'version.created', {
    version: versionData,
    comparison: release,
  });
  if (release && release.breaking > 0) {
    await emitEvent(input.projectId, 'comparison.breaking', {
      version: versionData,
      comparison: release,
      breakingChanges: comparison!.changes
        .filter((c) => c.classification === 'BREAKING')
        .slice(0, 50)
        .map((c) => ({
          severity: c.severity,
          endpoint: c.operation ? `${c.operation.method} ${c.operation.path}` : null,
          message: c.message,
          migration: c.migration,
        })),
    });
  }
  return { version, spec, comparison, release };
}
