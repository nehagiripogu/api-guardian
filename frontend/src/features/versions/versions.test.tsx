import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setAccessToken } from '@/api/client';
import type { Project } from '@/api/projects';
import type { ApiVersion, VersionDetail } from '@/api/versions';
import { mockApi, renderApp, testUser } from '@/test/utils';

const session = {
  'POST /api/auth/refresh': { body: { user: { ...testUser, role: 'USER' }, accessToken: 't' } },
};

const project = (overrides: Partial<Project> = {}): Project => ({
  id: 'p1',
  name: 'Petstore',
  slug: 'petstore',
  description: null,
  archivedAt: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  createdBy: null,
  role: 'MAINTAINER',
  counts: { versions: 0, members: 2, consumers: 0, comparisons: 0 },
  latestVersion: null,
  ...overrides,
});

const version: ApiVersion = {
  id: 'v1',
  projectId: 'p1',
  label: '1.0.0',
  semver: '1.0.0',
  notes: 'First import',
  format: 'YAML',
  specVersion: '3.0.3',
  title: 'Petstore',
  apiVersion: '1.0.0',
  checksum: 'abc',
  endpointCount: 2,
  source: 'UPLOAD',
  sourceRef: null,
  createdAt: '2026-12-02T10:00:00.000Z',
  createdBy: { id: 'u1', name: 'Ada' },
};

const detail: VersionDetail = {
  ...version,
  servers: ['https://api.petstore.test'],
  description: null,
  securitySchemes: [{ name: 'bearerAuth', type: 'http', scheme: 'bearer' }],
  tags: ['pets'],
  operations: [
    {
      key: 'GET /pets',
      method: 'GET',
      path: '/pets',
      operationId: 'listPets',
      summary: 'List pets',
      tags: ['pets'],
      deprecated: false,
      authenticated: true,
      parameterCount: 1,
      responseCodes: ['200'],
    },
    {
      key: 'DELETE /pets/{}',
      method: 'DELETE',
      path: '/pets/{petId}',
      operationId: 'deletePet',
      summary: null,
      tags: ['pets'],
      deprecated: true,
      authenticated: true,
      parameterCount: 1,
      responseCodes: ['204'],
    },
  ],
};

const SPEC = 'openapi: 3.0.3\ninfo:\n  title: Petstore\n  version: 1.0.0\npaths: {}\n';

describe('API versions', () => {
  beforeEach(() => setAccessToken(null));
  afterEach(() => vi.unstubAllGlobals());

  it('shows maintainers an empty state that leads to the upload page', async () => {
    mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project: project() } },
      'GET /api/projects/p1/versions': { body: { data: [] } },
    });
    const { router } = renderApp('/projects/p1/versions');
    await userEvent.click(await screen.findByRole('link', { name: /upload first version/i }));
    // The upload page is lazy-loaded; the navigation completes once its module has loaded.
    await waitFor(() => expect(router.state.location.pathname).toBe('/projects/p1/versions/new'));
  });

  it('hides uploading from viewers', async () => {
    mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project: project({ role: 'VIEWER' }) } },
      'GET /api/projects/p1/versions': { body: { data: [version] } },
    });
    renderApp('/projects/p1/versions');
    expect(await screen.findByRole('link', { name: '1.0.0' })).toBeInTheDocument();
    expect(screen.getByText('Latest')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /upload/i })).not.toBeInTheDocument();
  });

  it('validates a pasted spec, suggests a label and saves the version', async () => {
    const fetchMock = mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project: project() } },
      'POST /api/projects/p1/versions/validate': {
        body: {
          summary: {
            format: 'YAML',
            specVersion: '3.0.3',
            title: 'Petstore',
            apiVersion: '1.0.0',
            endpointCount: 0,
            warnings: ['The document defines no operations.'],
            duplicateOf: null,
            suggestedLabel: '1.0.0',
          },
        },
      },
      'POST /api/projects/p1/versions': { status: 201, body: { version, warnings: [] } },
      'GET /api/projects/p1/versions/v1': { body: { version: detail } },
    });
    const { router } = renderApp('/projects/p1/versions/new');

    await userEvent.click(await screen.findByRole('tab', { name: 'Paste' }));
    fireEvent.change(screen.getByLabelText('Spec document'), { target: { value: SPEC } });

    expect(await screen.findByText(/valid openapi 3\.0\.3 document/i)).toBeInTheDocument();
    expect(screen.getByText('The document defines no operations.')).toBeInTheDocument();
    expect(screen.getByLabelText('Label')).toHaveValue('1.0.0');

    await userEvent.type(screen.getByLabelText('Notes'), 'First import');
    await userEvent.click(screen.getByRole('button', { name: 'Save version' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/projects/p1/versions/v1'));
    const post = fetchMock.mock.calls.find(
      ([url, init]) => url === '/api/projects/p1/versions' && init?.method === 'POST',
    );
    expect(JSON.parse(String(post![1]!.body))).toEqual({
      content: SPEC,
      label: '1.0.0',
      notes: 'First import',
    });
  });

  it('lists validation issues and blocks saving an invalid document', async () => {
    mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project: project() } },
      'POST /api/projects/p1/versions/validate': {
        status: 422,
        body: {
          error: {
            code: 'INVALID_SPEC',
            message: 'The document is not valid YAML',
            details: {
              issues: [
                { path: '', message: 'bad indentation of a mapping entry', line: 4, column: 4 },
              ],
            },
          },
        },
      },
    });
    renderApp('/projects/p1/versions/new');

    const file = new File(['openapi: 3.0.0\ninfo:\n  title: x\n   version: 1'], 'broken.yaml', {
      type: 'application/yaml',
    });
    await userEvent.upload(await screen.findByLabelText('Spec file'), file);

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('The document is not valid YAML')).toBeInTheDocument();
    expect(within(alert).getByText('line 4:4')).toBeInTheDocument();
    expect(screen.getByText('broken.yaml')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save version' })).toBeDisabled();
  });

  it('warns about duplicates of an existing version', async () => {
    mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project: project() } },
      'POST /api/projects/p1/versions/validate': {
        body: {
          summary: {
            format: 'YAML',
            specVersion: '3.0.3',
            title: 'Petstore',
            apiVersion: '1.0.0',
            endpointCount: 2,
            warnings: [],
            duplicateOf: { id: 'v1', label: '1.0.0' },
            suggestedLabel: 'v2',
          },
        },
      },
    });
    renderApp('/projects/p1/versions/new');
    await userEvent.upload(
      await screen.findByLabelText('Spec file'),
      new File([SPEC], 'petstore.yaml'),
    );
    expect(await screen.findByText(/identical to version/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save version' })).toBeDisabled();
  });

  it('shows a version with its endpoints and filters them', async () => {
    mockApi({
      ...session,
      'GET /api/projects/p1': { body: { project: project({ role: 'VIEWER' }) } },
      'GET /api/projects/p1/versions/v1': { body: { version: detail } },
    });
    renderApp('/projects/p1/versions/v1');

    expect(await screen.findByRole('heading', { name: '1.0.0' })).toBeInTheDocument();
    expect(screen.getByText('OpenAPI 3.0.3')).toBeInTheDocument();
    expect(screen.getByText('First import')).toBeInTheDocument();
    expect(screen.getByText('/pets/{petId}')).toBeInTheDocument();
    expect(screen.getByText('Deprecated', { selector: 'span' })).toBeInTheDocument();
    // Viewers can download but not edit.
    expect(screen.getByRole('button', { name: /download/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /edit/i })).not.toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Filter endpoints'), 'delete');
    expect(screen.queryByText('/pets')).not.toBeInTheDocument();
    expect(screen.getByText('/pets/{petId}')).toBeInTheDocument();
  });
});
