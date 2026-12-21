import { useQuery } from '@tanstack/react-query';
import { ApiError, apiFetch } from './client';

export interface HealthStatus {
  status: 'ok' | 'degraded';
  db: 'up' | 'down';
  uptime: number;
  timestamp: string;
}

/** The health endpoint answers 503 with a body when the DB is down; surface that body instead of failing. */
export function useHealth() {
  return useQuery({
    queryKey: ['health'],
    queryFn: async () => {
      try {
        return await apiFetch<HealthStatus>('/health');
      } catch (e) {
        if (e instanceof ApiError && e.status === 503 && e.body) return e.body as HealthStatus;
        throw e;
      }
    },
    refetchInterval: 15_000,
    retry: false,
  });
}
