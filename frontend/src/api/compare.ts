import { useQuery } from '@tanstack/react-query';
import { apiFetch } from './client';
import { projectKeys } from './projects';
import type { HttpMethod } from './versions';

export interface DetectedChange {
  ruleId: string;
  operation: { key: string; method: HttpMethod; path: string } | null;
  location: string;
  message: string;
  before?: unknown;
  after?: unknown;
  details?: Record<string, unknown>;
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
  summary: {
    total: number;
    apiWide: number;
    operationsAdded: number;
    operationsRemoved: number;
    operationsChanged: number;
  };
  changes: DetectedChange[];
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
