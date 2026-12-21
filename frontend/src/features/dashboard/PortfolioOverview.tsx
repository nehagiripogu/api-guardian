import { AlertTriangle, ArrowRight, FolderKanban, Layers, Upload, Workflow } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useGlobalDashboard } from '@/api/dashboard';
import { Alert } from '@/components/ui/Alert';
import { Card, CardHeader } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Spinner } from '@/components/ui/Spinner';
import { scoreBand } from '@/features/compare/classification-meta';
import { formatDateTime } from '@/lib/format';

/** Home dashboard: totals, each project's latest release, and recent uploads. */
export function PortfolioOverview() {
  const { data, isLoading, error } = useGlobalDashboard();
  if (isLoading) return <Spinner label="Loading dashboard" />;
  if (error) return <Alert>{error.message}</Alert>;
  const d = data!;

  if (d.projects.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={FolderKanban}
          title="No projects yet"
          description="Create a project and upload two versions of its OpenAPI spec to see how it evolves."
          action={
            <Link
              to="/projects"
              className="text-sm font-medium text-brand-700 hover:underline dark:text-brand-300"
            >
              Go to projects
            </Link>
          }
        />
      </Card>
    );
  }

  const tiles = [
    { label: 'Projects', value: d.totals.projects, icon: FolderKanban },
    { label: 'API versions', value: d.totals.versions, icon: Layers },
    { label: 'Consumers', value: d.totals.consumers, icon: Workflow },
    {
      label: 'Breaking latest release',
      value: d.totals.atRisk,
      icon: AlertTriangle,
      warn: d.totals.atRisk > 0,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" role="group" aria-label="Totals">
        {tiles.map(({ label, value, icon: Icon, warn }) => (
          <Card key={label} className="p-5">
            <div className="flex items-center justify-between text-sm text-slate-500 dark:text-slate-400">
              {label}
              <Icon className="h-4 w-4" aria-hidden />
            </div>
            <div
              className={`mt-2 text-2xl font-semibold tabular-nums ${warn ? 'text-red-600 dark:text-red-400' : ''}`}
            >
              {value}
            </div>
          </Card>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader
            title="Latest release by project"
            description="Each project's newest version, scored against the one before it."
            action={
              <Link
                to="/projects"
                className="inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline dark:text-brand-400"
              >
                All projects <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            }
          />
          <ul
            aria-label="Latest release by project"
            className="divide-y divide-slate-200 dark:divide-slate-800"
          >
            {d.projects.map((p) => (
              <li
                key={p.id}
                className="grid grid-cols-[minmax(0,1fr)_8rem_3rem] items-center gap-4 px-5 py-3 text-sm"
              >
                <div className="min-w-0">
                  <Link
                    to={`/projects/${p.id}`}
                    className="block truncate font-medium hover:underline"
                  >
                    {p.name}
                  </Link>
                  <div className="truncate text-xs text-slate-500 dark:text-slate-400">
                    {p.latestVersion && p.previousVersion ? (
                      <Link
                        to={`/projects/${p.id}/compare?base=${p.previousVersion.id}&target=${p.latestVersion.id}`}
                        className="hover:underline"
                      >
                        {p.previousVersion.label} → {p.latestVersion.label}
                      </Link>
                    ) : p.latestVersion ? (
                      `${p.latestVersion.label} · first version`
                    ) : (
                      'No versions yet'
                    )}
                    {p.latest && p.latest.breaking > 0 && (
                      <span className="text-red-600 dark:text-red-400">
                        {' '}
                        · {p.latest.breaking} breaking
                      </span>
                    )}
                  </div>
                </div>
                <span className="h-2 rounded-full bg-slate-100 dark:bg-slate-800" aria-hidden>
                  {p.latest && (
                    <span
                      className={`block h-2 rounded-full ${scoreBand(p.latest.score).bar}`}
                      style={{ width: `${Math.max(p.latest.score, 2)}%` }}
                    />
                  )}
                </span>
                <span
                  className={`text-right font-semibold tabular-nums ${p.latest ? scoreBand(p.latest.score).text : 'text-slate-400'}`}
                  aria-label={p.latest ? `Score ${p.latest.score}` : 'Not scored yet'}
                >
                  {p.latest ? p.latest.score : '—'}
                </span>
              </li>
            ))}
          </ul>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Recent uploads" />
          {d.recentUploads.length === 0 ? (
            <EmptyState icon={Upload} title="Nothing uploaded yet" />
          ) : (
            <ul
              aria-label="Recent uploads"
              className="divide-y divide-slate-200 dark:divide-slate-800"
            >
              {d.recentUploads.map((u) => (
                <li
                  key={u.id}
                  className="flex items-center justify-between gap-3 px-5 py-3 text-sm"
                >
                  <div className="min-w-0">
                    <Link
                      to={`/projects/${u.project.id}/versions/${u.id}`}
                      className="font-medium hover:underline"
                    >
                      {u.project.name} {u.label}
                    </Link>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {formatDateTime(u.createdAt)}
                    </div>
                  </div>
                  {u.score === null ? (
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {u.previous ? 'Not scored' : 'First version'}
                    </span>
                  ) : (
                    <span className={`font-semibold tabular-nums ${scoreBand(u.score).text}`}>
                      {u.score}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
