import { createContext, useContext } from 'react';
import type { Session, User } from '@/api/auth';

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

export interface AuthContextValue {
  status: AuthStatus;
  user: User | null;
  login: (email: string, password: string) => Promise<User>;
  register: (name: string, email: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
  /** Adopt a session returned by the API (e.g. after a password change). */
  applySession: (session: Session) => void;
  /** Re-establish the session from the refresh cookie (used after GitHub sign-in). */
  restore: () => Promise<User | null>;
  setUser: (user: User) => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
