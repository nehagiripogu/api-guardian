import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from './client';
import { projectKeys } from './projects';

// ---------- GitHub ----------

export interface GithubConnection {
  id: string;
  owner: string;
  repo: string;
  repository: string;
  htmlUrl: string;
  branch: string;
  specPath: string;
  autoImport: boolean;
  hasToken: boolean;
  tokenKind: 'PAT' | 'OAUTH' | null;
  lastSyncedSha: string | null;
  lastSyncedAt: string | null;
  webhookUrl: string;
  connectedBy: { id: string; name: string } | null;
  createdAt: string;
}

export type GithubConnectionInput = {
  repository: string;
  branch: string;
  specPath: string;
  autoImport: boolean;
  /** Omit to keep the stored token, null to remove it. */
  token?: string | null;
};

export type ImportResult =
  | { status: 'created'; sha: string; version: { id: string; label: string } }
  | { status: 'unchanged'; sha: string; version: { id: string; label: string } };

const githubKey = (projectId: string) => [...projectKeys.detail(projectId), 'github'] as const;
const base = (projectId: string) => `/projects/${projectId}`;

export function useGithubConnection(projectId: string) {
  return useQuery({
    queryKey: githubKey(projectId),
    queryFn: () =>
      apiFetch<{ connection: GithubConnection | null; oauthEnabled: boolean }>(
        `${base(projectId)}/github`,
      ),
  });
}

export function useSaveGithubConnection(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: GithubConnectionInput) =>
      apiFetch<{ connection: GithubConnection }>(`${base(projectId)}/github`, {
        method: 'PUT',
        body,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: githubKey(projectId) }),
  });
}

export function useDisconnectGithub(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<void>(`${base(projectId)}/github`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: githubKey(projectId) }),
  });
}

export function useImportFromGithub(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<ImportResult>(`${base(projectId)}/github/import`, { method: 'POST', body: {} }),
    // A new version changes nearly every project view.
    onSuccess: () => qc.invalidateQueries({ queryKey: projectKeys.all }),
  });
}

export const fetchGithubWebhookSecret = (projectId: string, rotate = false) =>
  apiFetch<{ secret: string }>(
    `${base(projectId)}/github/webhook-secret${rotate ? '/rotate' : ''}`,
    {
      method: rotate ? 'POST' : 'GET',
    },
  ).then((r) => r.secret);

export const startGithubAuthorization = (projectId: string) =>
  apiFetch<{ url: string }>(`${base(projectId)}/github/authorize`, { method: 'POST' }).then(
    (r) => r.url,
  );

// ---------- Webhooks ----------

export type WebhookEvent = 'version.created' | 'comparison.breaking';
export type DeliveryStatus = 'PENDING' | 'SUCCESS' | 'FAILED';

export interface Webhook {
  id: string;
  url: string;
  description: string | null;
  events: WebhookEvent[];
  isActive: boolean;
  createdAt: string;
  lastDelivery: {
    id: string;
    event: string;
    status: DeliveryStatus;
    responseStatus: number | null;
    createdAt: string;
  } | null;
}

export interface WebhookDelivery {
  id: string;
  event: string;
  status: DeliveryStatus;
  attempts: number;
  responseStatus: number | null;
  responseBody: string | null;
  error: string | null;
  nextAttemptAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
  payload: unknown;
}

export type WebhookInput = { url: string; description: string | null; events: WebhookEvent[] };

const webhooksKey = (projectId: string) => [...projectKeys.detail(projectId), 'webhooks'] as const;

export function useWebhooks(projectId: string) {
  return useQuery({
    queryKey: webhooksKey(projectId),
    queryFn: () =>
      apiFetch<{ data: Webhook[]; events: WebhookEvent[] }>(`${base(projectId)}/webhooks`),
  });
}

export function useWebhookDeliveries(projectId: string, webhookId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...webhooksKey(projectId), webhookId, 'deliveries'],
    queryFn: () =>
      apiFetch<{ data: WebhookDelivery[] }>(
        `${base(projectId)}/webhooks/${webhookId}/deliveries`,
      ).then((r) => r.data),
    enabled,
  });
}

/** Every webhook mutation refreshes the list and delivery logs. */
export function useWebhookMutation<TVars, TResult>(
  projectId: string,
  fn: (vars: TVars) => Promise<TResult>,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries({ queryKey: webhooksKey(projectId) }),
  });
}

export const webhookApi = (projectId: string) => ({
  create: (body: WebhookInput) =>
    apiFetch<{ webhook: Webhook; secret: string }>(`${base(projectId)}/webhooks`, {
      method: 'POST',
      body,
    }),
  update: ({ id, ...body }: Partial<WebhookInput> & { id: string; isActive?: boolean }) =>
    apiFetch<{ webhook: Webhook }>(`${base(projectId)}/webhooks/${id}`, { method: 'PATCH', body }),
  remove: (id: string) => apiFetch<void>(`${base(projectId)}/webhooks/${id}`, { method: 'DELETE' }),
  rotate: (id: string) =>
    apiFetch<{ secret: string }>(`${base(projectId)}/webhooks/${id}/rotate-secret`, {
      method: 'POST',
    }),
  test: (id: string) =>
    apiFetch<{ delivery: WebhookDelivery }>(`${base(projectId)}/webhooks/${id}/test`, {
      method: 'POST',
    }),
  redeliver: (deliveryId: string) =>
    apiFetch<{ delivery: WebhookDelivery }>(
      `${base(projectId)}/webhooks/deliveries/${deliveryId}/redeliver`,
      {
        method: 'POST',
      },
    ),
});

// ---------- API keys ----------

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  createdBy: { id: string; name: string } | null;
}

const keysKey = (projectId: string) => [...projectKeys.detail(projectId), 'api-keys'] as const;

export function useApiKeys(projectId: string) {
  return useQuery({
    queryKey: keysKey(projectId),
    queryFn: () => apiFetch<{ data: ApiKey[] }>(`${base(projectId)}/api-keys`).then((r) => r.data),
  });
}

export function useCreateApiKey(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) =>
      apiFetch<{ apiKey: ApiKey; key: string }>(`${base(projectId)}/api-keys`, {
        method: 'POST',
        body: { name },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keysKey(projectId) }),
  });
}

export function useRevokeApiKey(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ apiKey: ApiKey }>(`${base(projectId)}/api-keys/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keysKey(projectId) }),
  });
}
