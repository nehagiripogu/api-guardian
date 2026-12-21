import { GitCompare, Layers, Users, Workflow } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useComparisons } from '@/api/compare';
import { ROLE_HELP } from '@/api/projects';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { scoreBand } from '@/features/compare/classification-meta';
import { ProjectInsights } from '@/features/dashboard/ProjectInsights';
import { formatDateTime } from '@/lib/format';
import { useProjectContext } from './project-context';
import { RoleBadge } from './RoleBadge';

export function ProjectOverviewPage() {
  const { project } = useProjectContext();
  const comparisons = useComparisons(project.id).data ?? [];
  // The most recent upload, scored against the version before it.
  const latest = comparisons.find((c) => c.target.id === project.latestVersion?.id);
  const stats = [
    { label: 'API versions', value: project.counts.versions, icon: Layers },
    { label: 'Comparisons', value: project.counts.comparisons, icon: GitCompare },
    { label: 'Consumers', value: project.counts.consumers, icon: Workflow },
    { label: 'Members', value: project.counts.members, icon: Users },
  ];

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map(({ label, value, icon: Icon }) => (
          <Card key={label} className="p-5">
            <div className="flex items-center justify-between text-sm text-slate-500 dark:text-slate-400">
              {label}
              <Icon className="h-4 w-4" aria-hidden />
            </div>
            <div className="mt-2 text-2xl font-semibold tabular-nums">{value}</div>
          </Card>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="About" />
          <CardBody>
            {project.description ? (
              <p className="whitespace-pre-line text-sm text-slate-700 dark:text-slate-300">
                {project.description}
              </p>
            ) : (
              <p className="text-sm italic text-slate-400">No description yet.</p>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Details" />
          <CardBody>
            <dl className="space-y-3 text-sm">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Your role</dt>
                <dd className="mt-1 flex flex-col gap-1">
                  <span>
                    <RoleBadge role={project.role} />
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {ROLE_HELP[project.role]}
                  </span>
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Created</dt>
                <dd className="mt-0.5">
                  {formatDateTime(project.createdAt)}
                  {project.createdBy && (
                    <span className="text-slate-500 dark:text-slate-400">
                      {' '}
                      by {project.createdBy.name}
                    </span>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Latest version</dt>
                <dd className="mt-0.5">
                  {project.latestVersion ? (
                    <Link
                      to={`versions/${project.latestVersion.id}`}
                      className="font-medium text-brand-700 hover:underline dark:text-brand-300"
                    >
                      {project.latestVersion.label}
                    </Link>
                  ) : (
                    'None uploaded yet'
                  )}
                </dd>
              </div>
              {latest && (
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Latest compatibility score</dt>
                  <dd className="mt-0.5">
                    <Link
                      to={`compare?base=${latest.base.id}&target=${latest.target.id}`}
                      className="hover:underline"
                    >
                      <span
                        className={`font-semibold tabular-nums ${scoreBand(latest.score).text}`}
                      >
                        {latest.score}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        {' '}
                        / 100 · {latest.base.label} → {latest.target.label}
                      </span>
                    </Link>
                  </dd>
                </div>
              )}
            </dl>
          </CardBody>
        </Card>
      </div>

      <ProjectInsights projectId={project.id} />
    </div>
  );
}
