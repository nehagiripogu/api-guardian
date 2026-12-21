import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import type { ScoreBreakdown } from '@/api/compare';
import { Card } from '@/components/ui/Card';
import { ClassificationBadge, SeverityBadge } from './classification';
import { CLASSIFICATION_LABEL, SEVERITIES, SEVERITY_LABEL, scoreBand } from './classification-meta';

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** The compatibility score as a number and a meter. */
export function ScoreMeter({ score }: { score: number }) {
  const band = scoreBand(score);
  return (
    <Card className="flex flex-col justify-center p-4 md:w-56">
      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
        Compatibility score
      </div>
      <div className="mt-1 flex items-baseline gap-2">
        <span className={`text-4xl font-bold tabular-nums ${band.text}`} data-testid="score">
          {score}
        </span>
        <span className="text-sm text-slate-500 dark:text-slate-400">/ 100</span>
      </div>
      <div
        className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
        role="meter"
        aria-label="Compatibility score"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={score}
      >
        <div className={`h-full rounded-full ${band.bar}`} style={{ width: `${score}%` }} />
      </div>
      <div className={`mt-1.5 text-sm font-medium ${band.text}`}>{band.label}</div>
    </Card>
  );
}

/** Every deduction behind the score, so it can be checked by hand. */
export function ScoreBreakdownPanel({ breakdown }: { breakdown: ScoreBreakdown }) {
  const [open, setOpen] = useState(false);
  return (
    <Card className="overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800/50"
      >
        {open ? (
          <ChevronDown className="h-4 w-4" aria-hidden />
        ) : (
          <ChevronRight className="h-4 w-4" aria-hidden />
        )}
        How this score is calculated
      </button>
      {open && (
        <div className="space-y-4 border-t border-slate-200 px-4 py-4 text-sm dark:border-slate-800">
          <p className="text-slate-600 dark:text-slate-300">
            Every change takes points off 100: its severity weight multiplied by a factor for its
            classification. Non-breaking and documentation changes cost nothing because they never
            affect existing clients. The score cannot go below 0.
          </p>

          <div className="grid gap-4 sm:grid-cols-2">
            <table className="w-full text-left">
              <caption className="mb-1 text-left text-xs font-medium text-slate-500">
                Severity weight
              </caption>
              <tbody>
                {SEVERITIES.map((s) => (
                  <tr key={s}>
                    <td className="py-0.5">{SEVERITY_LABEL[s]}</td>
                    <td className="py-0.5 text-right tabular-nums">{breakdown.weights[s]} pts</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <table className="w-full text-left">
              <caption className="mb-1 text-left text-xs font-medium text-slate-500">
                Classification factor
              </caption>
              <tbody>
                {(Object.keys(breakdown.factors) as (keyof typeof breakdown.factors)[]).map((c) => (
                  <tr key={c}>
                    <td className="py-0.5">{CLASSIFICATION_LABEL[c]}</td>
                    <td className="py-0.5 text-right tabular-nums">× {breakdown.factors[c]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <table className="w-full text-left">
            <caption className="mb-1 text-left text-xs font-medium text-slate-500">
              Deductions
            </caption>
            <thead className="text-xs text-slate-500 dark:text-slate-400">
              <tr>
                <th className="py-1 font-medium">Kind of change</th>
                <th className="py-1 text-right font-medium">Changes</th>
                <th className="py-1 text-right font-medium">Points each</th>
                <th className="py-1 text-right font-medium">Points</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {breakdown.lines.map((l) => (
                <tr key={`${l.classification}-${l.severity}`}>
                  <td className="py-1.5">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <SeverityBadge value={l.severity} />
                      <ClassificationBadge value={l.classification} />
                    </span>
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{l.count}</td>
                  <td className="py-1.5 text-right tabular-nums">{fmt(l.pointsEach)}</td>
                  <td className="py-1.5 text-right tabular-nums">
                    {l.points ? `−${fmt(l.points)}` : '0'}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="font-medium">
              <tr className="border-t border-slate-300 dark:border-slate-700">
                <td className="py-1.5" colSpan={3}>
                  Score: 100 − {fmt(breakdown.totalDeduction)}
                  {breakdown.clamped && ' (limited to 0)'}
                </td>
                <td className="py-1.5 text-right tabular-nums">{breakdown.score}</td>
              </tr>
            </tfoot>
          </table>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Scoring formula version {breakdown.scoreVersion}.
          </p>
        </div>
      )}
    </Card>
  );
}
