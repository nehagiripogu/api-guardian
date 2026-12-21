import clsx from 'clsx';
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  GitCompare,
  Globe,
  OctagonAlert,
  Search,
  TriangleAlert,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  useCompare,
  type Classification,
  type CompareSummary,
  type ScoreBreakdown,
  type DetectedChange,
  type ImpactReport,
  type Severity,
} from '@/api/compare';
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
import { ClassificationBadge, SeverityBadge } from './classification';
import { ImpactPanel } from './ImpactPanel';
import { MigrationGuideView } from './MigrationGuideView';
import { ReportDownloads } from './ReportDownloads';
import { ScoreBreakdownPanel, ScoreMeter } from './ScoreCard';
import { CLASSIFICATIONS, rank, SEVERITIES, SEVERITY_LABEL } from './classification-meta';

interface Group {
  key: string;
  operation: DetectedChange['operation'];
  status: 'added' | 'removed' | 'changed' | 'api';
  changes: DetectedChange[];
}

/**
 * One group per operation plus one for API-wide changes. Worst changes first, inside each group and
 * across groups; ties keep the engine's (path) order because Array.prototype.sort is stable.
 */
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
  const list = [...groups.values()];
  for (const g of list) g.changes.sort((a, b) => rank(a) - rank(b));
  return list.sort((a, b) => rank(a.changes[0]!) - rank(b.changes[0]!));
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
        <Results
          changes={result.data.changes}
          summary={result.data.summary}
          breakdown={result.data.scoreBreakdown}
          impact={result.data.impact}
          projectId={project.id}
          baseId={result.data.base.id}
          targetId={result.data.target.id}
        />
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

const VERDICT = {
  BREAKING: {
    icon: OctagonAlert,
    title: 'Breaking changes',
    text: 'Existing clients will fail against the target version unless they are updated.',
    className:
      'border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-100',
  },
  POTENTIALLY_BREAKING: {
    icon: TriangleAlert,
    title: 'Potentially breaking changes',
    text: 'Nothing is certain to break, but some clients may be affected. Review the highlighted changes.',
    className:
      'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100',
  },
  COMPATIBLE: {
    icon: CircleCheck,
    title: 'Backward compatible',
    text: 'Existing clients keep working against the target version.',
    className:
      'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100',
  },
};

function Verdict({ summary }: { summary: CompareSummary }) {
  const kind = summary.breaking
    ? 'BREAKING'
    : summary.potentiallyBreaking
      ? 'POTENTIALLY_BREAKING'
      : 'COMPATIBLE';
  const v = VERDICT[kind];
  const Icon = v.icon;
  return (
    <div
      role="status"
      className={clsx('flex h-full items-start gap-3 rounded-xl border p-4', v.className)}
    >
      <Icon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 font-semibold">
          {v.title}
          {summary.maxSeverity && kind !== 'COMPATIBLE' && (
            <span className="text-sm font-normal">
              · highest severity {SEVERITY_LABEL[summary.maxSeverity]}
            </span>
          )}
        </div>
        <p className="mt-0.5 text-sm opacity-90">{v.text}</p>
        <p className="mt-1 text-xs opacity-75">
          {summary.total} change{summary.total === 1 ? '' : 's'}: {summary.operationsAdded} endpoint
          {summary.operationsAdded === 1 ? '' : 's'} added, {summary.operationsRemoved} removed,{' '}
          {summary.operationsChanged} changed
          {summary.apiWide > 0 && `, ${summary.apiWide} API-wide`}
        </p>
      </div>
    </div>
  );
}

const COUNT_KEY: Record<Classification, keyof CompareSummary> = {
  BREAKING: 'breaking',
  POTENTIALLY_BREAKING: 'potentiallyBreaking',
  NON_BREAKING: 'nonBreaking',
  DOCUMENTATION: 'documentation',
};

function Results({
  changes,
  summary,
  breakdown,
  impact,
  projectId,
  baseId,
  targetId,
}: {
  changes: DetectedChange[];
  summary: CompareSummary;
  breakdown: ScoreBreakdown;
  impact: ImpactReport;
  projectId: string;
  baseId: string;
  targetId: string;
}) {
  const [view, setView] = useState<'changes' | 'guide'>('changes');
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState<Set<Classification>>(() => new Set(CLASSIFICATIONS));
  const [minSeverity, setMinSeverity] = useState<Severity>('INFO');
  const [consumerId, setConsumerId] = useState<string | null>(null);
  const forConsumer = impact.affected.find((a) => a.consumerId === consumerId) ?? null;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const maxIndex = SEVERITIES.indexOf(minSeverity);
    const only = forConsumer ? new Set(forConsumer.changeIndexes) : null;
    return changes.filter(
      (c, i) =>
        (!only || only.has(i)) &&
        shown.has(c.classification) &&
        SEVERITIES.indexOf(c.severity) <= maxIndex &&
        (!q ||
          [
            c.message,
            c.explanation,
            c.location,
            c.ruleId,
            c.operation?.method ?? '',
            c.operation?.path ?? '',
          ].some((s) => s.toLowerCase().includes(q))),
    );
  }, [changes, query, shown, minSeverity, forConsumer]);
  const groups = useMemo(() => groupChanges(filtered), [filtered]);

  const downloads = <ReportDownloads projectId={projectId} baseId={baseId} targetId={targetId} />;

  if (summary.total === 0) {
    return (
      <div className="space-y-4">
        {downloads}
        <Card>
          <EmptyState
            icon={CircleCheck}
            title="No differences"
            description="These two versions describe exactly the same API."
          />
        </Card>
      </div>
    );
  }

  const toggle = (c: Classification) =>
    setShown((prev) => {
      const next = new Set(prev);
      if (next.has(c)) next.delete(c);
      else next.add(c);
      return next;
    });

  return (
    <div className="space-y-4">
      {downloads}
      <div className="flex flex-col gap-3 md:flex-row">
        <ScoreMeter score={breakdown.score} />
        <div className="min-w-0 flex-1">
          <Verdict summary={summary} />
        </div>
      </div>
      <ScoreBreakdownPanel breakdown={breakdown} />
      <ImpactPanel impact={impact} selected={consumerId} onSelect={setConsumerId} />

      <div
        role="tablist"
        aria-label="Comparison view"
        className="flex gap-1 border-b border-slate-200 dark:border-slate-800"
      >
        {(
          [
            ['changes', `All changes (${summary.total})`],
            ['guide', 'Migration guide'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={view === key}
            onClick={() => setView(key)}
            className={clsx(
              '-mb-px border-b-2 px-3 py-2 text-sm font-medium',
              view === key
                ? 'border-brand-600 text-brand-700 dark:text-brand-300'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {view === 'guide' ? (
        <MigrationGuideView projectId={projectId} base={baseId} target={targetId} />
      ) : (
        <>
          <div
            className="grid grid-cols-2 gap-3 lg:grid-cols-4"
            role="group"
            aria-label="Show changes by classification"
          >
            {CLASSIFICATIONS.map((c) => {
              const on = shown.has(c);
              return (
                <button
                  key={c}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(c)}
                  className={clsx(
                    'rounded-xl border p-4 text-left transition',
                    on
                      ? 'border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900'
                      : 'border-dashed border-slate-300 bg-transparent opacity-50 dark:border-slate-700',
                  )}
                >
                  <ClassificationBadge value={c} />
                  <div className="mt-2 text-2xl font-semibold tabular-nums">
                    {summary[COUNT_KEY[c]] as number}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative w-full sm:max-w-sm">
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
            <label className="flex shrink-0 items-center gap-2 whitespace-nowrap text-sm text-slate-600 dark:text-slate-400">
              Minimum severity
              <Select
                className="w-32"
                value={minSeverity}
                onChange={(e) => setMinSeverity(e.target.value as Severity)}
              >
                {SEVERITIES.map((s) => (
                  <option key={s} value={s}>
                    {SEVERITY_LABEL[s]}
                  </option>
                ))}
              </Select>
            </label>
            <span className="whitespace-nowrap text-sm text-slate-500 sm:ml-auto dark:text-slate-400">
              Showing {filtered.length} of {summary.total}
            </span>
          </div>

          {forConsumer && (
            <div className="flex items-center gap-2 rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-800 dark:bg-brand-900/40 dark:text-brand-200">
              Showing only changes that affect <strong>{forConsumer.name}</strong>
              <button
                type="button"
                className="ml-auto text-xs font-medium underline"
                onClick={() => setConsumerId(null)}
              >
                Show all
              </button>
            </div>
          )}
          {groups.length === 0 && (
            <p className="text-sm text-slate-500">No changes match these filters.</p>
          )}
          {groups.map((g) => (
            <ChangeGroup key={g.key} group={g} />
          ))}
        </>
      )}
    </div>
  );
}

function ChangeGroup({ group }: { group: Group }) {
  const worst = group.changes[0]!;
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
        {group.status === 'added' && <Badge tone="success">New endpoint</Badge>}
        {group.status === 'removed' && <Badge tone="danger">Removed endpoint</Badge>}
        <span className="ml-auto flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          {worst.classification === 'BREAKING' && <SeverityBadge value={worst.severity} />}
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
    <li className="px-4 py-3">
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
          <div className="flex flex-wrap items-center gap-2">
            <SeverityBadge value={change.severity} />
            <ClassificationBadge value={change.classification} />
            <span className="text-sm font-medium">{change.message}</span>
            {change.points > 0 && (
              <span className="ml-auto whitespace-nowrap text-xs tabular-nums text-slate-500 dark:text-slate-400">
                −{change.points} pts
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{change.explanation}</p>
          {(change.classification === 'BREAKING' ||
            change.classification === 'POTENTIALLY_BREAKING') && (
            <p className="mt-1 text-sm">
              <span className="font-medium text-slate-700 dark:text-slate-200">What to do: </span>
              <span className="text-slate-600 dark:text-slate-300">{change.migration}</span>
            </p>
          )}
          <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-slate-500 dark:text-slate-400">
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
