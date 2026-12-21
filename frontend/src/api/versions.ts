import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, apiFetchText } from './client';
import { projectKeys } from './projects';

export type HttpMethod = 'GET' | 'PUT' | 'POST' | 'DELETE' | 'OPTIONS' | 'HEAD' | 'PATCH' | 'TRACE';

export interface ApiVersion {
  id: string;
  projectId: string;
  label: string;
  semver: string | null;
  notes: string | null;
  format: 'JSON' | 'YAML';
  specVersion: string;
  title: string;
  apiVersion: string | null;
  checksum: string;
  endpointCount: number;
  source: 'UPLOAD' | 'GITHUB' | 'CI';
  sourceRef: string | null;
  createdAt: string;
  createdBy: { id: string; name: string } | null;
}

export interface OperationSummary {
  key: string;
  method: HttpMethod;
  path: string;
  operationId: string | null;
  summary: string | null;
  tags: string[];
  deprecated: boolean;
  authenticated: boolean;
  parameterCount: number;
  responseCodes: string[];
}

export interface VersionDetail extends Omit<ApiVersion, 'createdBy'> {
  createdBy: { id: string; name: string } | null;
  servers: string[];
  description: string | null;
  securitySchemes: { name: string; type: string; scheme: string | null }[];
  tags: string[];
  operations: OperationSummary[];
}

export interface SpecIssue {
  path: string;
  message: string;
  line?: number;
  column?: number;
}

export interface ValidationSummary {
  format: 'JSON' | 'YAML';
  specVersion: string;
  title: string;
  apiVersion: string;
  endpointCount: number;
  warnings: string[];
  duplicateOf: { id: string; label: string } | null;
  suggestedLabel: string;
}

/** "OpenAPI 3.0.3" / "Swagger 2.0" */
export function specKind(specVersion: string) {
  return specVersion.startsWith('2.') ? `Swagger ${specVersion}` : `OpenAPI ${specVersion}`;
}

export const versionKeys = {
  list: (projectId: string) => [...projectKeys.detail(projectId), 'versions'] as const,
  detail: (projectId: string, versionId: string) =>
    [...projectKeys.detail(projectId), 'versions', versionId] as const,
  raw: (projectId: string, versionId: string) =>
    [...versionKeys.detail(projectId, versionId), 'raw'] as const,
  normalized: (projectId: string, versionId: string) =>
    [...versionKeys.detail(projectId, versionId), 'normalized'] as const,
};

const base = (projectId: string) => `/projects/${projectId}/versions`;

export function useVersions(projectId: string) {
  return useQuery({
    queryKey: versionKeys.list(projectId),
    queryFn: () => apiFetch<{ data: ApiVersion[] }>(base(projectId)).then((r) => r.data),
  });
}

export function useVersion(projectId: string, versionId: string) {
  return useQuery({
    queryKey: versionKeys.detail(projectId, versionId),
    queryFn: () =>
      apiFetch<{ version: VersionDetail }>(`${base(projectId)}/${versionId}`).then(
        (r) => r.version,
      ),
  });
}

export function useRawSpec(projectId: string, versionId: string, enabled: boolean) {
  return useQuery({
    queryKey: versionKeys.raw(projectId, versionId),
    queryFn: () => apiFetchText(`${base(projectId)}/${versionId}/raw`),
    enabled,
    staleTime: Infinity, // A stored document never changes.
  });
}

export function useNormalizedSpec(projectId: string, versionId: string, enabled: boolean) {
  return useQuery({
    queryKey: versionKeys.normalized(projectId, versionId),
    queryFn: () =>
      apiFetch<{ normalized: unknown }>(`${base(projectId)}/${versionId}/normalized`).then(
        (r) => r.normalized,
      ),
    enabled,
    staleTime: Infinity,
  });
}

/** Dry-run validation for the upload form. */
export function useValidateSpec(projectId: string) {
  return useMutation({
    mutationFn: (content: string) =>
      apiFetch<{ summary: ValidationSummary }>(`${base(projectId)}/validate`, {
        method: 'POST',
        body: { content },
      }).then((r) => r.summary),
  });
}

/** Version changes also change the project's counts and "latest version". */
function useInvalidateProjects() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: projectKeys.all });
}

export function useUploadVersion(projectId: string) {
  const invalidate = useInvalidateProjects();
  return useMutation({
    mutationFn: (body: { content: string; label?: string; notes?: string }) =>
      apiFetch<{ version: ApiVersion; warnings: string[] }>(base(projectId), {
        method: 'POST',
        body,
      }),
    onSuccess: () => invalidate(),
  });
}

export function useUpdateVersion(projectId: string, versionId: string) {
  const invalidate = useInvalidateProjects();
  return useMutation({
    mutationFn: (body: { label?: string; notes?: string | null }) =>
      apiFetch<{ version: ApiVersion }>(`${base(projectId)}/${versionId}`, {
        method: 'PATCH',
        body,
      }).then((r) => r.version),
    onSuccess: () => invalidate(),
  });
}

export function useDeleteVersion(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (versionId: string) =>
      apiFetch<void>(`${base(projectId)}/${versionId}`, { method: 'DELETE' }),
    onSuccess: (_data, versionId) => {
      // Drop the deleted version's queries instead of refetching them into a 404.
      qc.removeQueries({ queryKey: versionKeys.detail(projectId, versionId) });
      return qc.invalidateQueries({ queryKey: projectKeys.all });
    },
  });
}

/** Fetches the stored document and saves it with a sensible file name. */
export async function downloadRawSpec(
  projectId: string,
  version: Pick<ApiVersion, 'id' | 'label' | 'format'>,
  slug: string,
) {
  const text = await apiFetchText(`${base(projectId)}/${version.id}/raw`);
  const ext = version.format === 'JSON' ? 'json' : 'yaml';
  const name = `${slug}-${version.label}`.replace(/[^A-Za-z0-9._-]+/g, '_');
  const url = URL.createObjectURL(
    new Blob([text], { type: version.format === 'JSON' ? 'application/json' : 'application/yaml' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name}.${ext}`;
  a.click();
  URL.revokeObjectURL(url);
}
