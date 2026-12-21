import { Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { ImpactReport } from '@/api/compare';
import { Card } from '@/components/ui/Card';
import { ClassificationBadge, SeverityBadge } from './classification';

/** Which registered consumers a comparison's changes reach, worst first. */
export function ImpactPanel({
  impact,
  selected,
  onSelect,
}: {
  impact: ImpactReport;
  selected: string | null;
  onSelect: (consumerId: string | null) => void;
}) {
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Users className="h-4 w-4 text-slate-400" aria-hidden />
        <h3 className="text-sm font-semibold">Impact on consumers</h3>
        {impact.consumersTotal > 0 && (
          <span className="text-sm text-slate-500 dark:text-slate-400">
            {impact.affected.length} of {impact.consumersTotal} affected
          </span>
        )}
      </div>

      {impact.consumersTotal === 0 ? (
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
          No consumers are registered for this API.{' '}
          <Link
            to="../consumers"
            relative="path"
            className="text-brand-700 hover:underline dark:text-brand-300"
          >
            Add the apps that use it
          </Link>{' '}
          to see who these changes would affect.
        </p>
      ) : (
        <>
          {impact.affected.length > 0 && (
            <ul
              className="mt-3 divide-y divide-slate-200 dark:divide-slate-800"
              aria-label="Affected consumers"
            >
              {impact.affected.map((a) => (
                <li key={a.consumerId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <span className="font-medium">{a.name}</span>
                  <ClassificationBadge value={a.risk} />
                  <SeverityBadge value={a.maxSeverity} />
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {a.breaking > 0 && `${a.breaking} breaking`}
                    {a.breaking > 0 && a.potentiallyBreaking > 0 && ', '}
                    {a.potentiallyBreaking > 0 && `${a.potentiallyBreaking} potentially breaking`}
                    {a.endpoints.length > 0
                      ? ` on ${a.endpoints.length} endpoint${a.endpoints.length === 1 ? '' : 's'}`
                      : ' (API-wide)'}
                  </span>
                  <button
                    type="button"
                    aria-pressed={selected === a.consumerId}
                    onClick={() => onSelect(selected === a.consumerId ? null : a.consumerId)}
                    className="ml-auto text-xs font-medium text-brand-700 hover:underline dark:text-brand-300"
                  >
                    {selected === a.consumerId ? 'Show all changes' : `Show changes for ${a.name}`}
                  </button>
                  {a.endpoints.length > 0 && (
                    <div className="w-full font-mono text-xs text-slate-500 dark:text-slate-400">
                      {a.endpoints.join(' · ')}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {impact.unaffected.length > 0 && (
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              Not affected: {impact.unaffected.map((u) => u.name).join(', ')}
            </p>
          )}
        </>
      )}
    </Card>
  );
}
