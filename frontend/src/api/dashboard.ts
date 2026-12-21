import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { Classification, DetectedChange, Severity } from './compare';
import { apiFetch } from './client';
import { projectKeys } from './projects';

export interface ReleaseSummary {
  comparisonId: string | null;
  score: number;
  breaking: number;
  potentiallyBreaking: number;
  nonBreaking: number;
  documentation: number;
  total: number;
  maxSeverity: Severity | null;
}

export interface TimelineEntry {
  version: {
    id: string;
    label: string;
    title: string;
    apiVersion: string | null;
    endpointCount: number;
    source: string;
    createdAt: string;
  };
  previous: { id: string; label: string } | null;
  comparison: ReleaseSummary | null;
}

export interface ProjectDashboard {
  totals: {
    versions: number;
    consumers: number;
    comparisons: number;
    changes: number;
    breakingReleases: number;
    averageScore: number | null;
    latestScore: number | null;
  };
  timeline: TimelineEntry[];
  distribution: {
    byClassification: Record<Classification, number>;
    bySeverity: Record<Severity, number>;
  };
}

export interface GlobalDashboard {
  totals: { projects: number; versions: number; consumers: number; atRisk: number };
  projects: {
    id: string;
    name: string;
    slug: string;
    versions: number;
    consumers: number;
    latestVersion: { id: string; label: string; createdAt: string } | null;
    previousVersion: { id: string; label: string; createdAt: string } | null;
    latest: Pick<
      ReleaseSummary,
      'score' | 'breaking' | 'potentiallyBreaking' | 'total' | 'maxSeverity'
    > | null;
  }[];
  recentUploads: {
    id: string;
    label: string;
    title: string;
    createdAt: string;
    project: { id: string; name: string };
    previous: { id: string; label: string } | null;
    score: number | null;
    breaking: number | null;
  }[];
}

export interface HistoryChange extends DetectedChange {
  position: number;
  comparisonId: string | null;
  version: { id: string; label: string; createdAt: string };
  previous: { id: string; label: string };
}

export interface ChangeFilters {
  classification: Classification[];
  severity: Severity[];
  version: string;
  q: string;
  page: number;
  pageSize: number;
}

export interface ChangesPage {
  data: HistoryChange[];
  total: number;
  page: number;
  pageSize: number;
  facets: {
    byClassification: Record<Classification, number>;
    bySeverity: Record<Severity, number>;
  };
  versions: { id: string; label: string }[];
}

export function useGlobalDashboard() {
  return useQuery({
    queryKey: [...projectKeys.all, 'dashboard'],
    queryFn: () => apiFetch<GlobalDashboard>('/dashboard'),
  });
}

export function useProjectDashboard(projectId: string) {
  return useQuery({
    queryKey: [...projectKeys.detail(projectId), 'dashboard'],
    queryFn: () => apiFetch<ProjectDashboard>(`/projects/${projectId}/dashboard`),
  });
}

export function changesQueryString(f: ChangeFilters) {
  const p = new URLSearchParams();
  if (f.classification.length) p.set('classification', f.classification.join(','));
  if (f.severity.length) p.set('severity', f.severity.join(','));
  if (f.version) p.set('version', f.version);
  if (f.q.trim()) p.set('q', f.q.trim());
  p.set('page', String(f.page));
  p.set('pageSize', String(f.pageSize));
  return p.toString();
}

export function useProjectChanges(projectId: string, filters: ChangeFilters) {
  return useQuery({
    queryKey: [...projectKeys.detail(projectId), 'changes', filters],
    queryFn: () =>
      apiFetch<ChangesPage>(`/projects/${projectId}/changes?${changesQueryString(filters)}`),
    // Keep the current page on screen while the next filter result loads.
    placeholderData: keepPreviousData,
  });
}
