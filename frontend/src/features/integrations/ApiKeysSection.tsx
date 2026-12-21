import { KeyRound, Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { ApiError } from '@/api/client';
import { useApiKeys, useCreateApiKey, useRevokeApiKey, type ApiKey } from '@/api/integrations';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { TextField } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { Spinner } from '@/components/ui/Spinner';
import { formatDateTime } from '@/lib/format';
import { CopyButton, OneTimeSecret } from './shared';

function workflowSnippet(serverUrl: string) {
  return `# .github/workflows/api-guardian.yml
on:
  pull_request:
  push:
    branches: [main]
jobs:
  api-guardian:
    runs-on: ubuntu-latest
    permissions: { contents: read, pull-requests: write }
    steps:
      - uses: actions/checkout@v4
      - uses: <owner>/<api-guardian-repo>/action@main
        with:
          spec: docs/openapi.yaml
          server-url: ${serverUrl}
          api-key: \${{ secrets.API_GUARDIAN_API_KEY }}
          upload: \${{ github.event_name == 'push' }}
          fail-on: breaking`;
}

export function ApiKeysSection({ projectId, readOnly }: { projectId: string; readOnly: boolean }) {
  const query = useApiKeys(projectId);
  const create = useCreateApiKey(projectId);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [newKey, setNewKey] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const revoke = useRevokeApiKey(projectId);
  const fieldErrors = create.error instanceof ApiError ? create.error.fieldErrors : undefined;
  const serverUrl = window.location.origin;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate(name.trim(), {
      onSuccess: (r) => {
        setNewKey(r.key);
        setAdding(false);
        setName('');
      },
    });
  };
  const closeAdd = () => {
    setAdding(false);
    create.reset();
  };

  return (
    <Card>
      <CardHeader
        title="CI API keys"
        description="Let a CI pipeline check specs against this project and upload new versions."
        action={
          !readOnly && (
            <Button size="sm" onClick={() => setAdding(true)}>
              <Plus className="h-4 w-4" aria-hidden />
              Create key
            </Button>
          )
        }
      />
      <CardBody className="space-y-4">
        {newKey && <OneTimeSecret label="API key" value={newKey} onDone={() => setNewKey(null)} />}
        {query.isPending ? (
          <Spinner />
        ) : query.error ? (
          <Alert>{query.error.message}</Alert>
        ) : query.data.length === 0 ? (
          <EmptyState
            icon={KeyRound}
            title="No API keys"
            description="Create a key for your CI pipeline."
          />
        ) : (
          <ul className="divide-y divide-slate-200 dark:divide-slate-800" aria-label="API keys">
            {query.data.map((k) => (
              <li key={k.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{k.name}</span>
                    <code className="text-xs text-slate-500 dark:text-slate-400">{k.prefix}…</code>
                    {k.revokedAt && <Badge tone="danger">Revoked</Badge>}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Created {formatDateTime(k.createdAt)}
                    {k.createdBy && ` by ${k.createdBy.name}`} ·{' '}
                    {k.lastUsedAt ? `last used ${formatDateTime(k.lastUsedAt)}` : 'never used'}
                  </div>
                </div>
                {!readOnly && !k.revokedAt && (
                  <Button size="sm" variant="ghost" onClick={() => setRevoking(k)}>
                    Revoke
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}

        <details className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-800">
          <summary className="cursor-pointer font-medium">Use it in CI</summary>
          <div className="mt-3 space-y-3">
            <p className="text-slate-600 dark:text-slate-300">
              Store the key as the repository secret <code>API_GUARDIAN_API_KEY</code>. The GitHub
              Action in this repository&apos;s <code>action/</code> folder comments the report on
              pull requests and fails the job on breaking changes; pushes to main upload the spec as
              a new version. Any other CI can run the CLI:{' '}
              <code>api-guardian check docs/openapi.yaml --server {serverUrl}</code>.
            </p>
            <div className="flex justify-end">
              <CopyButton value={workflowSnippet(serverUrl)} label="Copy workflow" />
            </div>
            <pre className="overflow-x-auto rounded-lg bg-slate-100 p-3 text-xs dark:bg-slate-800">
              {workflowSnippet(serverUrl)}
            </pre>
          </div>
        </details>
      </CardBody>

      <Modal
        open={adding}
        onClose={closeAdd}
        title="Create API key"
        description="The key can check specs and upload versions for this project only."
        footer={
          <>
            <Button variant="ghost" onClick={closeAdd}>
              Cancel
            </Button>
            <Button type="submit" form="apikey-form" loading={create.isPending}>
              Create key
            </Button>
          </>
        }
      >
        <form id="apikey-form" noValidate onSubmit={submit} className="grid gap-4">
          {create.error && !fieldErrors && <Alert>{create.error.message}</Alert>}
          <TextField
            label="Name"
            placeholder="GitHub Actions"
            value={name}
            onChange={(e) => setName(e.target.value)}
            error={fieldErrors?.name?.[0]}
          />
        </form>
      </Modal>
      <Modal
        open={Boolean(revoking)}
        onClose={() => setRevoking(null)}
        title="Revoke API key?"
        description={
          revoking
            ? `Pipelines using "${revoking.name}" (${revoking.prefix}…) will stop working immediately.`
            : undefined
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setRevoking(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={revoke.isPending}
              onClick={() =>
                revoking && revoke.mutate(revoking.id, { onSuccess: () => setRevoking(null) })
              }
            >
              Revoke
            </Button>
          </>
        }
      >
        {revoke.error ? <Alert>{revoke.error.message}</Alert> : <span />}
      </Modal>
    </Card>
  );
}
