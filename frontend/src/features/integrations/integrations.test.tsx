import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ApiKey, GithubConnection, Webhook, WebhookDelivery } from '@/api/integrations';
import type { Project, ProjectRole } from '@/api/projects';
import { mockApi, renderApp, testUser } from '@/test/utils';

const session = {
  'POST /api/auth/refresh': { body: { user: { ...testUser, role: 'USER' }, accessToken: 't' } },
  'GET /api/health': {
    body: { status: 'ok', db: 'up', uptime: 5, timestamp: '2026-12-21T10:00:00.000Z' },
  },
};

const project = (role: ProjectRole): Project => ({
  id: 'p1',
  name: 'Orders',
  slug: 'orders',
  description: null,
  archivedAt: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  createdBy: null,
  role,
  counts: { versions: 1, members: 1, consumers: 0, comparisons: 0 },
  latestVersion: null,
});

const connection: GithubConnection = {
  id: 'g1',
  owner: 'acme',
  repo: 'orders',
  repository: 'acme/orders',
  htmlUrl: 'https://github.com/acme/orders',
  branch: 'main',
  specPath: 'docs/openapi.yaml',
  autoImport: true,
  hasToken: false,
  tokenKind: null,
  lastSyncedSha: null,
  lastSyncedAt: null,
  webhookUrl: 'http://localhost:4000/api/github/webhook/g1',
  connectedBy: { id: 'u1', name: 'Ada Lovelace' },
  createdAt: '2026-12-21T10:00:00.000Z',
};

const webhook: Webhook = {
  id: 'w1',
  url: 'https://hooks.example.com/ag',
  description: 'Slack relay',
  events: ['version.created', 'comparison.breaking'],
  isActive: true,
  createdAt: '2026-12-21T10:00:00.000Z',
  lastDelivery: {
    id: 'd1',
    event: 'version.created',
    status: 'FAILED',
    responseStatus: 500,
    createdAt: '2026-12-21T10:00:00.000Z',
  },
};

const delivery: WebhookDelivery = {
  id: 'd1',
  event: 'version.created',
  status: 'FAILED',
  attempts: 5,
  responseStatus: 500,
  responseBody: 'boom',
  error: 'Endpoint responded 500',
  nextAttemptAt: null,
  deliveredAt: null,
  createdAt: '2026-12-21T10:00:00.000Z',
  payload: { event: 'version.created', data: { version: { label: '1.0.0' } } },
};

const apiKey: ApiKey = {
  id: 'k1',
  name: 'GitHub Actions',
  prefix: 'agk_abcdefgh',
  lastUsedAt: null,
  revokedAt: null,
  createdAt: '2026-12-21T10:00:00.000Z',
  createdBy: { id: 'u1', name: 'Ada Lovelace' },
};

const base = '/api/projects/p1';

function maintainerApi(overrides: Record<string, unknown> = {}) {
  return {
    ...session,
    [`GET ${base}`]: { body: { project: project('MAINTAINER') } },
    [`GET ${base}/github`]: { body: { connection: null, oauthEnabled: false } },
    [`GET ${base}/webhooks`]: {
      body: { data: [], events: ['version.created', 'comparison.breaking'] },
    },
    [`GET ${base}/api-keys`]: { body: { data: [] } },
    ...overrides,
  };
}

describe('Integrations page', () => {
  it('connects a repository, imports the spec and reveals the push webhook secret', async () => {
    let current: GithubConnection | null = null;
    const fetchMock = mockApi(
      maintainerApi({
        [`GET ${base}/github`]: () => ({ body: { connection: current, oauthEnabled: false } }),
        [`PUT ${base}/github`]: () => {
          current = connection;
          return { status: 201, body: { connection } };
        },
        [`POST ${base}/github/import`]: {
          status: 201,
          body: { status: 'created', sha: 'a'.repeat(40), version: { id: 'v1', label: '1.0.0' } },
        },
        [`GET ${base}/github/webhook-secret`]: { body: { secret: 'gh-secret-value' } },
      }),
    );
    const user = userEvent.setup();
    renderApp('/projects/p1/integrations');

    await user.type(await screen.findByLabelText('Repository'), 'acme/orders');
    await user.type(screen.getByLabelText('Spec file path'), 'docs/openapi.yaml');
    await user.click(screen.getByRole('button', { name: 'Connect repository' }));

    await waitFor(() => {
      const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
      expect(JSON.parse(String(put![1]!.body))).toEqual({
        repository: 'acme/orders',
        branch: 'main',
        specPath: 'docs/openapi.yaml',
        autoImport: true,
      });
    });
    expect(await screen.findByRole('link', { name: 'acme/orders' })).toHaveAttribute(
      'href',
      'https://github.com/acme/orders',
    );
    expect(screen.getByText('Public (no token)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Authorize with GitHub/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Import now' }));
    expect(
      await screen.findByText('Imported version 1.0.0 from commit aaaaaaa.'),
    ).toBeInTheDocument();

    expect(screen.getByLabelText('Payload URL')).toHaveTextContent(
      'http://localhost:4000/api/github/webhook/g1',
    );
    await user.click(screen.getByRole('button', { name: 'Show secret' }));
    expect(await screen.findByLabelText('Secret')).toHaveTextContent('gh-secret-value');
  });

  it('shows field errors from the server and keeps a stored token unless asked to remove it', async () => {
    let body: unknown;
    mockApi(
      maintainerApi({
        [`GET ${base}/github`]: {
          body: {
            connection: { ...connection, hasToken: true, tokenKind: 'PAT' },
            oauthEnabled: true,
          },
        },
        [`PUT ${base}/github`]: (init: RequestInit) => {
          body = JSON.parse(String(init.body));
          return {
            status: 400,
            body: {
              error: {
                code: 'VALIDATION_ERROR',
                message: 'Invalid',
                details: { fieldErrors: { specPath: ['Path to a .yaml, .yml or .json file'] } },
              },
            },
          };
        },
      }),
    );
    const user = userEvent.setup();
    renderApp('/projects/p1/integrations');
    expect(await screen.findByText('Personal access token')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Authorize with GitHub' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByText('A token is stored. Leave empty to keep it.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Path to a .yaml, .yml or .json file')).toBeInTheDocument();
    expect(body).not.toHaveProperty('token');

    await user.click(screen.getByLabelText('Remove the stored token'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(body).toMatchObject({ token: null }));
  });

  it('adds a webhook, shows its secret once and redelivers from the delivery log', async () => {
    let hooks: Webhook[] = [];
    let created: unknown;
    const fetchMock = mockApi(
      maintainerApi({
        [`GET ${base}/webhooks`]: () => ({
          body: { data: hooks, events: ['version.created', 'comparison.breaking'] },
        }),
        [`POST ${base}/webhooks`]: (init: RequestInit) => {
          created = JSON.parse(String(init.body));
          hooks = [webhook];
          return { status: 201, body: { webhook, secret: 'whsec_once' } };
        },
        [`GET ${base}/webhooks/w1/deliveries`]: { body: { data: [delivery] } },
        [`POST ${base}/webhooks/deliveries/d1/redeliver`]: {
          body: { delivery: { ...delivery, status: 'SUCCESS' } },
        },
      }),
    );
    const user = userEvent.setup();
    renderApp('/projects/p1/integrations');

    expect(await screen.findByText('No webhooks yet')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add webhook' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Payload URL'), 'https://hooks.example.com/ag');
    await user.click(within(dialog).getByLabelText(/comparison\.breaking/));
    await user.click(within(dialog).getByRole('button', { name: 'Add webhook' }));

    await waitFor(() =>
      expect(created).toEqual({
        url: 'https://hooks.example.com/ag',
        description: null,
        events: ['version.created'],
      }),
    );
    const secret = await screen.findByText(/You won.t be able to see it again/);
    expect(
      within(secret.closest('[role=status]') as HTMLElement).getByLabelText('Signing secret'),
    ).toHaveTextContent('whsec_once');
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByText('whsec_once')).not.toBeInTheDocument();

    const row = within(screen.getByRole('list', { name: 'Webhooks' }));
    expect(row.getByText('Last: Failed (500)')).toBeInTheDocument();
    await user.click(row.getByRole('button', { name: /hooks\.example\.com/ }));
    const log = await screen.findByRole('table', { name: 'Recent deliveries' });
    expect(within(log).getByText('Endpoint responded 500')).toBeInTheDocument();
    await user.click(within(log).getByRole('button', { name: 'Redeliver' }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).endsWith('/webhooks/deliveries/d1/redeliver'),
        ),
      ).toBe(true),
    );
  });

  it('creates an API key shown once and revokes it after confirmation', async () => {
    let keys: ApiKey[] = [];
    mockApi(
      maintainerApi({
        [`GET ${base}/api-keys`]: () => ({ body: { data: keys } }),
        [`POST ${base}/api-keys`]: () => {
          keys = [apiKey];
          return { status: 201, body: { apiKey, key: 'agk_full_secret_key' } };
        },
        [`DELETE ${base}/api-keys/k1`]: () => {
          keys = [{ ...apiKey, revokedAt: '2026-12-21T11:00:00.000Z' }];
          return { body: { apiKey: keys[0] } };
        },
      }),
    );
    const user = userEvent.setup();
    renderApp('/projects/p1/integrations');

    await user.click(await screen.findByRole('button', { name: 'Create key' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Name'), 'GitHub Actions');
    await user.click(within(dialog).getByRole('button', { name: 'Create key' }));
    expect(await screen.findByLabelText('API key')).toHaveTextContent('agk_full_secret_key');

    const list = within(await screen.findByRole('list', { name: 'API keys' }));
    expect(list.getByText('agk_abcdefgh…')).toBeInTheDocument();
    await user.click(list.getByRole('button', { name: 'Revoke' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Revoke' }));
    expect(await list.findByText('Revoked')).toBeInTheDocument();
  });

  it('is read-only for viewers and reports a failed GitHub authorization', async () => {
    mockApi({
      ...session,
      [`GET ${base}`]: { body: { project: project('VIEWER') } },
      [`GET ${base}/github`]: { body: { connection, oauthEnabled: true } },
    });
    renderApp(
      '/projects/p1/integrations?github=error&message=GitHub%20authorization%20was%20cancelled',
    );
    expect(await screen.findByText('GitHub authorization was cancelled')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'acme/orders' })).toBeInTheDocument();
    for (const name of ['Import now', 'Edit', 'Disconnect', 'Authorize with GitHub']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    expect(screen.queryByText('Payload URL')).not.toBeInTheDocument();
    expect(
      screen.getByText('Webhooks and CI keys are managed by project maintainers.'),
    ).toBeInTheDocument();
  });
});
