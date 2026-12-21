import { useQuery } from '@tanstack/react-query';
import { apiFetch } from './client';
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
}

export interface CompareVersionRef {
  id: string;
  label: string;
  title: string;
  specVersion: string;
  createdAt: string;
}

export interface CompareResult {
  base: CompareVersionRef;
  target: CompareVersionRef;
  engineVersion: string;
  rulesVersion: string;
  summary: CompareSummary;
  changes: DetectedChange[];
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
    staleTime: Infinity, // Stored versions never change, so neither does their diff.
  });
}
