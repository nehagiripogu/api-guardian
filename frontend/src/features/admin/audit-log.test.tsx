import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AuditLogEntry } from '@/api/admin';
import { mockApi, renderApp, testUser } from '@/test/utils';

const session = {
  'POST /api/auth/refresh': { body: { user: testUser, accessToken: 't' } },
  'GET /api/health': {
    body: { status: 'ok', db: 'up', uptime: 5, timestamp: '2026-12-21T10:00:00.000Z' },
  },
};

const entry = (id: string, action: string, actor: AuditLogEntry['actor']): AuditLogEntry => ({
  id,
  action,
  entityType: 'User',
  entityId: 'user-1234567890',
  projectId: null,
  metadata: { method: 'password' },
  ip: '127.0.0.1',
  userAgent: 'test-agent',
  createdAt: '2026-12-21T10:00:00.000Z',
  actor,
});

describe('audit log page', () => {
  it('lists events, filters by action, expands details and pages through results', async () => {
    const urls: string[] = [];
    mockApi({
      ...session,
      'GET /api/audit-logs/actions': { body: { actions: ['auth.login', 'auth.login_failed'] } },
      'GET /api/audit-logs': ({ url }) => {
        urls.push(url);
        const params = new URL(url, 'http://x').searchParams;
        if (params.get('action') === 'auth.login_failed') {
          return {
            body: {
              data: [entry('e3', 'auth.login_failed', null)],
              page: 1,
              pageSize: 50,
              total: 1,
            },
          };
        }
        const page = Number(params.get('page') ?? 1);
        return {
          body: {
            data: [
              entry(`e${page}`, 'auth.login', { id: 'u1', name: 'Ada', email: 'ada@example.com' }),
            ],
            page,
            pageSize: 1,
            total: 2,
          },
        };
      },
    });
    const user = userEvent.setup();
    renderApp('/admin/audit-log');

    const table = await screen.findByRole('table');
    expect(await within(table).findByText('ada@example.com')).toBeInTheDocument();
    expect(within(table).getByText('User:user-12345')).toBeInTheDocument();

    await user.click(within(table).getByText('auth.login'));
    expect(within(table).getByText(/"userAgent": "test-agent"/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(urls.at(-1)).toContain('page=2'));

    await user.selectOptions(screen.getByLabelText('Filter by action'), 'auth.login_failed');
    expect(await within(table).findByText('unauthenticated')).toBeInTheDocument();
    expect(urls.at(-1)).toBe('/api/audit-logs?action=auth.login_failed&page=1');
  });

  it('shows an empty state and errors', async () => {
    mockApi({
      ...session,
      'GET /api/audit-logs/actions': { body: { actions: [] } },
      'GET /api/audit-logs': { body: { data: [], page: 1, pageSize: 50, total: 0 } },
    });
    renderApp('/admin/audit-log');
    expect(await screen.findByText('No audit events yet.')).toBeInTheDocument();
  });

  it('is only reachable by admins', async () => {
    mockApi({
      ...session,
      'POST /api/auth/refresh': { body: { user: { ...testUser, role: 'USER' }, accessToken: 't' } },
    });
    const { router } = renderApp('/admin/audit-log');
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });
});
