import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setAccessToken } from '@/api/client';
import { mockApi, renderApp, testUser } from '@/test/utils';

const noSession = { 'POST /api/auth/refresh': { status: 401, body: { error: { code: 'UNAUTHORIZED', message: 'No active session' } } } };
const providers = { 'GET /api/auth/providers': { body: { password: true, github: false } } };

describe('authentication flow', () => {
  beforeEach(() => setAccessToken(null));
  afterEach(() => vi.unstubAllGlobals());

  it('sends anonymous visitors to the login page', async () => {
    mockApi({ ...noSession, ...providers });
    const { router } = renderApp('/admin/users');
    expect(await screen.findByRole('heading', { name: /sign in to api guardian/i })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
  });

  it('validates the login form before calling the API', async () => {
    const fetchMock = mockApi({ ...noSession, ...providers });
    renderApp('/login');
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument();
    expect(screen.getByText('Password is required')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/auth/login'))).toBe(false);
  });

  it('shows the server error for wrong credentials', async () => {
    mockApi({
      ...noSession,
      ...providers,
      'POST /api/auth/login': { status: 401, body: { error: { code: 'UNAUTHORIZED', message: 'Invalid email or password' } } },
    });
    renderApp('/login');
    await userEvent.type(await screen.findByLabelText('Email'), 'ada@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'wrong-pass1');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
  });

  it('signs in and returns to the page the user asked for', async () => {
    mockApi({
      ...noSession,
      ...providers,
      'POST /api/auth/login': { body: { user: testUser, accessToken: 'token-1' } },
      'GET /api/users': { body: { data: [{ ...testUser, isActive: true }], page: 1, pageSize: 20, total: 1 } },
    });
    const { router } = renderApp('/admin/users');
    await userEvent.type(await screen.findByLabelText('Email'), 'ada@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'Sup3rSecret!');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { name: 'Users' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/admin/users');
  });

  it('resumes an existing session from the refresh cookie', async () => {
    mockApi({
      'POST /api/auth/refresh': { body: { user: testUser, accessToken: 'token-1' } },
      'GET /api/health': { body: { status: 'ok', db: 'up', uptime: 5, timestamp: new Date().toISOString() } },
    });
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Welcome, Ada' })).toBeInTheDocument();
  });

  it('hides admin pages from regular users', async () => {
    mockApi({
      'POST /api/auth/refresh': { body: { user: { ...testUser, role: 'USER' }, accessToken: 't' } },
      'GET /api/health': { body: { status: 'ok', db: 'up', uptime: 5, timestamp: new Date().toISOString() } },
    });
    const { router } = renderApp('/admin/audit-log');
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(screen.queryByRole('link', { name: 'Users' })).not.toBeInTheDocument();
  });

  it('checks password confirmation on registration', async () => {
    mockApi({ ...noSession, ...providers });
    renderApp('/register');
    await userEvent.type(await screen.findByLabelText('Full name'), 'Ada Lovelace');
    await userEvent.type(screen.getByLabelText('Email'), 'ada@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'Sup3rSecret');
    await userEvent.type(screen.getByLabelText('Confirm password'), 'Different1');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Passwords do not match')).toBeInTheDocument();
  });

  it('offers GitHub sign-in only when the backend has it configured', async () => {
    mockApi({ ...noSession, 'GET /api/auth/providers': { body: { password: true, github: true } } });
    renderApp('/login');
    expect(await screen.findByRole('link', { name: /continue with github/i })).toHaveAttribute('href', '/api/auth/github');
  });
});
