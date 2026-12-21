import clsx from 'clsx';
import { Archive, ArrowLeft } from 'lucide-react';
import { Link, NavLink, Outlet, useParams } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { canAct, useProject } from '@/api/projects';
import { Alert } from '@/components/ui/Alert';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Spinner } from '@/components/ui/Spinner';
import type { ProjectOutletContext } from './project-context';
import { RoleBadge } from './RoleBadge';

export function ProjectLayout() {
  const { projectId } = useParams() as { projectId: string };
  const { data: project, isLoading, error } = useProject(projectId);

  if (isLoading) return <Spinner label="Loading project" />;
  if (error || !project) {
    const notFound = error instanceof ApiError && error.status === 404;
    return (
      <Card className="mx-auto max-w-xl">
        {notFound ? (
          <EmptyState
            icon={Archive}
            title="Project not found"
            description="It may have been deleted, or you are not a member of it."
            action={
              <Link
                to="/projects"
                className="text-sm font-medium text-brand-600 hover:underline dark:text-brand-400"
              >
                Back to projects
              </Link>
            }
          />
        ) : (
          <Alert className="m-4">{error?.message ?? 'Could not load project'}</Alert>
        )}
      </Card>
    );
  }

  const tabs = [
    { to: '', label: 'Overview', end: true },
    { to: 'versions', label: 'Versions' },
    { to: 'compare', label: 'Compare' },
    { to: 'changes', label: 'Changes' },
    { to: 'consumers', label: 'Consumers' },
    { to: 'members', label: 'Members' },
    { to: 'integrations', label: 'Integrations' },
    ...(canAct(project.role, 'MAINTAINER') ? [{ to: 'settings', label: 'Settings' }] : []),
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <Link
          to="/projects"
          className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden /> Projects
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{project.name}</h1>
          <RoleBadge role={project.role} />
        </div>
        <p className="mt-1 font-mono text-xs text-slate-400">{project.slug}</p>
      </div>

      {project.archivedAt && (
        <Alert>
          This project is archived and read-only.
          {canAct(project.role, 'OWNER')
            ? ' Restore it from Settings to make changes.'
            : ' Ask an owner to restore it to make changes.'}
        </Alert>
      )}

      <div className="border-b border-slate-200 dark:border-slate-800">
        <nav aria-label="Project sections" className="flex gap-1 overflow-x-auto">
          {tabs.map((t) => (
            <NavLink
              key={t.label}
              to={t.to}
              end={t.end}
              className={({ isActive }) =>
                clsx(
                  'whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition',
                  isActive
                    ? 'border-brand-600 text-brand-700 dark:border-brand-400 dark:text-brand-300'
                    : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white',
                )
              }
            >
              {t.label}
            </NavLink>
          ))}
        </nav>
      </div>

      <Outlet context={{ project } satisfies ProjectOutletContext} />
    </div>
  );
}
