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
  comparisonId: 'c1',
  impact: {
    consumersTotal: 2,
    affected: [
      {
        consumerId: 'k1',
        name: 'Checkout',
        risk: 'BREAKING',
        maxSeverity: 'CRITICAL',
        breaking: 2,
        potentiallyBreaking: 0,
        changeIndexes: [1, 2],
        endpoints: ['POST /orders', 'POST /orders/{id}/cancel'],
      },
    ],
    unaffected: [{ consumerId: 'k2', name: 'Status page' }],
  },
  createdAt: '2026-12-03T10:00:00.000Z',
  engineVersion: '1.0.0',
  rulesVersion: '1.0.0',
  scoreVersion: '1.0.0',
  score: 40,
  scoreBreakdown: {
    scoreVersion: '1.0.0',
    score: 40,
    totalDeduction: 60,
    clamped: false,
    weights: { CRITICAL: 30, HIGH: 20, MEDIUM: 10, LOW: 4, INFO: 0 },
    factors: { BREAKING: 1, POTENTIALLY_BREAKING: 0.4, NON_BREAKING: 0, DOCUMENTATION: 0 },
    lines: [
      { classification: 'BREAKING', severity: 'CRITICAL', count: 2, pointsEach: 30, points: 60 },
      { classification: 'NON_BREAKING', severity: 'INFO', count: 1, pointsEach: 0, points: 0 },
    ],
  },
  summary: {
    total: 3,
    apiWide: 1,
    operationsAdded: 0,
    operationsRemoved: 1,
    operationsChanged: 1,
    breaking: 2,
    potentiallyBreaking: 0,
    nonBreaking: 1,
    documentation: 0,
    maxSeverity: 'CRITICAL',
    bySeverity: { CRITICAL: 2, HIGH: 0, MEDIUM: 0, LOW: 0, INFO: 1 },
  },
  changes: [
    {
      ruleId: 'server.added',
      operation: null,
      location: 'servers',
      message: 'Server https://api.test/v2 added',
      after: 'https://api.test/v2',
      classification: 'NON_BREAKING',
      severity: 'INFO',
      explanation: 'A new base URL is available; existing URLs keep working.',
      migration: 'Optional: https://api.test/v2 can be used as a base URL.',
      points: 0,
    },
    {
      ruleId: 'request.schema.property.added.required',
      operation: { key: 'POST /orders', method: 'POST', path: '/orders' },
      location: 'requestBody.content["application/json"].schema.properties.currency',
      message: 'Required property "currency" added',
      after: { type: 'string', enum: ['EUR', 'USD'] },
      classification: 'BREAKING',
      severity: 'CRITICAL',
      explanation: 'Requests without the field "currency" in the request body will be rejected.',
      migration: 'Include the field "currency" in the request body in every request.',
      points: 30,
    },
    {
      ruleId: 'operation.removed',
      operation: { key: 'POST /orders/{}/cancel', method: 'POST', path: '/orders/{id}/cancel' },
      location: '',
      message: 'Endpoint POST /orders/{id}/cancel was removed',
      classification: 'BREAKING',
      severity: 'CRITICAL',
      explanation: 'Every call to this endpoint will now fail (typically 404 or 405).',
      migration: 'Stop calling POST /orders/{id}/cancel.',
      points: 30,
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

    expect(screen.getByRole('status')).toHaveTextContent('Breaking changes');
    expect(screen.getByRole('status')).toHaveTextContent('highest severity Critical');
    expect(
      screen.getByText(
        'Requests without the field "currency" in the request body will be rejected.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('API-wide', { selector: 'span' })).toBeInTheDocument();

    // Breaking groups come before the non-breaking API-wide one.
    const headings = screen
      .getAllByText(/^(API-wide|\/orders.*)$/, { selector: 'code, span' })
      .map((e) => e.textContent?.trim());
    expect(headings.at(-1)).toBe('API-wide');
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

  it('filters by classification and minimum severity', async () => {
    mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project } },
      'GET /api/projects/p1/versions': { body: { data: versions } },
      'GET /api/projects/p1/compare': { body: result('v2', 'v3') },
    });
    renderApp('/projects/p1/compare');
    await screen.findByText('Required property "currency" added');
    expect(screen.getByText('Showing 3 of 3')).toBeInTheDocument();

    const breaking = screen.getByRole('button', { name: /Breaking\s*2/ });
    await userEvent.click(breaking);
    expect(breaking).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('Showing 1 of 3')).toBeInTheDocument();
    expect(screen.queryByText('Required property "currency" added')).not.toBeInTheDocument();
    await userEvent.click(breaking);

    await userEvent.selectOptions(screen.getByLabelText('Minimum severity'), 'HIGH');
    expect(screen.getByText('Showing 2 of 3')).toBeInTheDocument();
    expect(screen.queryByText('Server https://api.test/v2 added')).not.toBeInTheDocument();
  });

  it('calls a diff without breaking changes backward compatible', async () => {
    const r = result('v2', 'v3');
    mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project } },
      'GET /api/projects/p1/versions': { body: { data: versions } },
      'GET /api/projects/p1/compare': {
        body: {
          ...r,
          summary: { ...r.summary, total: 1, breaking: 0, maxSeverity: 'INFO' },
          changes: [r.changes[0]],
        },
      },
    });
    renderApp('/projects/p1/compare');
    expect(await screen.findByText('Backward compatible')).toBeInTheDocument();
    expect(screen.getByText(/Existing clients keep working/)).toBeInTheDocument();
  });

  it('shows the compatibility score and how it was calculated', async () => {
    mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project } },
      'GET /api/projects/p1/versions': { body: { data: versions } },
      'GET /api/projects/p1/compare': { body: result('v2', 'v3') },
    });
    renderApp('/projects/p1/compare');
    expect(await screen.findByTestId('score')).toHaveTextContent('40');
    expect(screen.getByRole('meter', { name: 'Compatibility score' })).toHaveAttribute(
      'aria-valuenow',
      '40',
    );
    expect(screen.getByText('High risk')).toBeInTheDocument();
    expect(screen.getAllByText('−30 pts')).toHaveLength(2);

    await userEvent.click(screen.getByRole('button', { name: 'How this score is calculated' }));
    const deductions = screen.getByRole('table', { name: 'Deductions' });
    expect(within(deductions).getByText('−60')).toBeInTheDocument();
    expect(within(deductions).getByText(/Score: 100 − 60/)).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Severity weight' })).toHaveTextContent(
      'Critical30 pts',
    );
  });

  it("shows each version's score against the previous one, on the versions list and overview", async () => {
    const stored = {
      id: 'c1',
      base: { ...versions[1]!, title: 'Orders API' },
      target: { ...versions[0]!, title: 'Orders API' },
      score: 40,
      breakingCount: 2,
      potentiallyBreakingCount: 0,
      nonBreakingCount: 1,
      documentationCount: 0,
      totalChanges: 3,
      maxSeverity: 'CRITICAL',
      createdAt: '2026-12-03T10:00:00.000Z',
      current: true,
    };
    mockApi({
      ...session,
      'GET /api/projects/p1': {
        body: {
          project: {
            ...project,
            latestVersion: { id: 'v3', label: '3.0.0', createdAt: versions[0]!.createdAt },
          },
        },
      },
      'GET /api/projects/p1/versions': { body: { data: versions } },
      'GET /api/projects/p1/comparisons': { body: { data: [stored] } },
    });
    const { router } = renderApp('/projects/p1/versions');

    const link = await screen.findByRole('link', { name: 'Score 40, view comparison' });
    expect(link).toHaveTextContent('2 breaking');
    expect(screen.getByText('First version')).toBeInTheDocument(); // v1 has nothing before it
    expect(
      within(screen.getByRole('table')).getByRole('link', { name: 'Compare' }),
    ).toHaveAttribute('href', '/projects/p1/compare?base=v1&target=v2');
    await userEvent.click(link);
    await waitFor(() => expect(router.state.location.search).toBe('?base=v2&target=v3'));

    await router.navigate('/projects/p1');
    expect(await screen.findByText('Latest compatibility score')).toBeInTheDocument();
    expect(screen.getByText(/2\.0\.0 → 3\.0\.0/)).toBeInTheDocument();
  });

  it('shows which consumers are affected and filters changes to one of them', async () => {
    mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project } },
      'GET /api/projects/p1/versions': { body: { data: versions } },
      'GET /api/projects/p1/compare': { body: result('v2', 'v3') },
    });
    renderApp('/projects/p1/compare');
    const list = await screen.findByRole('list', { name: 'Affected consumers' });
    expect(within(list).getByText('Checkout')).toBeInTheDocument();
    expect(within(list).getByText(/2 breaking on 2 endpoints/)).toBeInTheDocument();
    expect(screen.getByText('1 of 2 affected')).toBeInTheDocument();
    expect(screen.getByText('Not affected: Status page')).toBeInTheDocument();

    await userEvent.click(within(list).getByRole('button', { name: 'Show changes for Checkout' }));
    expect(screen.getByText('Showing 2 of 3')).toBeInTheDocument();
    expect(screen.queryByText('Server https://api.test/v2 added')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(screen.getByText('Showing 3 of 3')).toBeInTheDocument();
  });

  it('suggests adding consumers when none are registered', async () => {
    mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project } },
      'GET /api/projects/p1/versions': { body: { data: versions } },
      'GET /api/projects/p1/compare': {
        body: {
          ...result('v2', 'v3'),
          impact: { consumersTotal: 0, affected: [], unaffected: [] },
        },
      },
    });
    renderApp('/projects/p1/compare');
    expect(await screen.findByRole('link', { name: 'Add the apps that use it' })).toHaveAttribute(
      'href',
      '/projects/p1/consumers',
    );
  });

  it('shows what to do for each breaking change and a migration guide that can be copied', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const markdown = '# Migration guide: 2.0.0 → 3.0.0\n';
    mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project } },
      'GET /api/projects/p1/versions': { body: { data: versions } },
      'GET /api/projects/p1/compare': { body: result('v2', 'v3') },
      'GET /api/projects/p1/compare/guide': ({ url }) =>
        url.includes('format=markdown')
          ? { body: markdown }
          : {
              body: {
                guide: {
                  base: '2.0.0',
                  target: '3.0.0',
                  score: 40,
                  verdict: 'BREAKING',
                  required: [
                    {
                      endpoint: 'POST /orders',
                      items: [
                        {
                          severity: 'CRITICAL',
                          message: 'Required property "currency" added',
                          action:
                            'Include the field "currency" in the request body in every request.',
                          location: 'requestBody',
                        },
                      ],
                    },
                  ],
                  review: [],
                  deprecations: [],
                  providerAlternatives: [
                    {
                      endpoint: 'POST /orders',
                      change: 'Required property "currency" added',
                      suggestion: 'Make the new field optional with a server-side default.',
                    },
                  ],
                },
              },
            },
    });
    renderApp('/projects/p1/compare');
    expect(
      await screen.findByText('Include the field "currency" in the request body in every request.'),
    ).toBeInTheDocument();
    // Safe changes don't get a "What to do" line.
    expect(screen.queryByText(/can be used as a base URL/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('tab', { name: 'Migration guide' }));
    expect(await screen.findByText('Required changes')).toBeInTheDocument();
    expect(
      screen.getByRole('checkbox', { name: 'Done: Required property "currency" added' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Make the new field optional with a server-side default.'),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Copy as Markdown' }));
    // mockApi always JSON-encodes bodies; the real endpoint sends the Markdown as plain text.
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(JSON.stringify(markdown)));
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('downloads the report as PDF, CSV or JSON under the server file name', async () => {
    const createObjectURL = vi.fn(() => 'blob:report');
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const fetchMock = mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project } },
      'GET /api/projects/p1/versions': { body: { data: versions } },
      'GET /api/projects/p1/compare': { body: result('v2', 'v3') },
      'GET /api/projects/p1/compare/report': ({ url }) =>
        url.includes('format=csv')
          ? { status: 403, body: { error: { code: 'FORBIDDEN', message: 'Not allowed' } } }
          : {
              body: 'report',
              headers: {
                'Content-Disposition':
                  'attachment; filename=api-guardian_orders_2.0.0-to-3.0.0.pdf',
              },
            },
    });
    const user = userEvent.setup();
    renderApp('/projects/p1/compare');
    await user.click(await screen.findByRole('button', { name: 'Download PDF report' }));

    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    const call = fetchMock.mock.calls.find(([u]) => String(u).includes('/compare/report'))!;
    expect(String(call[0])).toBe('/api/projects/p1/compare/report?base=v2&target=v3&format=pdf');
    const anchor = click.mock.contexts[0] as HTMLAnchorElement;
    expect(anchor.download).toBe('api-guardian_orders_2.0.0-to-3.0.0.pdf');
    expect(createObjectURL).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Download CSV report' }));
    expect(
      await screen.findByText('Could not download the report: Not allowed'),
    ).toBeInTheDocument();
    click.mockRestore();
  });
});
