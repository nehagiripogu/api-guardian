import { Github, KeyRound, RefreshCw, Unplug } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { ApiError } from '@/api/client';
import {
  fetchGithubWebhookSecret,
  startGithubAuthorization,
  useDisconnectGithub,
  useGithubConnection,
  useImportFromGithub,
  useSaveGithubConnection,
  type GithubConnection,
} from '@/api/integrations';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { TextField } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { Spinner } from '@/components/ui/Spinner';
import { formatDateTime } from '@/lib/format';
import { Checkbox, CopyField } from './shared';

export function GithubSection({ projectId, readOnly }: { projectId: string; readOnly: boolean }) {
  const query = useGithubConnection(projectId);
  const [editing, setEditing] = useState(false);
  const connection = query.data?.connection ?? null;

  return (
    <Card>
      <CardHeader
        title="GitHub repository"
        description="Import the spec from a repository, by hand or automatically on every push."
        action={
          connection && !editing && !readOnly ? (
            <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
              Edit
            </Button>
          ) : null
        }
      />
      <CardBody>
        {query.isPending ? (
          <Spinner />
        ) : query.error ? (
          <Alert>{query.error.message}</Alert>
        ) : !connection || editing ? (
          <ConnectionForm
            projectId={projectId}
            connection={connection}
            readOnly={readOnly}
            onDone={() => setEditing(false)}
          />
        ) : (
          <ConnectionStatus
            projectId={projectId}
            connection={connection}
            oauthEnabled={query.data!.oauthEnabled}
            readOnly={readOnly}
          />
        )}
      </CardBody>
    </Card>
  );
}

function ConnectionForm({
  projectId,
  connection,
  readOnly,
  onDone,
}: {
  projectId: string;
  connection: GithubConnection | null;
  readOnly: boolean;
  onDone: () => void;
}) {
  const save = useSaveGithubConnection(projectId);
  const [repository, setRepository] = useState(connection?.repository ?? '');
  const [branch, setBranch] = useState(connection?.branch ?? 'main');
  const [specPath, setSpecPath] = useState(connection?.specPath ?? '');
  const [autoImport, setAutoImport] = useState(connection?.autoImport ?? true);
  const [token, setToken] = useState('');
  const [removeToken, setRemoveToken] = useState(false);
  const fieldErrors = save.error instanceof ApiError ? save.error.fieldErrors : undefined;

  if (readOnly && !connection) {
    return (
      <p className="text-sm text-slate-500 dark:text-slate-400">Not connected to a repository.</p>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(
      {
        repository,
        branch,
        specPath,
        autoImport,
        token: removeToken ? null : token.trim() ? token.trim() : undefined,
      },
      { onSuccess: onDone },
    );
  };

  return (
    <form noValidate onSubmit={submit} className="grid max-w-xl gap-4">
      {save.error && !fieldErrors && <Alert>{save.error.message}</Alert>}
      <TextField
        label="Repository"
        placeholder="owner/repo or https://github.com/owner/repo"
        value={repository}
        onChange={(e) => setRepository(e.target.value)}
        error={fieldErrors?.repository?.[0]}
        required
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Branch"
          value={branch}
          onChange={(e) => setBranch(e.target.value)}
          error={fieldErrors?.branch?.[0]}
        />
        <TextField
          label="Spec file path"
          placeholder="docs/openapi.yaml"
          value={specPath}
          onChange={(e) => setSpecPath(e.target.value)}
          error={fieldErrors?.specPath?.[0]}
        />
      </div>
      <TextField
        label="Personal access token (optional)"
        type="password"
        autoComplete="off"
        value={token}
        disabled={removeToken}
        onChange={(e) => setToken(e.target.value)}
        error={fieldErrors?.token?.[0]}
        hint={
          connection?.hasToken
            ? 'A token is stored. Leave empty to keep it.'
            : 'Only needed for private repositories: a fine-grained token with read access to contents. Stored encrypted.'
        }
      />
      {connection?.hasToken && (
        <Checkbox
          label="Remove the stored token"
          checked={removeToken}
          onChange={(e) => setRemoveToken(e.target.checked)}
        />
      )}
      <Checkbox
        label="Import automatically on push"
        hint="Needs a GitHub webhook (shown after connecting). Pushes that change the spec file on this branch create a version."
        checked={autoImport}
        onChange={(e) => setAutoImport(e.target.checked)}
      />
      <div className="flex gap-2">
        <Button type="submit" loading={save.isPending}>
          {connection ? 'Save' : 'Connect repository'}
        </Button>
        {connection && (
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

function ConnectionStatus({
  projectId,
  connection: c,
  oauthEnabled,
  readOnly,
}: {
  projectId: string;
  connection: GithubConnection;
  oauthEnabled: boolean;
  readOnly: boolean;
}) {
  const importNow = useImportFromGithub(projectId);
  const disconnect = useDisconnectGithub(projectId);
  const [confirming, setConfirming] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [secretError, setSecretError] = useState<string | null>(null);
  const [authorizing, setAuthorizing] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const reveal = async (rotate: boolean) => {
    setSecretError(null);
    try {
      setSecret(await fetchGithubWebhookSecret(projectId, rotate));
    } catch (e) {
      setSecretError((e as Error).message);
    }
  };

  const authorize = async () => {
    setAuthorizing(true);
    setAuthError(null);
    try {
      window.location.assign(await startGithubAuthorization(projectId));
    } catch (e) {
      setAuthError((e as Error).message);
      setAuthorizing(false);
    }
  };

  const result = importNow.data;

  return (
    <div className="space-y-5">
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-slate-500 dark:text-slate-400">Repository</dt>
          <dd className="flex items-center gap-1.5 font-medium">
            <Github className="h-4 w-4" aria-hidden />
            <a href={c.htmlUrl} target="_blank" rel="noreferrer" className="hover:underline">
              {c.repository}
            </a>
          </dd>
        </div>
        <div>
          <dt className="text-slate-500 dark:text-slate-400">Spec file</dt>
          <dd className="font-mono text-xs">
            {c.branch}:{c.specPath}
          </dd>
        </div>
        <div>
          <dt className="text-slate-500 dark:text-slate-400">Access</dt>
          <dd className="flex flex-wrap items-center gap-2">
            {c.hasToken ? (
              <Badge tone="success">
                {c.tokenKind === 'OAUTH' ? 'GitHub authorization' : 'Personal access token'}
              </Badge>
            ) : (
              <Badge>Public (no token)</Badge>
            )}
            {c.autoImport ? (
              <Badge tone="info">Imports on push</Badge>
            ) : (
              <Badge>Manual import</Badge>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-slate-500 dark:text-slate-400">Last synced</dt>
          <dd>
            {c.lastSyncedAt ? (
              <>
                {formatDateTime(c.lastSyncedAt)}{' '}
                <span className="font-mono text-xs">({c.lastSyncedSha?.slice(0, 7)})</span>
              </>
            ) : (
              'Never'
            )}
          </dd>
        </div>
      </dl>

      {!readOnly && (
        <>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => importNow.mutate()} loading={importNow.isPending}>
              <RefreshCw className="h-4 w-4" aria-hidden />
              Import now
            </Button>
            {oauthEnabled && (
              <Button variant="secondary" onClick={() => void authorize()} loading={authorizing}>
                <KeyRound className="h-4 w-4" aria-hidden />
                {c.tokenKind === 'OAUTH' ? 'Re-authorize with GitHub' : 'Authorize with GitHub'}
              </Button>
            )}
            <Button variant="ghost" onClick={() => setConfirming(true)}>
              <Unplug className="h-4 w-4" aria-hidden />
              Disconnect
            </Button>
          </div>
          {authError && <Alert>{authError}</Alert>}
          {importNow.error && <Alert>{importNow.error.message}</Alert>}
          {result?.status === 'created' && (
            <Alert tone="success">
              Imported version {result.version.label} from commit {result.sha.slice(0, 7)}.
            </Alert>
          )}
          {result?.status === 'unchanged' && (
            <Alert tone="success">
              No changes: commit {result.sha.slice(0, 7)} matches version {result.version.label}.
            </Alert>
          )}

          {c.autoImport && (
            <div className="space-y-3 rounded-lg border border-slate-200 p-4 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-semibold">Push webhook</h3>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  In the repository&apos;s Settings → Webhooks, add a webhook with this payload URL,
                  content type <code>application/json</code>, the secret below and the &quot;Just
                  the push event&quot; option.
                </p>
              </div>
              <CopyField
                label="Payload URL"
                value={c.webhookUrl}
                hint="GitHub must be able to reach this address."
              />
              {secret ? (
                <CopyField label="Secret" value={secret} />
              ) : (
                <Button size="sm" variant="secondary" onClick={() => void reveal(false)}>
                  Show secret
                </Button>
              )}
              {secret && (
                <Button size="sm" variant="ghost" onClick={() => void reveal(true)}>
                  Generate a new secret
                </Button>
              )}
              {secretError && <Alert>{secretError}</Alert>}
            </div>
          )}
        </>
      )}

      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        title="Disconnect repository?"
        description={`Imports from ${c.repository} stop and the stored token is deleted. Versions already imported stay.`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={disconnect.isPending}
              onClick={() =>
                disconnect.mutate(undefined, { onSuccess: () => setConfirming(false) })
              }
            >
              Disconnect
            </Button>
          </>
        }
      >
        {disconnect.error ? <Alert>{disconnect.error.message}</Alert> : <span />}
      </Modal>
    </div>
  );
}
