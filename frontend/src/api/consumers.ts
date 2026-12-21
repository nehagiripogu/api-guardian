import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from './client';
import { projectKeys } from './projects';

export interface Dependency {
  id: string;
  /** Upper-case HTTP method, or "*" for any. */
  method: string;
  pathPattern: string;
  /** Endpoints of the latest version this pattern matches; null when no version exists. */
  matches: number | null;
}

export interface Consumer {
  id: string;
  name: string;
  team: string | null;
  contactEmail: string | null;
  repositoryUrl: string | null;
  description: string | null;
  createdAt: string;
  updatedAt: string;
  dependencies: Dependency[];
}

export type ConsumerInput = {
  name: string;
  team: string | null;
  contactEmail: string | null;
  repositoryUrl: string | null;
  description: string | null;
  dependencies: { method: string; pathPattern: string }[];
};

export const consumerKeys = {
  list: (projectId: string) => [...projectKeys.detail(projectId), 'consumers'] as const,
};

const base = (projectId: string) => `/projects/${projectId}/consumers`;

export function useConsumers(projectId: string) {
  return useQuery({
    queryKey: consumerKeys.list(projectId),
    queryFn: () => apiFetch<{ latestVersion: string | null; data: Consumer[] }>(base(projectId)),
  });
}

/** Consumers feed the project's counts and every comparison's impact, so refresh the whole project. */
function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: projectKeys.all });
}

export function useSaveConsumer(projectId: string, consumerId?: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: ConsumerInput) =>
      apiFetch<{ consumer: Consumer }>(
        consumerId ? `${base(projectId)}/${consumerId}` : base(projectId),
        {
          method: consumerId ? 'PUT' : 'POST',
          body,
        },
      ).then((r) => r.consumer),
    onSuccess: () => invalidate(),
  });
}

export function useDeleteConsumer(projectId: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (consumerId: string) =>
      apiFetch<void>(`${base(projectId)}/${consumerId}`, { method: 'DELETE' }),
    onSuccess: () => invalidate(),
  });
}
