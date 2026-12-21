import { BarChart3 } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { Link } from 'react-router-dom';
import { useProjectDashboard, type TimelineEntry } from '@/api/dashboard';
import { Alert } from '@/components/ui/Alert';
import { Card, CardHeader } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Spinner } from '@/components/ui/Spinner';
import { SeverityBadge } from '@/features/compare/classification';
import { SEVERITIES, SEVERITY_LABEL, scoreBand } from '@/features/compare/classification-meta';
import { formatDateTime } from '@/lib/format';
import type { Release } from './ReleaseCharts';

// Recharts is large: load it only when a project with release history is shown.
const ReleaseCharts = lazy(() => import('./ReleaseCharts'));

/** Score trend, changes per release and the release history table for one project. */
export function ProjectInsights({ projectId }: { projectId: string }) {
  const { data, isLoading, error } = useProjectDashboard(projectId);
  if (isLoading) return <Spinner label="Loading release history" />;
  if (error) return <Alert>{error.message}</Alert>;
  const d = data!;
  const releases = d.timeline.filter((t): t is Release => t.comparison !== null);

  if (!releases.length) {
    return (
      <Card>
        <EmptyState
          icon={BarChart3}
          title="No release history yet"
          description="Upload a second version to see the compatibility score trend and how each release changed the API."
        />
      </Card>
    );
  }

  const tiles = [
    { label: 'Latest score', value: d.totals.latestScore, score: d.totals.latestScore },
    { label: 'Average score', value: d.totals.averageScore, score: d.totals.averageScore },
    { label: 'Breaking releases', value: `${d.totals.breakingReleases} of ${releases.length}` },
    { label: 'Changes recorded', value: d.totals.changes },
  ];

  return (
    <div className="space-y-6">
      <div
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
        aria-label="Release statistics"
        role="group"
      >
        {tiles.map((t) => (
          <Card key={t.label} className="p-5">
            <div className="text-sm text-slate-500 dark:text-slate-400">{t.label}</div>
            <div
              className={`mt-2 text-2xl font-semibold tabular-nums ${
                typeof t.score === 'number' ? scoreBand(t.score).text : ''
              }`}
            >
              {t.value ?? '—'}
            </div>
          </Card>
        ))}
      </div>

      <Suspense fallback={<Spinner label="Loading charts" />}>
        <ReleaseCharts releases={releases} />
      </Suspense>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Release history" description="Every upload, oldest first." />
          <ReleaseTable timeline={d.timeline} />
        </Card>
        <Card>
          <CardHeader title="Changes by severity" description="All releases together." />
          <SeverityBars counts={d.distribution.bySeverity} />
          <div className="border-t border-slate-200 px-5 py-3 text-sm dark:border-slate-800">
            <Link
              to="changes"
              className="font-medium text-brand-700 hover:underline dark:text-brand-300"
            >
              Browse all changes
            </Link>
          </div>
        </Card>
      </div>
    </div>
  );
}

/** Single-hue bars with the count printed beside each: severity is ordinal, the number carries it. */
function SeverityBars({ counts }: { counts: Record<(typeof SEVERITIES)[number], number> }) {
  const max = Math.max(1, ...Object.values(counts));
  return (
    <ul className="space-y-3 px-5 py-4" aria-label="Changes by severity">
      {SEVERITIES.map((s) => (
        <li key={s} className="grid grid-cols-[5.5rem_1fr_2.5rem] items-center gap-3 text-sm">
          <span className="text-slate-600 dark:text-slate-300">{SEVERITY_LABEL[s]}</span>
          <span className="h-2 rounded-full bg-slate-100 dark:bg-slate-800" aria-hidden>
            <span
              className="block h-2 rounded-full bg-brand-600 dark:bg-brand-400"
              style={{ width: `${(counts[s] / max) * 100}%` }}
            />
          </span>
          <span className="text-right tabular-nums text-slate-700 dark:text-slate-200">
            {counts[s]}
          </span>
        </li>
      ))}
    </ul>
  );
}

function ReleaseTable({ timeline }: { timeline: TimelineEntry[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-y border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
          <tr>
            <th className="px-5 py-2 font-medium">Version</th>
            <th className="px-3 py-2 font-medium">Uploaded</th>
            <th className="px-3 py-2 text-right font-medium">Endpoints</th>
            <th className="px-3 py-2 text-right font-medium">Score</th>
            <th className="px-3 py-2 font-medium">Changes</th>
            <th className="px-5 py-2 font-medium">
              <span className="sr-only">Compare</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
          {timeline.map(({ version, previous, comparison: c }) => (
            <tr key={version.id}>
              <td className="px-5 py-2 font-medium">
                <Link to={`versions/${version.id}`} className="hover:underline">
                  {version.label}
                </Link>
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-slate-500 dark:text-slate-400">
                {formatDateTime(version.createdAt)}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{version.endpointCount}</td>
              <td className="px-3 py-2 text-right tabular-nums">
                {c ? (
                  <span className={`font-semibold ${scoreBand(c.score).text}`}>{c.score}</span>
                ) : (
                  '—'
                )}
              </td>
              <td className="px-3 py-2">
                {!c ? (
                  <span className="text-slate-500 dark:text-slate-400">First version</span>
                ) : c.total === 0 ? (
                  <span className="text-slate-500 dark:text-slate-400">No changes</span>
                ) : (
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                    {c.maxSeverity && <SeverityBadge value={c.maxSeverity} />}
                    {c.breaking > 0 && <span>{c.breaking} breaking</span>}
                    {c.potentiallyBreaking > 0 && <span>{c.potentiallyBreaking} potentially</span>}
                    <span>{c.total} total</span>
                  </span>
                )}
              </td>
              <td className="px-5 py-2 text-right">
                {previous && (
                  <Link
                    to={`compare?base=${previous.id}&target=${version.id}`}
                    aria-label={`Compare ${previous.label} with ${version.label}`}
                    className="text-brand-700 hover:underline dark:text-brand-300"
                  >
                    Compare
                  </Link>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
