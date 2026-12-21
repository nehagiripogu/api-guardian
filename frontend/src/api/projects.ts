import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from './client';

export type ProjectRole = 'OWNER' | 'MAINTAINER' | 'VIEWER';

export interface Project {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: { id: string; name: string; email: string } | null;
  role: ProjectRole;
  counts: { versions: number; members: number; consumers: number; comparisons: number };
  latestVersion: { id: string; label: string; createdAt: string } | null;
}

export interface ProjectMember {
  id: string;
  role: ProjectRole;
  createdAt: string;
  user: { id: string; name: string; email: string; avatarUrl: string | null };
}

const RANK: Record<ProjectRole, number> = { VIEWER: 1, MAINTAINER: 2, OWNER: 3 };
/** Mirrors the backend's requireProjectRole so the UI only offers allowed actions. */
export function canAct(role: ProjectRole | undefined, minimum: ProjectRole) {
  return role !== undefined && RANK[role] >= RANK[minimum];
}

export const ROLE_LABEL: Record<ProjectRole, string> = { OWNER: 'Owner', MAINTAINER: 'Maintainer', VIEWER: 'Viewer' };
export const ROLE_HELP: Record<ProjectRole, string> = {
  OWNER: 'Full control, including members, archiving and deletion',
  MAINTAINER: 'Edit project details and manage API versions',
  VIEWER: 'Read-only access to versions and reports',
};

export const projectKeys = {
  all: ['projects'] as const,
  list: (params: { search?: string; archived?: boolean }) => ['projects', 'list', params] as const,
  detail: (id: string) => ['projects', 'detail', id] as const,
  members: (id: string) => ['projects', 'detail', id, 'members'] as const,
};

export function useProjects(params: { search?: string; archived?: boolean } = {}) {
  const qs = new URLSearchParams();
  if (params.search) qs.set('search', params.search);
  if (params.archived) qs.set('archived', 'true');
  return useQuery({
    queryKey: projectKeys.list(params),
    queryFn: () => apiFetch<{ data: Project[] }>(`/projects${qs.size ? `?${qs}` : ''}`).then((r) => r.data),
  });
}

export function useProject(projectId: string) {
  return useQuery({
    queryKey: projectKeys.detail(projectId),
    queryFn: () => apiFetch<{ project: Project }>(`/projects/${projectId}`).then((r) => r.project),
  });
}

function useInvalidateProjects() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: projectKeys.all });
}

export function useCreateProject() {
  const invalidate = useInvalidateProjects();
  return useMutation({
    mutationFn: (body: { name: string; description?: string }) =>
      apiFetch<{ project: Project }>('/projects', { method: 'POST', body }).then((r) => r.project),
    onSuccess: () => invalidate(),
  });
}

export function useUpdateProject(projectId: string) {
  const invalidate = useInvalidateProjects();
  return useMutation({
    mutationFn: (body: { name?: string; description?: string }) =>
      apiFetch<{ project: Project }>(`/projects/${projectId}`, { method: 'PATCH', body }).then((r) => r.project),
    onSuccess: () => invalidate(),
  });
}

export function useSetArchived(projectId: string) {
  const invalidate = useInvalidateProjects();
  return useMutation({
    mutationFn: (archived: boolean) =>
      apiFetch<{ project: Project }>(`/projects/${projectId}/${archived ? 'archive' : 'restore'}`, { method: 'POST' }),
    onSuccess: () => invalidate(),
  });
}

export function useDeleteProject(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (confirm: string) => apiFetch<void>(`/projects/${projectId}`, { method: 'DELETE', body: { confirm } }),
    onSuccess: () => {
      qc.removeQueries({ queryKey: projectKeys.detail(projectId) });
      void qc.invalidateQueries({ queryKey: projectKeys.all });
    },
  });
}

export function useMembers(projectId: string) {
  return useQuery({
    queryKey: projectKeys.members(projectId),
    queryFn: () => apiFetch<{ data: ProjectMember[] }>(`/projects/${projectId}/members`).then((r) => r.data),
  });
}

function useInvalidateProject(projectId: string) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: projectKeys.detail(projectId) });
}

export function useAddMember(projectId: string) {
  const invalidate = useInvalidateProject(projectId);
  return useMutation({
    mutationFn: (body: { email: string; role: ProjectRole }) =>
      apiFetch<{ member: ProjectMember }>(`/projects/${projectId}/members`, { method: 'POST', body }),
    onSuccess: () => invalidate(),
  });
}

export function useUpdateMember(projectId: string) {
  const invalidate = useInvalidateProject(projectId);
  return useMutation({
    mutationFn: ({ memberId, role }: { memberId: string; role: ProjectRole }) =>
      apiFetch<{ member: ProjectMember }>(`/projects/${projectId}/members/${memberId}`, { method: 'PATCH', body: { role } }),
    onSuccess: () => invalidate(),
  });
}

export function useRemoveMember(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (memberId: string) => apiFetch<void>(`/projects/${projectId}/members/${memberId}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: projectKeys.all }),
  });
}
