import { Activity, ArrowRight, Database, FolderKanban, Server } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useHealth } from '@/api/health';
import { useProjects } from '@/api/projects';
import { useAuth } from '@/auth/auth-context';
import { Badge } from '@/components/ui/Badge';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { RoleBadge } from '@/features/projects/RoleBadge';

export function HomePage() {
  const { user } = useAuth();
  const { data, isLoading, isError, error } = useHealth();

  const apiState = isLoading ? 'checking' : isError ? 'unreachable' : 'online';
  const dbState = data?.db ?? (isError ? 'unknown' : 'checking');

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Welcome{user ? `, ${user.name.split(' ')[0]}` : ''}</h1>
        <p className="mt-1 text-slate-500 dark:text-slate-400">
          Track OpenAPI versions, detect breaking changes and understand who they affect.
        </p>
      </div>

      <RecentProjects />

      <Card>
        <CardHeader title="System status" description="Live status of the backend services." />
        <CardBody className="grid gap-4 sm:grid-cols-3">
          <StatusTile icon={Server} label="API server" state={apiState} ok={apiState === 'online'} />
          <StatusTile icon={Database} label="Database" state={dbState} ok={dbState === 'up'} />
          <StatusTile
            icon={Activity}
            label="Uptime"
            state={data ? formatUptime(data.uptime) : '—'}
            ok={Boolean(data)}
          />
        </CardBody>
        {isError && (
          <p role="alert" className="px-5 pb-4 text-sm text-red-600 dark:text-red-400">
            Could not reach the backend: {error.message}. Is it running on port 4000?
          </p>
        )}
      </Card>
    </div>
  );
}

function RecentProjects() {
  const { data, isLoading } = useProjects();
  const recent = data?.slice(0, 5) ?? [];
  return (
    <Card>
      <CardHeader
        title="Recent projects"
        action={
          <Link to="/projects" className="inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline dark:text-brand-400">
            All projects <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        }
      />
      {isLoading ? null : recent.length === 0 ? (
        <EmptyState icon={FolderKanban} title="No projects yet" description="Create a project to start tracking an API." />
      ) : (
        <ul className="divide-y divide-slate-200 dark:divide-slate-800">
          {recent.map((p) => (
            <li key={p.id}>
              <Link to={`/projects/${p.id}`} className="flex items-center justify-between gap-4 px-5 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/50">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium">{p.name}</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {p.counts.versions} versions · {p.counts.members} members
                  </div>
                </div>
                <RoleBadge role={p.role} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function StatusTile({ icon: Icon, label, state, ok }: { icon: typeof Server; label: string; state: string; ok: boolean }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-slate-200 p-4 dark:border-slate-800">
      <Icon className="h-5 w-5 text-slate-400" />
      <div className="min-w-0">
        <div className="text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</div>
        <Badge tone={ok ? 'success' : state === 'checking' ? 'neutral' : 'danger'} className="mt-1">
          {state}
        </Badge>
      </div>
    </div>
  );
}

function formatUptime(seconds: number) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m ${seconds % 60}s`;
}
