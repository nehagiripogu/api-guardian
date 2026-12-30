import clsx from 'clsx';
import { Archive, FolderKanban, GitCompare, Layers, Plus, Search, Users } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { Link } from 'react-router-dom';
import { useProjects, type Project } from '@/api/projects';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Field';
import { Spinner } from '@/components/ui/Spinner';
import { formatDateTime } from '@/lib/format';
import { useDebounced } from '@/lib/useDebounced';
import { RoleBadge } from './RoleBadge';

// Loaded when first opened: the form libraries (zod, react-hook-form) stay out of the main bundle.
const CreateProjectDialog = lazy(() =>
  import('./CreateProjectDialog').then((m) => ({ default: m.CreateProjectDialog })),
);

export function ProjectsPage() {
  const [search, setSearch] = useState('');
  const [archived, setArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const debounced = useDebounced(search.trim(), 300);
  const { data, isLoading, error } = useProjects({ search: debounced || undefined, archived });

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Projects</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Each project tracks the evolution of one API.
          </p>
        </div>
        <Button onClick={() => setCreating(true)}>
          <Plus className="h-4 w-4" aria-hidden /> New project
        </Button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative sm:w-80">
          <Search
            className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400"
            aria-hidden
          />
          <Input
            aria-label="Search projects"
            placeholder="Search projects"
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div
          role="tablist"
          aria-label="Project status"
          className="inline-flex rounded-lg bg-slate-100 p-1 text-sm dark:bg-slate-800"
        >
          {[
            { value: false, label: 'Active' },
            { value: true, label: 'Archived' },
          ].map((t) => (
            <button
              key={t.label}
              role="tab"
              type="button"
              aria-selected={archived === t.value}
              onClick={() => setArchived(t.value)}
              className={clsx(
                'rounded-md px-3 py-1.5 font-medium transition',
                archived === t.value
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <Spinner label="Loading projects" />
      ) : error ? (
        <Alert>{error.message}</Alert>
      ) : data!.length === 0 ? (
        <Card>
          {debounced ? (
            <EmptyState
              icon={Search}
              title="No matching projects"
              description={`Nothing matches “${debounced}”.`}
            />
          ) : archived ? (
            <EmptyState
              icon={Archive}
              title="No archived projects"
              description="Archived projects become read-only and appear here."
            />
          ) : (
            <EmptyState
              icon={FolderKanban}
              title="Create your first project"
              description="Add an API project, then upload its OpenAPI specs to start tracking changes."
              action={
                <Button onClick={() => setCreating(true)}>
                  <Plus className="h-4 w-4" aria-hidden /> New project
                </Button>
              }
            />
          )}
        </Card>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data!.map((p) => (
            <li key={p.id}>
              <ProjectCard project={p} />
            </li>
          ))}
        </ul>
      )}

      {creating && (
        <Suspense fallback={null}>
          <CreateProjectDialog open onClose={() => setCreating(false)} />
        </Suspense>
      )}
    </div>
  );
}

function ProjectCard({ project }: { project: Project }) {
  return (
    <Link
      to={`/projects/${project.id}`}
      className="group flex h-full flex-col rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-brand-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-brand-700"
    >
      <div className="flex items-start justify-between gap-3">
        <h2 className="font-semibold group-hover:text-brand-700 dark:group-hover:text-brand-300">
          {project.name}
        </h2>
        <div className="flex shrink-0 gap-1.5">
          {project.archivedAt && <Badge tone="warning">Archived</Badge>}
          <RoleBadge role={project.role} />
        </div>
      </div>
      <p className="mt-2 line-clamp-2 flex-1 text-sm text-slate-500 dark:text-slate-400">
        {project.description || <span className="italic">No description</span>}
      </p>
      <dl className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
        <Stat icon={Layers} label="versions" value={project.counts.versions} />
        <Stat icon={GitCompare} label="comparisons" value={project.counts.comparisons} />
        <Stat icon={Users} label="members" value={project.counts.members} />
      </dl>
      <div className="mt-3 border-t border-slate-100 pt-3 text-xs text-slate-400 dark:border-slate-800">
        {project.latestVersion
          ? `Latest: ${project.latestVersion.label} · ${formatDateTime(project.latestVersion.createdAt)}`
          : `Updated ${formatDateTime(project.updatedAt)}`}
      </div>
    </Link>
  );
}

function Stat({ icon: Icon, label, value }: { icon: typeof Layers; label: string; value: number }) {
  return (
    <div className="flex items-center gap-1">
      <Icon className="h-3.5 w-3.5" aria-hidden />
      <dt className="sr-only">{label}</dt>
      <dd>
        {value} {label}
      </dd>
    </div>
  );
}
