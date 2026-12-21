import clsx from 'clsx';
import {
  ArrowLeft,
  Copy,
  Download,
  GitCompare,
  Lock,
  Pencil,
  Search,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { canAct } from '@/api/projects';
import {
  downloadRawSpec,
  specKind,
  useDeleteVersion,
  useNormalizedSpec,
  useRawSpec,
  useUpdateVersion,
  useVersion,
  useVersions,
  type VersionDetail,
} from '@/api/versions';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { Input, TextField } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { Spinner } from '@/components/ui/Spinner';
import { TextAreaField } from '@/components/ui/TextArea';
import { useProjectContext } from '@/features/projects/project-context';
import { formatDateTime } from '@/lib/format';
import { MethodBadge } from './MethodBadge';

type Tab = 'endpoints' | 'raw' | 'normalized';

export function VersionDetailPage() {
  const { project } = useProjectContext();
  const { versionId } = useParams() as { versionId: string };
  const location = useLocation();
  const { data: version, isLoading, error } = useVersion(project.id, versionId);
  // Versions are listed newest first, so the upload before this one is the next entry.
  const allVersions = useVersions(project.id).data ?? [];
  const index = allVersions.findIndex((v) => v.id === versionId);
  const previous = index >= 0 ? allVersions[index + 1] : undefined;
  const [tab, setTab] = useState<Tab>('endpoints');
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const uploadWarnings = (location.state as { warnings?: string[] } | null)?.warnings ?? [];
  const canEdit = canAct(project.role, 'MAINTAINER') && !project.archivedAt;

  if (isLoading) return <Spinner label="Loading version" />;
  if (error || !version) {
    return (
      <div className="space-y-3">
        <BackLink />
        <Alert>
          {error instanceof ApiError && error.status === 404
            ? 'This version no longer exists.'
            : (error?.message ?? 'Not found')}
        </Alert>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <BackLink />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-semibold">{version.label}</h2>
            <Badge tone="info">{specKind(version.specVersion)}</Badge>
            <Badge>{version.format}</Badge>
          </div>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {version.title}
            {version.apiVersion && ` · info.version ${version.apiVersion}`} · uploaded{' '}
            {formatDateTime(version.createdAt)}
            {version.createdBy && ` by ${version.createdBy.name}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {previous && (
            <Link
              to={`../../compare?base=${previous.id}&target=${version.id}`}
              relative="path"
              className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700"
            >
              <GitCompare className="h-4 w-4" aria-hidden /> Compare with {previous.label}
            </Link>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void downloadRawSpec(project.id, version, project.slug)}
          >
            <Download className="h-4 w-4" aria-hidden /> Download
          </Button>
          {canEdit && (
            <>
              <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
                <Pencil className="h-4 w-4" aria-hidden /> Edit
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setDeleting(true)}>
                <Trash2 className="h-4 w-4" aria-hidden /> Delete
              </Button>
            </>
          )}
        </div>
      </div>

      {uploadWarnings.map((w) => (
        <p
          key={w}
          className="flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
        >
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {w}
        </p>
      ))}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Endpoints" value={String(version.endpointCount)} />
        <Stat
          label="Deprecated"
          value={String(version.operations.filter((o) => o.deprecated).length)}
        />
        <Stat
          label="Security schemes"
          value={version.securitySchemes.map((s) => s.name).join(', ') || 'None'}
        />
        <Stat label="Servers" value={version.servers.join(', ') || 'None'} />
      </div>

      {version.notes && (
        <Card>
          <CardBody>
            <div className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Notes
            </div>
            <p className="mt-1 whitespace-pre-line text-sm">{version.notes}</p>
          </CardBody>
        </Card>
      )}

      <div>
        <div
          role="tablist"
          aria-label="Version views"
          className="flex gap-1 border-b border-slate-200 dark:border-slate-800"
        >
          {(
            [
              ['endpoints', 'Endpoints'],
              ['raw', 'Raw document'],
              ['normalized', 'Normalized model'],
            ] as const
          ).map(([id, text]) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={clsx(
                'border-b-2 px-3 py-2 text-sm font-medium transition',
                tab === id
                  ? 'border-brand-600 text-brand-700 dark:border-brand-400 dark:text-brand-300'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white',
              )}
            >
              {text}
            </button>
          ))}
        </div>
        <div className="pt-4">
          {tab === 'endpoints' && <EndpointList version={version} />}
          {tab === 'raw' && <RawView projectId={project.id} versionId={version.id} />}
          {tab === 'normalized' && <NormalizedView projectId={project.id} versionId={version.id} />}
        </div>
      </div>

      {canEdit && (
        <EditVersionDialog
          open={editing}
          onClose={() => setEditing(false)}
          projectId={project.id}
          version={version}
        />
      )}
      {canEdit && (
        <DeleteVersionDialog
          open={deleting}
          onClose={() => setDeleting(false)}
          projectId={project.id}
          version={version}
        />
      )}
    </div>
  );
}

function BackLink() {
  return (
    <Link
      to=".."
      relative="path"
      className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden /> All versions
    </Link>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card className="p-4">
      <div className="text-xs text-slate-500 dark:text-slate-400">{label}</div>
      <div className="mt-1 truncate text-sm font-semibold" title={value}>
        {value}
      </div>
    </Card>
  );
}

function EndpointList({ version }: { version: VersionDetail }) {
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return version.operations;
    return version.operations.filter((op) =>
      [op.method, op.path, op.summary ?? '', op.operationId ?? '', ...op.tags].some((s) =>
        s.toLowerCase().includes(q),
      ),
    );
  }, [query, version.operations]);

  return (
    <Card className="overflow-hidden">
      <div className="border-b border-slate-200 p-3 dark:border-slate-800">
        <div className="relative max-w-sm">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden
          />
          <Input
            aria-label="Filter endpoints"
            placeholder="Filter by path, method, tag…"
            className="pl-9"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>
      {filtered.length === 0 ? (
        <p className="p-6 text-center text-sm text-slate-500">
          {version.operations.length
            ? 'No endpoints match.'
            : 'This document defines no endpoints.'}
        </p>
      ) : (
        <ul className="divide-y divide-slate-200 dark:divide-slate-800">
          {filtered.map((op) => (
            <li
              key={op.key}
              className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:items-center sm:gap-3"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <MethodBadge method={op.method} />
                <code
                  className={clsx('truncate text-sm', op.deprecated && 'line-through opacity-60')}
                >
                  {op.path}
                </code>
                {op.authenticated && (
                  <Lock
                    className="h-3.5 w-3.5 shrink-0 text-slate-400"
                    aria-label="Requires authentication"
                  />
                )}
                {op.deprecated && <Badge tone="warning">Deprecated</Badge>}
              </div>
              <div className="min-w-0 truncate text-sm text-slate-500 sm:max-w-xs dark:text-slate-400">
                {op.summary ?? op.operationId ?? ''}
              </div>
              <div className="hidden shrink-0 gap-1 md:flex">
                {op.responseCodes.map((code) => (
                  <span
                    key={code}
                    className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                  >
                    {code}
                  </span>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function CodeBlock({
  text,
  loading,
  error,
}: {
  text?: string;
  loading: boolean;
  error: Error | null;
}) {
  const [copied, setCopied] = useState(false);
  if (loading) return <Spinner />;
  if (error) return <Alert>{error.message}</Alert>;
  return (
    <Card className="relative overflow-hidden">
      <Button
        variant="secondary"
        size="sm"
        className="absolute right-3 top-3"
        onClick={() => {
          void navigator.clipboard?.writeText(text ?? '').then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        <Copy className="h-4 w-4" aria-hidden /> {copied ? 'Copied' : 'Copy'}
      </Button>
      <pre className="max-h-[70vh] overflow-auto p-4 pr-28 font-mono text-xs leading-relaxed">
        {text}
      </pre>
    </Card>
  );
}

function RawView({ projectId, versionId }: { projectId: string; versionId: string }) {
  const { data, isLoading, error } = useRawSpec(projectId, versionId, true);
  return <CodeBlock text={data} loading={isLoading} error={error} />;
}

function NormalizedView({ projectId, versionId }: { projectId: string; versionId: string }) {
  const { data, isLoading, error } = useNormalizedSpec(projectId, versionId, true);
  const text = useMemo(
    () => (data === undefined ? undefined : JSON.stringify(data, null, 2)),
    [data],
  );
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-500 dark:text-slate-400">
        The canonical model the comparison engine works on: every $ref inlined, Swagger 2.0
        converted, operations keyed by method and path template.
      </p>
      <CodeBlock text={text} loading={isLoading} error={error} />
    </div>
  );
}

function EditVersionDialog({
  open,
  onClose,
  projectId,
  version,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  version: VersionDetail;
}) {
  const update = useUpdateVersion(projectId, version.id);
  const [label, setLabel] = useState(version.label);
  const [notes, setNotes] = useState(version.notes ?? '');

  const close = () => {
    update.reset();
    setLabel(version.label);
    setNotes(version.notes ?? '');
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title="Edit version"
      description="The uploaded document itself can't be changed; upload a new version instead."
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button
            loading={update.isPending}
            disabled={!label.trim()}
            onClick={async () => {
              await update.mutateAsync({ label: label.trim(), notes: notes.trim() || null });
              onClose();
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {update.error && <Alert>{update.error.message}</Alert>}
        <TextField
          label="Label"
          value={label}
          maxLength={100}
          onChange={(e) => setLabel(e.target.value)}
        />
        <TextAreaField
          label="Notes"
          rows={4}
          maxLength={5000}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
    </Modal>
  );
}

function DeleteVersionDialog({
  open,
  onClose,
  projectId,
  version,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  version: VersionDetail;
}) {
  const del = useDeleteVersion(projectId);
  const navigate = useNavigate();
  return (
    <Modal
      open={open}
      onClose={() => {
        del.reset();
        onClose();
      }}
      title={`Delete version ${version.label}?`}
      description="The stored document and any comparisons that use it are removed permanently."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            loading={del.isPending}
            onClick={async () => {
              await del.mutateAsync(version.id);
              navigate('..', { relative: 'path', replace: true });
            }}
          >
            Delete version
          </Button>
        </>
      }
    >
      {del.error ? (
        <Alert>{del.error.message}</Alert>
      ) : (
        <p className="text-sm text-slate-600 dark:text-slate-300">This cannot be undone.</p>
      )}
    </Modal>
  );
}
