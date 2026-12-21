import { Mail, Pencil, Plus, Trash2, TriangleAlert, Workflow, X } from 'lucide-react';
import { useState } from 'react';
import { ApiError } from '@/api/client';
import { useConsumers, useDeleteConsumer, useSaveConsumer, type Consumer } from '@/api/consumers';
import { canAct } from '@/api/projects';
import { useVersion } from '@/api/versions';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Input, Select, TextField } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { Spinner } from '@/components/ui/Spinner';
import { TextAreaField } from '@/components/ui/TextArea';
import { useProjectContext } from '@/features/projects/project-context';
import { MethodBadge } from '@/features/versions/MethodBadge';

const METHODS = ['*', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'TRACE'];

export function ConsumersPage() {
  const { project } = useProjectContext();
  const { data, isLoading, error } = useConsumers(project.id);
  const canEdit = canAct(project.role, 'MAINTAINER') && !project.archivedAt;
  const [editing, setEditing] = useState<Consumer | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Consumer | null>(null);

  if (isLoading) return <Spinner label="Loading consumers" />;
  if (error) return <Alert>{error.message}</Alert>;
  const consumers = data!.data;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-slate-500 dark:text-slate-400">
          Consumers are the apps and services that call this API. Record which endpoints each one
          uses, and every comparison will show who is affected by its changes.
        </p>
        {canEdit && (
          <Button onClick={() => setEditing('new')}>
            <Plus className="h-4 w-4" aria-hidden /> Add consumer
          </Button>
        )}
      </div>

      {consumers.length === 0 ? (
        <Card>
          <EmptyState
            icon={Workflow}
            title="No consumers yet"
            description={
              canEdit
                ? 'Add the apps that depend on this API to see which of them a change would break.'
                : 'Nobody has recorded which apps depend on this API yet.'
            }
          />
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {consumers.map((c) => (
            <ConsumerCard
              key={c.id}
              consumer={c}
              latestVersion={data!.latestVersion}
              canEdit={canEdit}
              onEdit={() => setEditing(c)}
              onDelete={() => setDeleting(c)}
            />
          ))}
        </div>
      )}

      {editing && (
        <ConsumerForm
          projectId={project.id}
          latestVersionId={project.latestVersion?.id}
          consumer={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
      <DeleteConsumerDialog
        projectId={project.id}
        consumer={deleting}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
}

function ConsumerCard({
  consumer: c,
  latestVersion,
  canEdit,
  onEdit,
  onDelete,
}: {
  consumer: Consumer;
  latestVersion: string | null;
  canEdit: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <Card className="flex flex-col p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate font-semibold">{c.name}</h3>
          <div className="mt-0.5 flex flex-wrap gap-x-3 text-sm text-slate-500 dark:text-slate-400">
            {c.team && <span>{c.team}</span>}
            {c.contactEmail && (
              <a
                href={`mailto:${c.contactEmail}`}
                className="inline-flex items-center gap-1 hover:underline"
              >
                <Mail className="h-3.5 w-3.5" aria-hidden />
                {c.contactEmail}
              </a>
            )}
            {c.repositoryUrl && (
              <a
                href={c.repositoryUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="hover:underline"
              >
                Repository
              </a>
            )}
          </div>
        </div>
        {canEdit && (
          <div className="flex shrink-0 gap-1">
            <Button variant="ghost" size="sm" aria-label={`Edit ${c.name}`} onClick={onEdit}>
              <Pencil className="h-4 w-4" aria-hidden />
            </Button>
            <Button variant="ghost" size="sm" aria-label={`Delete ${c.name}`} onClick={onDelete}>
              <Trash2 className="h-4 w-4" aria-hidden />
            </Button>
          </div>
        )}
      </div>
      {c.description && (
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{c.description}</p>
      )}

      <div className="mt-4 text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
        Endpoints used ({c.dependencies.length})
      </div>
      {c.dependencies.length === 0 ? (
        <p className="mt-1 text-sm italic text-slate-400">
          None recorded, so only API-wide changes reach it.
        </p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {c.dependencies.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-2 text-sm">
              {d.method === '*' ? (
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  ANY
                </span>
              ) : (
                <MethodBadge method={d.method as never} />
              )}
              <code className="break-all">{d.pathPattern}</code>
              {d.matches === 0 && (
                <span
                  className="inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400"
                  title={`No endpoint in version ${latestVersion} matches this pattern`}
                >
                  <TriangleAlert className="h-3.5 w-3.5" aria-hidden /> matches nothing in{' '}
                  {latestVersion}
                </span>
              )}
              {d.matches !== null && d.matches > 1 && (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {d.matches} endpoints
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

type Row = { method: string; pathPattern: string };

function ConsumerForm({
  projectId,
  latestVersionId,
  consumer,
  onClose,
}: {
  projectId: string;
  latestVersionId: string | undefined;
  consumer: Consumer | null;
  onClose: () => void;
}) {
  const save = useSaveConsumer(projectId, consumer?.id);
  const latest = useVersion(projectId, latestVersionId);
  const [name, setName] = useState(consumer?.name ?? '');
  const [team, setTeam] = useState(consumer?.team ?? '');
  const [contactEmail, setContactEmail] = useState(consumer?.contactEmail ?? '');
  const [repositoryUrl, setRepositoryUrl] = useState(consumer?.repositoryUrl ?? '');
  const [description, setDescription] = useState(consumer?.description ?? '');
  const [rows, setRows] = useState<Row[]>(
    consumer?.dependencies.map(({ method, pathPattern }) => ({ method, pathPattern })) ?? [
      { method: 'GET', pathPattern: '' },
    ],
  );

  const fieldErrors = save.error instanceof ApiError ? save.error.fieldErrors : {};
  const err = (k: string) => fieldErrors[k]?.[0];
  const paths = [...new Set(latest.data?.operations.map((o) => o.path) ?? [])].sort();
  const setRow = (i: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const submit = async () => {
    await save.mutateAsync({
      name: name.trim(),
      team: team.trim() || null,
      contactEmail: contactEmail.trim() || null,
      repositoryUrl: repositoryUrl.trim() || null,
      description: description.trim() || null,
      dependencies: rows
        .filter((r) => r.pathPattern.trim())
        .map((r) => ({ method: r.method, pathPattern: r.pathPattern.trim() })),
    });
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={consumer ? `Edit ${consumer.name}` : 'Add consumer'}
      description="An app or service that calls this API."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={save.isPending}
            disabled={!name.trim()}
            onClick={() => void submit().catch(() => {})}
          >
            {consumer ? 'Save' : 'Add consumer'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {save.error && !Object.keys(fieldErrors).length && <Alert>{save.error.message}</Alert>}
        <TextField
          label="Name"
          value={name}
          maxLength={120}
          error={err('name')}
          onChange={(e) => setName(e.target.value)}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Team"
            value={team}
            maxLength={120}
            error={err('team')}
            onChange={(e) => setTeam(e.target.value)}
          />
          <TextField
            label="Contact email"
            type="email"
            value={contactEmail}
            error={err('contactEmail')}
            onChange={(e) => setContactEmail(e.target.value)}
          />
        </div>
        <TextField
          label="Repository URL"
          value={repositoryUrl}
          placeholder="https://github.com/acme/mobile-app"
          error={err('repositoryUrl')}
          onChange={(e) => setRepositoryUrl(e.target.value)}
        />
        <TextAreaField
          label="Description"
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />

        <fieldset>
          <legend className="text-sm font-medium text-slate-700 dark:text-slate-300">
            Endpoints used
          </legend>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            <code>{'{id}'}</code> or <code>*</code> matches one path segment, <code>**</code> at the
            end matches everything below. Pick &ldquo;*&rdquo; as the method for all methods.
          </p>
          {err('dependencies') && (
            <p className="mt-1 text-xs text-red-600 dark:text-red-400">{err('dependencies')}</p>
          )}
          <datalist id="consumer-paths">
            {paths.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
          <ul className="mt-2 space-y-2">
            {rows.map((r, i) => (
              <li key={i} className="flex gap-2">
                <Select
                  aria-label={`Method ${i + 1}`}
                  className="w-28 shrink-0"
                  value={r.method}
                  onChange={(e) => setRow(i, { method: e.target.value })}
                >
                  {METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m === '*' ? 'Any' : m}
                    </option>
                  ))}
                </Select>
                <Input
                  aria-label={`Path ${i + 1}`}
                  className="w-full font-mono"
                  list="consumer-paths"
                  placeholder="/orders/{id}"
                  value={r.pathPattern}
                  onChange={(e) => setRow(i, { pathPattern: e.target.value })}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove endpoint ${i + 1}`}
                  onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                >
                  <X className="h-4 w-4" aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
          <Button
            variant="secondary"
            size="sm"
            className="mt-2"
            onClick={() => setRows((rs) => [...rs, { method: 'GET', pathPattern: '' }])}
          >
            <Plus className="h-4 w-4" aria-hidden /> Add endpoint
          </Button>
        </fieldset>
      </div>
    </Modal>
  );
}

function DeleteConsumerDialog({
  projectId,
  consumer,
  onClose,
}: {
  projectId: string;
  consumer: Consumer | null;
  onClose: () => void;
}) {
  const del = useDeleteConsumer(projectId);
  const close = () => {
    del.reset();
    onClose();
  };
  return (
    <Modal
      open={Boolean(consumer)}
      onClose={close}
      title={`Delete ${consumer?.name ?? 'consumer'}?`}
      description="Its recorded endpoints are removed too. Comparisons will no longer show it as affected."
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="danger"
            loading={del.isPending}
            onClick={async () => {
              await del.mutateAsync(consumer!.id);
              close();
            }}
          >
            Delete consumer
          </Button>
        </>
      }
    >
      {del.error && <Alert>{del.error.message}</Alert>}
    </Modal>
  );
}
