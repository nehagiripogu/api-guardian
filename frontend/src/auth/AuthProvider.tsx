import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { authApi, type Session, type User } from '@/api/auth';
import { onSessionExpired, refreshSession, setAccessToken } from '@/api/client';
import { AuthContext, type AuthStatus } from './auth-context';

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUserState] = useState<User | null>(null);

  const applySession = useCallback((session: Session) => {
    setAccessToken(session.accessToken);
    setUserState(session.user);
    setStatus('authenticated');
  }, []);

  const clearSession = useCallback(() => {
    setAccessToken(null);
    setUserState(null);
    setStatus('anonymous');
    queryClient.clear();
  }, [queryClient]);

  const restore = useCallback(async () => {
    const session = await refreshSession<User>();
    if (session) {
      applySession(session);
      return session.user;
    }
    clearSession();
    return null;
  }, [applySession, clearSession]);

  // On load, try to resume the session from the httpOnly refresh cookie.
  useEffect(() => {
    void restore();
  }, [restore]);

  useEffect(() => onSessionExpired(clearSession), [clearSession]);

  const value = useMemo(
    () => ({
      status,
      user,
      applySession,
      restore,
      setUser: setUserState,
      login: async (email: string, password: string) => {
        const session = await authApi.login({ email, password });
        applySession(session);
        return session.user;
      },
      register: async (name: string, email: string, password: string) => {
        const session = await authApi.register({ name, email, password });
        applySession(session);
        return session.user;
      },
      logout: async () => {
        try {
          await authApi.logout();
        } finally {
          clearSession();
        }
      },
    }),
    [status, user, applySession, restore, clearSession],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
