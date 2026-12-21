import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ChangesPage, GlobalDashboard, ProjectDashboard } from '@/api/dashboard';
import type { Project } from '@/api/projects';
import { mockApi, renderApp, testUser } from '@/test/utils';

const session = {
  'POST /api/auth/refresh': { body: { user: { ...testUser, role: 'USER' }, accessToken: 't' } },
  'GET /api/health': {
    body: { status: 'ok', db: 'up', uptime: 5, timestamp: '2026-12-21T10:00:00.000Z' },
  },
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
  counts: { versions: 3, members: 1, consumers: 0, comparisons: 2 },
  latestVersion: null,
};

const v = (id: string, label: string, day: number) => ({
  id,
  label,
  title: 'Orders API',
  apiVersion: label,
  endpointCount: 4,
  source: 'UPLOAD',
  createdAt: `2026-12-0${day}T10:00:00.000Z`,
});
const release = (score: number, breaking: number, potentiallyBreaking: number, total: number) => ({
  comparisonId: 'c',
  score,
  breaking,
  potentiallyBreaking,
  nonBreaking: total - breaking - potentiallyBreaking,
  documentation: 0,
  total,
  maxSeverity: total ? ('CRITICAL' as const) : null,
});

const projectDashboard: ProjectDashboard = {
  totals: {
    versions: 3,
    consumers: 0,
    comparisons: 2,
    changes: 22,
    breakingReleases: 1,
    averageScore: 50,
    latestScore: 100,
  },
  timeline: [
    { version: v('v1', '1.0.0', 1), previous: null, comparison: null },
    {
      version: v('v2', '2.0.0', 2),
      previous: { id: 'v1', label: '1.0.0' },
      comparison: release(0, 8, 8, 22),
    },
    {
      version: v('v3', '2.1.0', 3),
      previous: { id: 'v2', label: '2.0.0' },
      comparison: release(100, 0, 0, 0),
    },
  ],
  distribution: {
    byClassification: { BREAKING: 8, POTENTIALLY_BREAKING: 8, NON_BREAKING: 5, DOCUMENTATION: 1 },
    bySeverity: { CRITICAL: 7, HIGH: 0, MEDIUM: 8, LOW: 1, INFO: 6 },
  },
};

describe('dashboards', () => {
  it('shows totals, the latest release of each project and recent uploads on the home page', async () => {
    const dashboard: GlobalDashboard = {
      totals: { projects: 2, versions: 3, consumers: 1, atRisk: 1 },
      projects: [
        {
          id: 'p1',
          name: 'Orders',
          slug: 'orders',
          versions: 3,
          consumers: 1,
          latestVersion: { id: 'v2', label: '2.0.0', createdAt: '2026-12-02T10:00:00.000Z' },
          previousVersion: { id: 'v1', label: '1.0.0', createdAt: '2026-12-01T10:00:00.000Z' },
          latest: {
            score: 12,
            breaking: 3,
            potentiallyBreaking: 1,
            total: 6,
            maxSeverity: 'CRITICAL',
          },
        },
        {
          id: 'p2',
          name: 'Billing',
          slug: 'billing',
          versions: 0,
          consumers: 0,
          latestVersion: null,
          previousVersion: null,
          latest: null,
        },
      ],
      recentUploads: [
        {
          id: 'v2',
          label: '2.0.0',
          title: 'Orders API',
          createdAt: '2026-12-02T10:00:00.000Z',
          project: { id: 'p1', name: 'Orders' },
          previous: { id: 'v1', label: '1.0.0' },
          score: 12,
          breaking: 3,
        },
        {
          id: 'v1',
          label: '1.0.0',
          title: 'Orders API',
          createdAt: '2026-12-01T10:00:00.000Z',
          project: { id: 'p1', name: 'Orders' },
          previous: null,
          score: null,
          breaking: null,
        },
      ],
    };
    mockApi({ ...session, 'GET /api/dashboard': { body: dashboard } });
    renderApp('/');

    const totals = await screen.findByRole('group', { name: 'Totals' });
    expect(within(totals).getByText('Breaking latest release').parentElement).toHaveTextContent(
      '1',
    );

    const latest = screen.getByRole('list', { name: 'Latest release by project' });
    const [orders, billing] = within(latest).getAllByRole('listitem');
    expect(orders).toHaveTextContent('1.0.0 → 2.0.0 · 3 breaking');
    expect(within(orders!).getByLabelText('Score 12')).toHaveTextContent('12');
    expect(within(orders!).getByRole('link', { name: '1.0.0 → 2.0.0' })).toHaveAttribute(
      'href',
      '/projects/p1/compare?base=v1&target=v2',
    );
    expect(billing).toHaveTextContent('No versions yet');
    expect(within(billing!).getByLabelText('Not scored yet')).toBeInTheDocument();

    const uploads = screen.getByRole('list', { name: 'Recent uploads' });
    expect(within(uploads).getAllByRole('listitem')[1]).toHaveTextContent('First version');
  });

  it('shows the release history on the project overview', async () => {
    mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project } },
      'GET /api/projects/p1/comparisons': { body: { data: [] } },
      'GET /api/projects/p1/dashboard': { body: projectDashboard },
    });
    renderApp('/projects/p1');

    const stats = await screen.findByRole('group', { name: 'Release statistics' });
    expect(within(stats).getByText('Breaking releases').parentElement).toHaveTextContent('1 of 2');
    expect(within(stats).getByText('Average score').parentElement).toHaveTextContent('50');

    const rows = within(screen.getByRole('table')).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('First version');
    expect(rows[2]).toHaveTextContent('2.0.0');
    expect(rows[2]).toHaveTextContent('8 breaking');
    expect(rows[3]).toHaveTextContent('No changes');
    expect(
      within(rows[2]!).getByRole('link', { name: 'Compare 1.0.0 with 2.0.0' }),
    ).toHaveAttribute('href', '/projects/p1/compare?base=v1&target=v2');
    expect(
      within(screen.getByRole('list', { name: 'Changes by severity' })).getAllByRole('listitem')[0],
    ).toHaveTextContent('Critical7');
  });

  it('asks for a second version before showing release charts', async () => {
    mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project } },
      'GET /api/projects/p1/comparisons': { body: { data: [] } },
      'GET /api/projects/p1/dashboard': {
        body: { ...projectDashboard, timeline: [projectDashboard.timeline[0]] },
      },
    });
    renderApp('/projects/p1');
    expect(await screen.findByText('No release history yet')).toBeInTheDocument();
  });
});

describe('change history', () => {
  const page = (url: string): ChangesPage => {
    const breakingOnly = url.includes('classification=BREAKING');
    const all = [
      {
        ruleId: 'operation.removed',
        operation: {
          key: 'POST /orders/{}/cancel',
          method: 'POST' as const,
          path: '/orders/{id}/cancel',
        },
        location: '',
        message: 'Endpoint removed',
        classification: 'BREAKING' as const,
        severity: 'CRITICAL' as const,
        explanation: 'Every call to this endpoint will now fail.',
        migration: 'Stop calling it.',
        points: 30,
        position: 0,
        comparisonId: 'c1',
        version: { id: 'v2', label: '2.0.0', createdAt: '2026-12-02T10:00:00.000Z' },
        previous: { id: 'v1', label: '1.0.0' },
      },
      {
        ruleId: 'server.added',
        operation: null,
        location: 'servers',
        message: 'Server added',
        classification: 'NON_BREAKING' as const,
        severity: 'INFO' as const,
        explanation: 'A new base URL is available.',
        migration: 'Optional.',
        points: 0,
        position: 1,
        comparisonId: 'c1',
        version: { id: 'v2', label: '2.0.0', createdAt: '2026-12-02T10:00:00.000Z' },
        previous: { id: 'v1', label: '1.0.0' },
      },
    ];
    const data = breakingOnly ? all.slice(0, 1) : all;
    return {
      data,
      total: data.length,
      page: 1,
      pageSize: 25,
      facets: {
        byClassification: {
          BREAKING: 1,
          POTENTIALLY_BREAKING: 0,
          NON_BREAKING: 1,
          DOCUMENTATION: 0,
        },
        bySeverity: breakingOnly
          ? { CRITICAL: 1, HIGH: 0, MEDIUM: 0, LOW: 0, INFO: 0 }
          : { CRITICAL: 1, HIGH: 0, MEDIUM: 0, LOW: 0, INFO: 1 },
      },
      versions: [{ id: 'v2', label: '2.0.0' }],
    };
  };

  it('filters changes by classification, release and text through the URL', async () => {
    const urls: string[] = [];
    mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project } },
      'GET /api/projects/p1/changes': ({ url }) => {
        urls.push(url);
        return { body: page(url) };
      },
    });
    const { router } = renderApp('/projects/p1/changes');

    const list = await screen.findByRole('list', { name: 'Changes' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(within(list).getAllByRole('listitem')[1]).toHaveTextContent('API-wide');
    expect(within(list).getAllByRole('link', { name: '1.0.0 → 2.0.0' })[0]).toHaveAttribute(
      'href',
      '/projects/p1/compare?base=v1&target=v2',
    );

    const classification = screen.getByRole('group', { name: 'Classification' });
    await userEvent.click(within(classification).getByRole('button', { name: /Breaking 1/ }));
    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: 'Changes' })).getAllByRole('listitem'),
      ).toHaveLength(1),
    );
    expect(within(classification).getByRole('button', { name: /^Breaking/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(router.state.location.search).toBe('?classification=BREAKING');

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Release' }), 'v2');
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search changes' }), 'cancel');
    await waitFor(() => expect(urls.at(-1)).toContain('q=cancel'));
    expect(urls.at(-1)).toContain('classification=BREAKING');
    expect(urls.at(-1)).toContain('version=v2');

    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(router.state.location.search).toBe(''));
    expect(screen.getByRole('searchbox', { name: 'Search changes' })).toHaveValue('');
  });
});
