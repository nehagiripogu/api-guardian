import clsx from 'clsx';
import { ListFilter, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { Classification, Severity } from '@/api/compare';
import { useProjectChanges, type ChangeFilters } from '@/api/dashboard';
import { Alert } from '@/components/ui/Alert';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Input, Select } from '@/components/ui/Field';
import { Pagination } from '@/components/ui/Pagination';
import { Spinner } from '@/components/ui/Spinner';
import { ClassificationBadge, SeverityBadge } from '@/features/compare/classification';
import {
  CLASSIFICATION_LABEL,
  CLASSIFICATIONS,
  SEVERITIES,
  SEVERITY_LABEL,
} from '@/features/compare/classification-meta';
import { useProjectContext } from '@/features/projects/project-context';
import { MethodBadge } from '@/features/versions/MethodBadge';

const PAGE_SIZE = 25;

const listParam = <T extends string>(value: string | null, allowed: readonly T[]) =>
  (value ?? '').split(',').filter((v): v is T => (allowed as readonly string[]).includes(v));

/** Every change across the project's upload history, filterable and shareable by URL. */
export function ChangesPage() {
  const { project } = useProjectContext();
  const [params, setParams] = useSearchParams();
  const filters: ChangeFilters = {
    classification: listParam(params.get('classification'), CLASSIFICATIONS),
    severity: listParam(params.get('severity'), SEVERITIES),
    version: params.get('version') ?? '',
    q: params.get('q') ?? '',
    page: Math.max(1, Number(params.get('page')) || 1),
    pageSize: PAGE_SIZE,
  };
  const { data, isLoading, error, isFetching } = useProjectChanges(project.id, filters);

  // Typing updates the URL after a short pause, not on every key press.
  const [search, setSearch] = useState(filters.q);
  useEffect(() => {
    if (search === filters.q) return;
    const t = setTimeout(() => update({ q: search }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  function update(
    next: Partial<Record<'classification' | 'severity' | 'version' | 'q' | 'page', string>>,
  ) {
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(next)) {
          if (v) p.set(k, v);
          else p.delete(k);
        }
        if (!('page' in next)) p.delete('page');
        return p;
      },
      { replace: true },
    );
  }

  const toggle = <T extends string>(key: 'classification' | 'severity', list: T[], value: T) =>
    update({
      [key]: (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]).join(','),
    });

  const anyFilter =
    filters.classification.length || filters.severity.length || filters.version || filters.q;

  if (isLoading) return <Spinner label="Loading changes" />;
  if (error) return <Alert>{error.message}</Alert>;
  const page = data!;

  if (!page.versions.length) {
    return (
      <Card>
        <EmptyState
          icon={ListFilter}
          title="No changes yet"
          description="Changes appear here once the project has at least two versions."
        />
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap gap-3">
          <label className="relative min-w-[14rem] flex-1">
            <span className="sr-only">Search changes</span>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden
            />
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search path, field, rule…"
              className="pl-9"
            />
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
            Release
            <Select
              className="w-44"
              value={filters.version}
              onChange={(e) => update({ version: e.target.value })}
            >
              <option value="">All releases</option>
              {page.versions.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </Select>
          </label>
        </div>
        <FilterRow label="Classification">
          {CLASSIFICATIONS.map((c) => (
            <Chip
              key={c}
              active={filters.classification.includes(c)}
              count={page.facets.byClassification[c]}
              onClick={() => toggle<Classification>('classification', filters.classification, c)}
            >
              {CLASSIFICATION_LABEL[c]}
            </Chip>
          ))}
        </FilterRow>
        <FilterRow label="Severity">
          {SEVERITIES.map((s) => (
            <Chip
              key={s}
              active={filters.severity.includes(s)}
              count={page.facets.bySeverity[s]}
              onClick={() => toggle<Severity>('severity', filters.severity, s)}
            >
              {SEVERITY_LABEL[s]}
            </Chip>
          ))}
          {anyFilter ? (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setParams(new URLSearchParams(), { replace: true });
              }}
              className="ml-auto text-sm font-medium text-brand-700 hover:underline dark:text-brand-300"
            >
              Clear filters
            </button>
          ) : null}
        </FilterRow>
      </Card>

      <Card className={clsx('overflow-hidden', isFetching && 'opacity-70')}>
        {page.total === 0 ? (
          <EmptyState
            icon={ListFilter}
            title="No matching changes"
            description="Try removing a filter."
          />
        ) : (
          <>
            <ul aria-label="Changes" className="divide-y divide-slate-200 dark:divide-slate-800">
              {page.data.map((c) => (
                <li key={`${c.version.id}-${c.position}`} className="px-5 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <ClassificationBadge value={c.classification} />
                    <SeverityBadge value={c.severity} />
                    {c.operation ? (
                      <span className="flex items-center gap-1.5 text-sm">
                        <MethodBadge method={c.operation.method} />
                        <code>{c.operation.path}</code>
                      </span>
                    ) : (
                      <span className="text-sm text-slate-500 dark:text-slate-400">API-wide</span>
                    )}
                    <Link
                      to={`../compare?base=${c.previous.id}&target=${c.version.id}`}
                      relative="path"
                      className="ml-auto whitespace-nowrap text-xs text-slate-500 hover:underline dark:text-slate-400"
                    >
                      {c.previous.label} → {c.version.label}
                    </Link>
                  </div>
                  <p className="mt-1 text-sm font-medium">{c.message}</p>
                  <p className="text-sm text-slate-600 dark:text-slate-300">{c.explanation}</p>
                </li>
              ))}
            </ul>
            <Pagination
              page={page.page}
              pageSize={page.pageSize}
              total={page.total}
              onPageChange={(p) => update({ page: String(p) })}
            />
          </>
        )}
      </Card>
    </div>
  );
}

function FilterRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={label}>
      <span className="w-28 text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
        {label}
      </span>
      {children}
    </div>
  );
}

function Chip({
  active,
  count,
  onClick,
  children,
}: {
  active: boolean;
  count: number;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={clsx(
        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition',
        active
          ? 'border-brand-600 bg-brand-50 text-brand-800 dark:border-brand-400 dark:bg-brand-900/40 dark:text-brand-200'
          : 'border-slate-200 text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:text-slate-300',
      )}
    >
      {children}
      {/* Keeps the accessible name "Breaking 3", not "Breaking3"; flex layout ignores the space. */}{' '}
      <span className="tabular-nums text-xs text-slate-500 dark:text-slate-400">{count}</span>
    </button>
  );
}
