import { useQuery } from '@tanstack/react-query';
import { saveFile, safeFileName } from '@/lib/download';
import { apiFetch, apiFetchFile, apiFetchText } from './client';
import { projectKeys } from './projects';
import type { HttpMethod } from './versions';

export type Classification = 'BREAKING' | 'POTENTIALLY_BREAKING' | 'NON_BREAKING' | 'DOCUMENTATION';
export type Severity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';

export interface DetectedChange {
  ruleId: string;
  operation: { key: string; method: HttpMethod; path: string } | null;
  location: string;
  message: string;
  before?: unknown;
  after?: unknown;
  details?: Record<string, unknown>;
  classification: Classification;
  severity: Severity;
  /** Why the change matters to API consumers. */
  explanation: string;
  /** What a client developer should do about it. */
  migration: string;
  /** Points this change takes off the compatibility score. */
  points: number;
}

export interface CompareVersionRef {
  id: string;
  label: string;
  title: string;
  specVersion: string;
  createdAt: string;
}

export interface ScoreLine {
  classification: Classification;
  severity: Severity;
  count: number;
  pointsEach: number;
  points: number;
}

export interface ScoreBreakdown {
  scoreVersion: string;
  score: number;
  totalDeduction: number;
  clamped: boolean;
  weights: Record<Severity, number>;
  factors: Record<Classification, number>;
  lines: ScoreLine[];
}

export interface ConsumerImpact {
  consumerId: string;
  name: string;
  risk: 'BREAKING' | 'POTENTIALLY_BREAKING';
  maxSeverity: Severity;
  breaking: number;
  potentiallyBreaking: number;
  /** Indexes into `changes`. */
  changeIndexes: number[];
  /** Affected endpoints this consumer uses (METHOD path). */
  endpoints: string[];
}

export interface ImpactReport {
  consumersTotal: number;
  affected: ConsumerImpact[];
  unaffected: { consumerId: string; name: string }[];
}

export interface CompareResult {
  /** Null when computed live without being stored (archived projects). */
  comparisonId: string | null;
  createdAt: string | null;
  base: CompareVersionRef;
  target: CompareVersionRef;
  engineVersion: string;
  rulesVersion: string;
  scoreVersion: string;
  score: number;
  scoreBreakdown: ScoreBreakdown;
  summary: CompareSummary;
  changes: DetectedChange[];
  /** Who the changes reach; always computed fresh from the current consumers. */
  impact: ImpactReport;
}

export interface CompareSummary {
  total: number;
  apiWide: number;
  operationsAdded: number;
  operationsRemoved: number;
  operationsChanged: number;
  breaking: number;
  potentiallyBreaking: number;
  nonBreaking: number;
  documentation: number;
  maxSeverity: Severity | null;
  bySeverity: Record<Severity, number>;
}

export function useCompare(projectId: string, base: string | null, target: string | null) {
  return useQuery({
    queryKey: [...projectKeys.detail(projectId), 'compare', base, target],
    queryFn: () =>
      apiFetch<CompareResult>(
        `/projects/${projectId}/compare?${new URLSearchParams({ base: base!, target: target! })}`,
      ),
    enabled: Boolean(base && target && base !== target),
    // Versions never change; consumer edits and uploads invalidate the project queries, which refetches this.
    staleTime: Infinity,
  });
}

export interface StoredComparison {
  id: string;
  base: CompareVersionRef;
  target: CompareVersionRef;
  score: number;
  breakingCount: number;
  potentiallyBreakingCount: number;
  nonBreakingCount: number;
  documentationCount: number;
  totalChanges: number;
  maxSeverity: Severity | null;
  createdAt: string;
  /** False when made by an older engine/rules/formula; opening it recomputes it. */
  current: boolean;
}

/** Stored comparisons (score history), most recent target version first. */
export function useComparisons(projectId: string) {
  return useQuery({
    queryKey: [...projectKeys.detail(projectId), 'comparisons'],
    queryFn: () =>
      apiFetch<{ data: StoredComparison[] }>(`/projects/${projectId}/comparisons`).then(
        (r) => r.data,
      ),
  });
}

export interface GuideItem {
  severity: Severity;
  message: string;
  action: string;
  location: string;
}

export interface GuideGroup {
  /** "METHOD path", or null for API-wide changes. */
  endpoint: string | null;
  items: GuideItem[];
}

export interface MigrationGuide {
  base: string;
  target: string;
  score: number;
  verdict: 'BREAKING' | 'POTENTIALLY_BREAKING' | 'COMPATIBLE';
  required: GuideGroup[];
  review: GuideGroup[];
  deprecations: GuideGroup[];
  providerAlternatives: { endpoint: string | null; change: string; suggestion: string }[];
}

const guidePath = (
  projectId: string,
  base: string,
  target: string,
  extra: Record<string, string> = {},
) => `/projects/${projectId}/compare/guide?${new URLSearchParams({ base, target, ...extra })}`;

export function useMigrationGuide(projectId: string, base: string, target: string) {
  return useQuery({
    queryKey: [...projectKeys.detail(projectId), 'guide', base, target],
    queryFn: () =>
      apiFetch<{ guide: MigrationGuide }>(guidePath(projectId, base, target)).then((r) => r.guide),
  });
}

export function fetchGuideMarkdown(projectId: string, base: string, target: string) {
  return apiFetchText(guidePath(projectId, base, target, { format: 'markdown' }));
}

export async function downloadGuideMarkdown(
  projectId: string,
  guide: Pick<MigrationGuide, 'base' | 'target'>,
  ids: { base: string; target: string },
) {
  const md = await fetchGuideMarkdown(projectId, ids.base, ids.target);
  saveFile(
    md,
    `migration-${safeFileName(guide.base)}-to-${safeFileName(guide.target)}.md`,
    'text/markdown',
  );
}

export type ReportFormat = 'pdf' | 'csv' | 'json';

/** Downloads the comparison report in the given format and saves it under the server's file name. */
export async function downloadReport(
  projectId: string,
  base: string,
  target: string,
  format: ReportFormat,
) {
  const qs = new URLSearchParams({ base, target, format });
  const { blob, filename } = await apiFetchFile(`/projects/${projectId}/compare/report?${qs}`);
  saveFile(blob, filename ?? `api-guardian-report.${format}`, blob.type);
}
