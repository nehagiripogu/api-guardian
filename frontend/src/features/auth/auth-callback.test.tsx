import { screen, waitFor } from '@testing-library/react';
import { mockApi, renderApp, testUser } from '@/test/utils';

const health = {
  body: { status: 'ok', db: 'up', uptime: 5, timestamp: '2026-12-21T10:00:00.000Z' },
};

describe('GitHub sign-in callback', () => {
  it('turns the refresh cookie into a session and goes home', async () => {
    mockApi({
      'POST /api/auth/refresh': { body: { user: testUser, accessToken: 't' } },
      'GET /api/health': health,
    });
    const { router } = renderApp('/auth/callback?status=ok');
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });

  it('shows the error GitHub sign-in reported', async () => {
    const fetchMock = mockApi({ 'POST /api/auth/refresh': { status: 401, body: null } });
    renderApp('/auth/callback?error=GitHub%20sign-in%20was%20cancelled');
    expect(await screen.findByText('GitHub sign-in was cancelled')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/login');
    expect(fetchMock.mock.calls.every(([url]) => !String(url).includes('/auth/me'))).toBe(true);
  });

  it('explains when no session could be restored', async () => {
    mockApi({
      'POST /api/auth/refresh': {
        status: 401,
        body: { error: { code: 'UNAUTHENTICATED', message: 'No session' } },
      },
    });
    renderApp('/auth/callback?status=ok');
    expect(
      await screen.findByText('We could not complete sign-in. Please try again.'),
    ).toBeInTheDocument();
  });
});
