import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { vi } from 'vitest';
import { AuthProvider } from '@/auth/AuthProvider';
import { routes } from '@/routes';
import { ThemeProvider } from '@/theme/ThemeProvider';

type Handler = (
  init: RequestInit & { url: string },
) => { status?: number; body?: unknown; headers?: Record<string, string> } | undefined;

/**
 * Stubs global fetch with a table of "METHOD /api/path" handlers.
 * Unmatched requests get a 404 so tests fail loudly instead of hanging.
 */
export function mockApi(
  handlers: Record<
    string,
    Handler | { status?: number; body?: unknown; headers?: Record<string, string> }
  >,
) {
  const fetchMock = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    const path = url.split('?')[0]!;
    const entry = handlers[`${method} ${path}`];
    const result = typeof entry === 'function' ? entry({ ...init, url }) : entry;
    if (!result)
      return new Response(
        JSON.stringify({ error: { code: 'NOT_FOUND', message: `${method} ${path}` } }),
        { status: 404 },
      );
    return new Response(result.body === undefined ? null : JSON.stringify(result.body), {
      status: result.status ?? 200,
      headers: { 'Content-Type': 'application/json', ...result.headers },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

export const testUser = {
  id: 'u1',
  email: 'ada@example.com',
  name: 'Ada Lovelace',
  role: 'ADMIN' as const,
  avatarUrl: null,
  githubLogin: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  lastLoginAt: null,
  hasPassword: true,
};

export function renderApp(path = '/') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );
  return { router };
}
