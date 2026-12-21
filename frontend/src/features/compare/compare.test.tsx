import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setAccessToken } from '@/api/client';
import type { CompareResult } from '@/api/compare';
import type { Project } from '@/api/projects';
import type { ApiVersion } from '@/api/versions';
import { mockApi, renderApp, testUser } from '@/test/utils';

const session = {
  'POST /api/auth/refresh': { body: { user: { ...testUser, role: 'USER' }, accessToken: 't' } },
};

const project: Project = {
  id: 'p1',
  name: 'Orders',
  slug: 'orders',
  description: null,
  archivedAt: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  createdBy: null,
  role: 'VIEWER',
  counts: { versions: 2, members: 1, consumers: 0, comparisons: 0 },
  latestVersion: null,
};

const version = (id: string, label: string, day: number): ApiVersion => ({
  id,
  projectId: 'p1',
  label,
  semver: label,
  notes: null,
  format: 'YAML',
  specVersion: '3.0.3',
  title: 'Orders API',
  apiVersion: label,
  checksum: id,
  endpointCount: 4,
  source: 'UPLOAD',
  sourceRef: null,
  createdAt: `2026-12-0${day}T10:00:00.000Z`,
  createdBy: null,
});

// Newest first, like the API.
const versions = [version('v3', '3.0.0', 3), version('v2', '2.0.0', 2), version('v1', '1.0.0', 1)];

const result = (base: string, target: string): CompareResult => ({
  base: { ...versions.find((v) => v.id === base)!, title: 'Orders API' },
  target: { ...versions.find((v) => v.id === target)!, title: 'Orders API' },
  engineVersion: '1.0.0',
  summary: { total: 3, apiWide: 1, operationsAdded: 0, operationsRemoved: 1, operationsChanged: 1 },
  changes: [
    {
      ruleId: 'server.added',
      operation: null,
      location: 'servers',
      message: 'Server https://api.test/v2 added',
      after: 'https://api.test/v2',
    },
    {
      ruleId: 'request.schema.property.added.required',
      operation: { key: 'POST /orders', method: 'POST', path: '/orders' },
      location: 'requestBody.content["application/json"].schema.properties.currency',
      message: 'Required property "currency" added',
      after: { type: 'string', enum: ['EUR', 'USD'] },
    },
    {
      ruleId: 'operation.removed',
      operation: { key: 'POST /orders/{}/cancel', method: 'POST', path: '/orders/{id}/cancel' },
      location: '',
      message: 'Endpoint POST /orders/{id}/cancel was removed',
    },
  ],
});

describe('compare page', () => {
  beforeEach(() => setAccessToken(null));
  afterEach(() => vi.unstubAllGlobals());

  it('compares the previous version with the latest by default and groups changes by endpoint', async () => {
    const fetchMock = mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project } },
      'GET /api/projects/p1/versions': { body: { data: versions } },
      'GET /api/projects/p1/compare': ({ url }) => {
        const q = new URL(url, 'http://x').searchParams;
        return { body: result(q.get('base')!, q.get('target')!) };
      },
    });
    renderApp('/projects/p1/compare');

    expect(await screen.findByText('Required property "currency" added')).toBeInTheDocument();
    expect(screen.getByLabelText('From (base)')).toHaveValue('v2');
    expect(screen.getByLabelText('To (target)')).toHaveValue('v3');
    expect(
      fetchMock.mock.calls.some(
        ([u]) => String(u) === '/api/projects/p1/compare?base=v2&target=v3',
      ),
    ).toBe(true);

    expect(screen.getByText('API-wide', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByText('Removed endpoint')).toBeInTheDocument();
    expect(screen.getByText('/orders/{id}/cancel')).toBeInTheDocument();

    // Expand before/after.
    const row = screen.getByText('Required property "currency" added').closest('li')!;
    await userEvent.click(within(row).getByRole('button', { name: 'Show details' }));
    expect(within(row).getByText(/"EUR"/)).toBeInTheDocument();
  });

  it('lets the user pick and swap versions, keeping them in the URL', async () => {
    const fetchMock = mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project } },
      'GET /api/projects/p1/versions': { body: { data: versions } },
      'GET /api/projects/p1/compare': ({ url }) => {
        const q = new URL(url, 'http://x').searchParams;
        return { body: result(q.get('base')!, q.get('target')!) };
      },
    });
    const { router } = renderApp('/projects/p1/compare');
    await screen.findByText('Required property "currency" added');

    await userEvent.selectOptions(screen.getByLabelText('From (base)'), 'v1');
    await waitFor(() => expect(router.state.location.search).toBe('?base=v1&target=v3'));
    await userEvent.click(screen.getByRole('button', { name: 'Swap versions' }));
    await waitFor(() => expect(router.state.location.search).toBe('?base=v3&target=v1'));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([u]) => String(u) === '/api/projects/p1/compare?base=v3&target=v1',
        ),
      ).toBe(true),
    );

    await userEvent.type(screen.getByLabelText('Filter changes'), 'cancel');
    expect(screen.queryByText('Required property "currency" added')).not.toBeInTheDocument();
    expect(screen.getByText('Endpoint POST /orders/{id}/cancel was removed')).toBeInTheDocument();
  });

  it('asks for two versions when there are fewer', async () => {
    mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project } },
      'GET /api/projects/p1/versions': { body: { data: [versions[0]] } },
    });
    renderApp('/projects/p1/compare');
    expect(await screen.findByText('Two versions needed')).toBeInTheDocument();
  });

  it('says so when two versions are identical', async () => {
    mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project } },
      'GET /api/projects/p1/versions': { body: { data: versions } },
      'GET /api/projects/p1/compare': {
        body: {
          ...result('v2', 'v3'),
          summary: {
            total: 0,
            apiWide: 0,
            operationsAdded: 0,
            operationsRemoved: 0,
            operationsChanged: 0,
          },
          changes: [],
        },
      },
    });
    renderApp('/projects/p1/compare');
    expect(await screen.findByText('No differences')).toBeInTheDocument();
  });
});
