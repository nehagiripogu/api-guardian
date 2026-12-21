import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipProps,
} from 'recharts';
import type { TimelineEntry } from '@/api/dashboard';
import { Card, CardHeader } from '@/components/ui/Card';
import { CLASSIFICATION_LABEL, CLASSIFICATIONS } from '@/features/compare/classification-meta';
import { formatDateTime } from '@/lib/format';
import { useTheme } from '@/theme/theme-context';
import { CHART_CHROME, CLASSIFICATION_COLORS } from './chart-colors';

const COUNT_KEY = {
  BREAKING: 'breaking',
  POTENTIALLY_BREAKING: 'potentiallyBreaking',
  NON_BREAKING: 'nonBreaking',
  DOCUMENTATION: 'documentation',
} as const;

export type Release = TimelineEntry & { comparison: NonNullable<TimelineEntry['comparison']> };

function useChrome() {
  const { theme } = useTheme();
  return { theme, chrome: CHART_CHROME[theme], colors: CLASSIFICATION_COLORS[theme] };
}

function ChartTooltip({ active, payload }: TooltipProps<number, string>) {
  if (!active || !payload?.length) return null;
  const r = payload[0]!.payload as Release & { name: string };
  const c = r.comparison;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-md dark:border-slate-700 dark:bg-slate-900">
      <div className="font-medium text-slate-900 dark:text-slate-100">
        {r.previous?.label} → {r.version.label}
      </div>
      <div className="text-slate-500 dark:text-slate-400">
        {formatDateTime(r.version.createdAt)}
      </div>
      <dl className="mt-1 grid grid-cols-[auto_auto] gap-x-3 tabular-nums text-slate-700 dark:text-slate-200">
        <dt>Score</dt>
        <dd className="text-right font-semibold">{c.score}</dd>
        {CLASSIFICATIONS.map((k) => (
          <div key={k} className="contents">
            <dt>{CLASSIFICATION_LABEL[k]}</dt>
            <dd className="text-right">{c[COUNT_KEY[k]]}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function ScoreTrend({ releases }: { releases: Release[] }) {
  const { chrome } = useChrome();
  const data = releases.map((r) => ({ ...r, name: r.version.label, score: r.comparison.score }));
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data} margin={{ top: 12, right: 16, bottom: 4, left: -16 }}>
        <CartesianGrid stroke={chrome.grid} vertical={false} />
        <XAxis
          dataKey="name"
          padding={{ left: 24, right: 24 }}
          stroke={chrome.axis}
          tick={{ fill: chrome.text, fontSize: 12 }}
          tickLine={false}
        />
        <YAxis
          domain={[0, 100]}
          ticks={[0, 25, 50, 75, 100]}
          stroke={chrome.axis}
          tick={{ fill: chrome.text, fontSize: 12 }}
          tickLine={false}
          axisLine={false}
        />
        <Tooltip content={<ChartTooltip />} cursor={{ stroke: chrome.axis }} />
        <Line
          type="monotone"
          dataKey="score"
          name="Score"
          stroke={chrome.line}
          strokeWidth={2}
          dot={{ r: 4, fill: chrome.line, stroke: chrome.surface, strokeWidth: 2 }}
          activeDot={{ r: 6, stroke: chrome.surface, strokeWidth: 2 }}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

/** HTML legend above the chart: a colour key beside a label in the normal text colour. */
function ClassificationLegend() {
  const { colors } = useChrome();
  return (
    <ul
      className="flex flex-wrap gap-x-4 gap-y-1 px-5 pt-3 text-xs text-slate-600 dark:text-slate-300"
      aria-label="Legend"
    >
      {CLASSIFICATIONS.map((k) => (
        <li key={k} className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: colors[k] }} aria-hidden />
          {CLASSIFICATION_LABEL[k]}
        </li>
      ))}
    </ul>
  );
}

function ChangesByRelease({ releases }: { releases: Release[] }) {
  const { chrome, colors } = useChrome();
  const data = releases.map((r) => ({ ...r, name: r.version.label, ...r.comparison }));
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart
        data={data}
        margin={{ top: 12, right: 16, bottom: 4, left: -16 }}
        barCategoryGap="30%"
      >
        <CartesianGrid stroke={chrome.grid} vertical={false} />
        <XAxis
          dataKey="name"
          padding={{ left: 24, right: 24 }}
          stroke={chrome.axis}
          tick={{ fill: chrome.text, fontSize: 12 }}
          tickLine={false}
        />
        <YAxis
          allowDecimals={false}
          stroke={chrome.axis}
          tick={{ fill: chrome.text, fontSize: 12 }}
          tickLine={false}
          axisLine={false}
        />
        <Tooltip content={<ChartTooltip />} cursor={{ fill: chrome.grid, opacity: 0.5 }} />
        {CLASSIFICATIONS.map((k) => (
          <Bar
            key={k}
            dataKey={COUNT_KEY[k]}
            name={CLASSIFICATION_LABEL[k]}
            stackId="changes"
            fill={colors[k]}
            stroke={chrome.surface}
            strokeWidth={2}
            maxBarSize={48}
            isAnimationActive={false}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

/** The two release charts; loaded lazily by ProjectInsights. */
export default function ReleaseCharts({ releases }: { releases: Release[] }) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader
          title="Compatibility score by release"
          description="Each release scored against the version before it."
        />
        <div className="h-64 px-2 pb-4">
          <ScoreTrend releases={releases} />
        </div>
      </Card>
      <Card>
        <CardHeader
          title="Changes by release"
          description="How many changes of each kind every release made."
        />
        <ClassificationLegend />
        <div className="h-56 px-2 pb-4">
          <ChangesByRelease releases={releases} />
        </div>
      </Card>
    </div>
  );
}
