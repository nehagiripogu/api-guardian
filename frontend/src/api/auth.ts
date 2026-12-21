import { useQuery } from '@tanstack/react-query';
import { apiFetch, type SessionPayload } from './client';

export type UserRole = 'ADMIN' | 'USER';

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  avatarUrl: string | null;
  githubLogin: string | null;
  createdAt: string;
  lastLoginAt: string | null;
  hasPassword: boolean;
}

export type Session = SessionPayload<User>;

export const authApi = {
  login: (body: { email: string; password: string }) =>
    apiFetch<Session>('/auth/login', { method: 'POST', body }),
  register: (body: { name: string; email: string; password: string }) =>
    apiFetch<Session>('/auth/register', { method: 'POST', body }),
  logout: () => apiFetch<void>('/auth/logout', { method: 'POST' }),
  updateProfile: (body: { name: string }) => apiFetch<{ user: User }>('/auth/me', { method: 'PATCH', body }),
  changePassword: (body: { currentPassword?: string; newPassword: string }) =>
    apiFetch<Session>('/auth/me/password', { method: 'POST', body }),
};

export function useAuthProviders() {
  return useQuery({
    queryKey: ['auth', 'providers'],
    queryFn: () => apiFetch<{ password: boolean; github: boolean }>('/auth/providers'),
    staleTime: Infinity,
  });
}
