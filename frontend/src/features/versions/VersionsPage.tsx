import { FileCode2, Upload } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useComparisons, type StoredComparison } from '@/api/compare';
import { canAct } from '@/api/projects';
import { specKind, useVersions } from '@/api/versions';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Spinner } from '@/components/ui/Spinner';
import { scoreBand } from '@/features/compare/classification-meta';
import { useProjectContext } from '@/features/projects/project-context';
import { formatDateTime } from '@/lib/format';

const uploadLinkClass =
  'inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700';

export function VersionsPage() {
  const { project } = useProjectContext();
  const { data, isLoading, error } = useVersions(project.id);
  const comparisons = useComparisons(project.id).data ?? [];
  const canUpload = canAct(project.role, 'MAINTAINER') && !project.archivedAt;

  if (isLoading) return <Spinner label="Loading versions" />;
  if (error) return <Alert>{error.message}</Alert>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Every uploaded OpenAPI or Swagger document is kept as an immutable version, newest first.
        </p>
        {canUpload && data!.length > 0 && (
          <Link to="new" className={uploadLinkClass}>
            <Upload className="h-4 w-4" aria-hidden /> Upload version
          </Link>
        )}
      </div>

      {data!.length === 0 ? (
        <Card>
          <EmptyState
            icon={FileCode2}
            title="No versions yet"
            description={
              canUpload
                ? 'Upload an OpenAPI 3.x or Swagger 2.0 document (JSON or YAML) to start tracking this API.'
                : 'A maintainer needs to upload the first OpenAPI or Swagger document.'
            }
            action={
              canUpload && (
                <Link to="new" className={uploadLinkClass}>
                  <Upload className="h-4 w-4" aria-hidden /> Upload first version
                </Link>
              )
            }
          />
        </Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <tr>
                <th className="px-5 py-3 font-medium">Version</th>
                <th
                  className="px-5 py-3 font-medium"
                  title="Compatibility score against the previous version"
                >
                  Score
                </th>
                <th className="px-5 py-3 font-medium">API</th>
                <th className="hidden px-5 py-3 font-medium xl:table-cell">Format</th>
                <th className="px-5 py-3 text-right font-medium">Endpoints</th>
                <th className="hidden px-5 py-3 font-medium lg:table-cell">Uploaded</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {data!.map((v, i) => (
                <tr key={v.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-2">
                      <Link
                        to={v.id}
                        className="font-medium text-brand-700 hover:underline dark:text-brand-300"
                      >
                        {v.label}
                      </Link>
                      {i === 0 && <Badge tone="brand">Latest</Badge>}
                    </div>
                    {v.notes && (
                      <div className="mt-0.5 line-clamp-1 max-w-xs text-xs text-slate-500 dark:text-slate-400">
                        {v.notes}
                      </div>
                    )}
                  </td>
                  <td className="px-5 py-3">
                    <ScoreCell
                      baseId={data![i + 1]?.id}
                      targetId={v.id}
                      comparisons={comparisons}
                    />
                  </td>
                  <td className="px-5 py-3">
                    <div className="max-w-[16rem] truncate">{v.title}</div>
                    {v.apiVersion && (
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        info.version {v.apiVersion}
                      </div>
                    )}
                  </td>
                  <td className="hidden px-5 py-3 xl:table-cell">
                    <div className="whitespace-nowrap">{specKind(v.specVersion)}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">{v.format}</div>
                  </td>
                  <td className="px-5 py-3 text-right tabular-nums">{v.endpointCount}</td>
                  <td className="hidden px-5 py-3 text-slate-500 lg:table-cell dark:text-slate-400">
                    {formatDateTime(v.createdAt)}
                    {v.createdBy && <div className="text-xs">by {v.createdBy.name}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}

/** Score of a version against the one uploaded before it, linking to the comparison. */
function ScoreCell({
  baseId,
  targetId,
  comparisons,
}: {
  baseId: string | undefined;
  targetId: string;
  comparisons: StoredComparison[];
}) {
  if (!baseId) return <span className="text-xs text-slate-400">First version</span>;
  const c = comparisons.find((x) => x.base.id === baseId && x.target.id === targetId);
  const to = `../compare?base=${baseId}&target=${targetId}`;
  if (!c) {
    return (
      <Link
        to={to}
        relative="path"
        className="text-xs text-brand-700 hover:underline dark:text-brand-300"
      >
        Compare
      </Link>
    );
  }
  const band = scoreBand(c.score);
  return (
    <Link
      to={to}
      relative="path"
      className="group block whitespace-nowrap"
      aria-label={`Score ${c.score}, view comparison`}
    >
      <span className={`text-base font-semibold tabular-nums group-hover:underline ${band.text}`}>
        {c.score}
      </span>
      <span className="ml-1.5 text-xs text-slate-500 dark:text-slate-400">
        {c.breakingCount ? `${c.breakingCount} breaking` : band.label}
      </span>
    </Link>
  );
}
