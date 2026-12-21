import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Project, ProjectMember } from '@/api/projects';
import { setAccessToken } from '@/api/client';
import { mockApi, renderApp, testUser } from '@/test/utils';

const session = { 'POST /api/auth/refresh': { body: { user: { ...testUser, role: 'USER' }, accessToken: 't' } } };

function project(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p1',
    name: 'Payments API',
    slug: 'payments-api',
    description: 'Card payments',
    archivedAt: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    createdBy: { id: testUser.id, name: testUser.name, email: testUser.email },
    role: 'OWNER',
    counts: { versions: 0, members: 1, consumers: 0, comparisons: 0 },
    latestVersion: null,
    ...overrides,
  };
}

const member = (id: string, role: ProjectMember['role'], name: string, userId = id): ProjectMember => ({
  id,
  role,
  createdAt: '2026-12-01T10:00:00.000Z',
  user: { id: userId, name, email: `${name.toLowerCase()}@example.com`, avatarUrl: null },
});

describe('projects', () => {
  beforeEach(() => setAccessToken(null));
  afterEach(() => vi.unstubAllGlobals());

  it('shows an empty state and creates a project', async () => {
    let created = false;
    const fetchMock = mockApi({
      ...session,
      'GET /api/projects': () => ({ body: { data: created ? [project()] : [] } }),
      'POST /api/projects': () => {
        created = true;
        return { status: 201, body: { project: project() } };
      },
      'GET /api/projects/p1': { body: { project: project() } },
    });
    const { router } = renderApp('/projects');

    expect(await screen.findByText('Create your first project')).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole('button', { name: /new project/i })[0]!);

    const dialog = await screen.findByRole('dialog', { name: 'New project' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create project' }));
    expect(await within(dialog).findByText('Name must be at least 2 characters')).toBeInTheDocument();

    await userEvent.type(within(dialog).getByLabelText('Name'), 'Payments API');
    await userEvent.type(within(dialog).getByLabelText('Description'), 'Card payments');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create project' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/projects/p1'));
    expect(await screen.findByRole('heading', { name: 'Payments API' })).toBeInTheDocument();
    const post = fetchMock.mock.calls.find(([url, init]) => url === '/api/projects' && init?.method === 'POST');
    expect(JSON.parse(String(post![1]!.body))).toEqual({ name: 'Payments API', description: 'Card payments' });
  });

  it('lets owners manage members and change roles', async () => {
    const fetchMock = mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project: project() } },
      'GET /api/projects/p1/members': {
        body: { data: [member('m1', 'OWNER', 'Ada', testUser.id), member('m2', 'VIEWER', 'Bob')] },
      },
      'PATCH /api/projects/p1/members/m2': { body: { member: member('m2', 'MAINTAINER', 'Bob') } },
      'POST /api/projects/p1/members': {
        status: 404,
        body: { error: { code: 'NOT_FOUND', message: 'No active API Guardian account uses that email. Ask them to sign up first.' } },
      },
    });
    renderApp('/projects/p1/members');

    const roleSelect = await screen.findByLabelText('Role for Bob');
    await userEvent.selectOptions(roleSelect, 'MAINTAINER');
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url, init]) => url === '/api/projects/p1/members/m2' && init?.method === 'PATCH')).toBe(true),
    );

    await userEvent.type(screen.getByLabelText('Email'), 'ghost@example.com');
    await userEvent.click(screen.getByRole('button', { name: /add/i }));
    expect(await screen.findByText(/ask them to sign up first/i)).toBeInTheDocument();
  });

  it('shows viewers a read-only member list and no settings tab', async () => {
    mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project: project({ role: 'VIEWER' }) } },
      'GET /api/projects/p1/members': {
        body: { data: [member('m1', 'OWNER', 'Owner'), member('m2', 'VIEWER', 'Ada', testUser.id)] },
      },
    });
    renderApp('/projects/p1/members');

    expect(await screen.findByText('owner@example.com')).toBeInTheDocument();
    expect(screen.queryByText('Add a member')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Role for Owner')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();
    // They can still leave.
    expect(screen.getByRole('button', { name: 'Leave' })).toBeInTheDocument();
  });

  it('requires typing the exact project name before deleting', async () => {
    const fetchMock = mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project: project() } },
      'DELETE /api/projects/p1': { status: 204 },
      'GET /api/projects': { body: { data: [] } },
    });
    const { router } = renderApp('/projects/p1/settings');

    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Delete project' });
    expect(confirm).toBeDisabled();

    await userEvent.type(within(dialog).getByLabelText(/to confirm/), 'Payments API');
    expect(confirm).toBeEnabled();
    await userEvent.click(confirm);

    await waitFor(() => expect(router.state.location.pathname).toBe('/projects'));
    const del = fetchMock.mock.calls.find(([, init]) => init?.method === 'DELETE');
    expect(JSON.parse(String(del![1]!.body))).toEqual({ confirm: 'Payments API' });
  });

  it('shows a not-found state for inaccessible projects', async () => {
    mockApi({
      ...session,
      'GET /api/projects/nope': { status: 404, body: { error: { code: 'NOT_FOUND', message: 'Project not found' } } },
    });
    renderApp('/projects/nope');
    expect(await screen.findByText('Project not found')).toBeInTheDocument();
  });
});
