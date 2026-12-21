import clsx from 'clsx';
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  GitCompare,
  Globe,
  Search,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useCompare, type DetectedChange } from '@/api/compare';
import { useVersions, type ApiVersion } from '@/api/versions';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Input, Select } from '@/components/ui/Field';
import { Spinner } from '@/components/ui/Spinner';
import { useProjectContext } from '@/features/projects/project-context';
import { MethodBadge } from '@/features/versions/MethodBadge';
import { formatDateTime } from '@/lib/format';

interface Group {
  key: string;
  operation: DetectedChange['operation'];
  status: 'added' | 'removed' | 'changed' | 'api';
  changes: DetectedChange[];
}

/** Keeps the engine's order; one group per operation plus one for API-wide changes. */
function groupChanges(changes: DetectedChange[]): Group[] {
  const groups = new Map<string, Group>();
  for (const c of changes) {
    const key = c.operation?.key ?? '__api__';
    let group = groups.get(key);
    if (!group) {
      group = { key, operation: c.operation, status: c.operation ? 'changed' : 'api', changes: [] };
      groups.set(key, group);
    }
    if (c.ruleId === 'operation.added') group.status = 'added';
    if (c.ruleId === 'operation.removed') group.status = 'removed';
    group.changes.push(c);
  }
  return [...groups.values()];
}

export function ComparePage() {
  const { project } = useProjectContext();
  const versions = useVersions(project.id);
  const [params, setParams] = useSearchParams();

  // Default: previous version → latest version.
  const list = versions.data ?? [];
  const base = params.get('base') ?? list[1]?.id ?? null;
  const target = params.get('target') ?? list[0]?.id ?? null;
  const result = useCompare(project.id, base, target);

  const choose = (next: { base?: string | null; target?: string | null }) => {
    const b = next.base !== undefined ? next.base : base;
    const t = next.target !== undefined ? next.target : target;
    setParams(
      Object.fromEntries(
        Object.entries({ base: b, target: t }).filter((e): e is [string, string] => Boolean(e[1])),
      ),
      { replace: true },
    );
  };

  if (versions.isLoading) return <Spinner label="Loading versions" />;
  if (versions.error) return <Alert>{versions.error.message}</Alert>;

  if (list.length < 2) {
    return (
      <Card>
        <EmptyState
          icon={GitCompare}
          title="Two versions needed"
          description="Upload at least two versions of this API to see what changed between them."
          action={
            <Link
              to="../versions"
              relative="path"
              className="text-sm font-medium text-brand-700 hover:underline dark:text-brand-300"
            >
              Go to versions
            </Link>
          }
        />
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card className="p-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-end">
          <VersionPicker
            id="compare-base"
            label="From (base)"
            versions={list}
            value={base}
            onChange={(v) => choose({ base: v })}
          />
          <Button
            variant="secondary"
            size="sm"
            className="self-start md:mb-0.5 md:self-auto"
            aria-label="Swap versions"
            title="Swap versions"
            onClick={() => choose({ base: target, target: base })}
          >
            <ArrowLeftRight className="h-4 w-4" aria-hidden />
          </Button>
          <VersionPicker
            id="compare-target"
            label="To (target)"
            versions={list}
            value={target}
            onChange={(v) => choose({ target: v })}
          />
        </div>
      </Card>

      {base === target ? (
        <Alert>Choose two different versions.</Alert>
      ) : result.isLoading ? (
        <Spinner label="Comparing versions" />
      ) : result.error ? (
        <Alert>{result.error.message}</Alert>
      ) : result.data ? (
        <Results changes={result.data.changes} summary={result.data.summary} />
      ) : null}
    </div>
  );
}

function VersionPicker({
  id,
  label,
  versions,
  value,
  onChange,
}: {
  id: string;
  label: string;
  versions: ApiVersion[];
  value: string | null;
  onChange: (id: string) => void;
}) {
  return (
    <div className="min-w-0 flex-1">
      <label
        htmlFor={id}
        className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300"
      >
        {label}
      </label>
      <Select
        id={id}
        className="w-full"
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value)}
      >
        {versions.map((v) => (
          <option key={v.id} value={v.id}>
            {v.label} — {formatDateTime(v.createdAt)}
          </option>
        ))}
      </Select>
    </div>
  );
}

function Results({
  changes,
  summary,
}: {
  changes: DetectedChange[];
  summary: {
    total: number;
    apiWide: number;
    operationsAdded: number;
    operationsRemoved: number;
    operationsChanged: number;
  };
}) {
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return changes;
    return changes.filter((c) =>
      [c.message, c.location, c.ruleId, c.operation?.method ?? '', c.operation?.path ?? ''].some(
        (s) => s.toLowerCase().includes(q),
      ),
    );
  }, [changes, query]);
  const groups = useMemo(() => groupChanges(filtered), [filtered]);

  if (summary.total === 0) {
    return (
      <Card>
        <EmptyState
          icon={CircleCheck}
          title="No differences"
          description="These two versions describe exactly the same API."
        />
      </Card>
    );
  }

  const stats = [
    { label: 'Changes', value: summary.total },
    { label: 'Endpoints added', value: summary.operationsAdded },
    { label: 'Endpoints removed', value: summary.operationsRemoved },
    { label: 'Endpoints changed', value: summary.operationsChanged },
    { label: 'API-wide', value: summary.apiWide },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {stats.map((s) => (
          <Card key={s.label} className="p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">{s.label}</div>
            <div className="mt-1 text-xl font-semibold tabular-nums">{s.value}</div>
          </Card>
        ))}
      </div>

      <div className="relative max-w-sm">
        <Search
          className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400"
          aria-hidden
        />
        <Input
          aria-label="Filter changes"
          placeholder="Filter by path, field, rule…"
          className="pl-9"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {groups.length === 0 && (
        <p className="text-sm text-slate-500">No changes match the filter.</p>
      )}
      {groups.map((g) => (
        <ChangeGroup key={g.key} group={g} />
      ))}
    </div>
  );
}

const STATUS_BADGE = {
  added: <Badge tone="success">New endpoint</Badge>,
  removed: <Badge tone="danger">Removed endpoint</Badge>,
  changed: null,
  api: null,
};

function ChangeGroup({ group }: { group: Group }) {
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900/60">
        {group.operation ? (
          <>
            <MethodBadge method={group.operation.method} />
            <code className="text-sm font-medium">{group.operation.path}</code>
          </>
        ) : (
          <span className="flex items-center gap-2 text-sm font-medium">
            <Globe className="h-4 w-4 text-slate-400" aria-hidden /> API-wide
          </span>
        )}
        {STATUS_BADGE[group.status]}
        <span className="ml-auto text-xs text-slate-500 dark:text-slate-400">
          {group.changes.length} change{group.changes.length === 1 ? '' : 's'}
        </span>
      </div>
      <ul className="divide-y divide-slate-200 dark:divide-slate-800">
        {group.changes.map((c, i) => (
          <ChangeRow key={i} change={c} />
        ))}
      </ul>
    </Card>
  );
}

function ChangeRow({ change }: { change: DetectedChange }) {
  const [open, setOpen] = useState(false);
  const hasDetail = change.before !== undefined || change.after !== undefined;
  return (
    <li className="px-4 py-2.5">
      <div className="flex items-start gap-2">
        {hasDetail ? (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-label={open ? 'Hide details' : 'Show details'}
            className="mt-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
        ) : (
          <span className="w-4 shrink-0" />
        )}
        <div className="min-w-0 flex-1">
          <div className="text-sm">{change.message}</div>
          <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-slate-500 dark:text-slate-400">
            {change.location && <code className="break-all">{change.location}</code>}
            <span className="font-mono text-slate-400">{change.ruleId}</span>
          </div>
          {open && (
            <div className="mt-2 grid gap-2 md:grid-cols-2">
              <Value label="Before" value={change.before} />
              <Value label="After" value={change.after} />
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

function Value({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="min-w-0">
      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</div>
      <pre
        className={clsx(
          'mt-1 max-h-60 overflow-auto rounded-md p-2 font-mono text-xs',
          label === 'Before'
            ? 'bg-red-50 dark:bg-red-950/30'
            : 'bg-emerald-50 dark:bg-emerald-950/30',
        )}
      >
        {value === undefined ? '—' : JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}
