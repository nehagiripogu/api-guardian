import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setAccessToken } from '@/api/client';
import type { Consumer } from '@/api/consumers';
import type { Project } from '@/api/projects';
import { mockApi, renderApp, testUser } from '@/test/utils';

const session = {
  'POST /api/auth/refresh': { body: { user: { ...testUser, role: 'USER' }, accessToken: 't' } },
};

const project = (role: Project['role']): Project => ({
  id: 'p1',
  name: 'Orders',
  slug: 'orders',
  description: null,
  archivedAt: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  createdBy: null,
  role,
  counts: { versions: 1, members: 1, consumers: 1, comparisons: 0 },
  latestVersion: { id: 'v1', label: '1.0.0', createdAt: '2026-12-01T10:00:00.000Z' },
});

const checkout: Consumer = {
  id: 'k1',
  name: 'Checkout',
  team: 'Payments',
  contactEmail: 'payments@example.com',
  repositoryUrl: null,
  description: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  dependencies: [
    { id: 'd1', method: 'POST', pathPattern: '/orders', matches: 1 },
    { id: 'd2', method: '*', pathPattern: '/invoices/**', matches: 0 },
  ],
};

const version = {
  id: 'v1',
  operations: [
    { key: 'GET /orders', method: 'GET', path: '/orders' },
    { key: 'POST /orders', method: 'POST', path: '/orders' },
  ],
};

describe('consumers page', () => {
  beforeEach(() => setAccessToken(null));
  afterEach(() => vi.unstubAllGlobals());

  it('lists consumers with their endpoints and flags patterns that match nothing', async () => {
    mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project: project('VIEWER') } },
      'GET /api/projects/p1/consumers': { body: { latestVersion: '1.0.0', data: [checkout] } },
    });
    renderApp('/projects/p1/consumers');
    expect(await screen.findByText('Checkout')).toBeInTheDocument();
    expect(screen.getByText('Payments')).toBeInTheDocument();
    expect(screen.getByText('/invoices/**')).toBeInTheDocument();
    expect(screen.getByText('matches nothing in 1.0.0')).toBeInTheDocument();
    // Viewers can't change anything.
    expect(screen.queryByRole('button', { name: 'Add consumer' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Checkout' })).not.toBeInTheDocument();
  });

  it('adds a consumer with its endpoints and shows server-side errors on the field', async () => {
    let sent: unknown;
    let attempt = 0;
    mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project: project('MAINTAINER') } },
      'GET /api/projects/p1/consumers': { body: { latestVersion: '1.0.0', data: [] } },
      'GET /api/projects/p1/versions/v1': { body: { version } },
      'POST /api/projects/p1/consumers': ({ body }) => {
        sent = JSON.parse(String(body));
        attempt++;
        return attempt === 1
          ? {
              status: 409,
              body: {
                error: {
                  code: 'NAME_TAKEN',
                  message: 'Taken',
                  details: {
                    fieldErrors: {
                      name: ['A consumer with this name already exists in this project'],
                    },
                  },
                },
              },
            }
          : { status: 201, body: { consumer: { ...checkout, name: 'Mobile' } } };
      },
    });
    renderApp('/projects/p1/consumers');
    expect(await screen.findByText('No consumers yet')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add consumer' }));

    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Checkout');
    await userEvent.type(within(dialog).getByLabelText('Path 1'), '/orders');
    await userEvent.selectOptions(within(dialog).getByLabelText('Method 1'), 'POST');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add endpoint' }));
    await userEvent.selectOptions(within(dialog).getByLabelText('Method 2'), '*');
    await userEvent.type(within(dialog).getByLabelText('Path 2'), '/invoices/**');
    // Paths from the latest version are offered as suggestions.
    await waitFor(() => expect(dialog.querySelectorAll('datalist option')).toHaveLength(1));

    await userEvent.click(within(dialog).getByRole('button', { name: 'Add consumer' }));
    expect(
      await within(dialog).findByText('A consumer with this name already exists in this project'),
    ).toBeInTheDocument();
    expect(sent).toEqual({
      name: 'Checkout',
      team: null,
      contactEmail: null,
      repositoryUrl: null,
      description: null,
      dependencies: [
        { method: 'POST', pathPattern: '/orders' },
        { method: '*', pathPattern: '/invoices/**' },
      ],
    });

    const name = within(dialog).getByLabelText('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Mobile');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add consumer' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
