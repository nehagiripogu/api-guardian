import { buildMigrationGuide, type MigrationGuide } from './guide';
import type { ImpactReport } from './impact';
import { verdictOf, type Verdict } from './report';
import type { ClassifiedChange, ClassificationSummary } from './rules';
import type { ScoreBreakdown } from './score';

/**
 * Downloadable comparison report (JSON, CSV, PDF). Built from a comparison result so every format
 * shows exactly what the compare page shows. Pure: no database or HTTP.
 */

/** Bump when the JSON shape changes so consumers of the export can tell versions apart. */
export const REPORT_FORMAT_VERSION = '1';

export interface ReportVersion {
  label: string;
  title: string;
  /** OpenAPI/Swagger format of the document, e.g. 3.0.3. */
  specVersion: string;
  createdAt: string;
}

export interface ReportChange {
  index: number;
  classification: ClassifiedChange['classification'];
  severity: ClassifiedChange['severity'];
  points: number;
  method: string | null;
  path: string | null;
  location: string;
  ruleId: string;
  message: string;
  explanation: string;
  migration: string;
  before?: unknown;
  after?: unknown;
}

export interface ComparisonReport {
  reportFormat: string;
  generatedAt: string;
  project: { name: string; slug: string };
  base: ReportVersion;
  target: ReportVersion;
  engine: { engineVersion: string; rulesVersion: string; scoreVersion: string };
  verdict: Verdict;
  score: number;
  scoreBreakdown: ScoreBreakdown;
  summary: ClassificationSummary & {
    apiWide: number;
    operationsAdded: number;
    operationsRemoved: number;
    operationsChanged: number;
  };
  impact: ImpactReport | null;
  changes: ReportChange[];
  migrationGuide: MigrationGuide;
  /** Link back to the comparison in the web app, when known. */
  url: string | null;
}

interface VersionInput {
  label: string;
  title: string;
  /** OpenAPI/Swagger format of the document, e.g. 3.0.3. */
  specVersion: string;
  createdAt: Date | string;
}

export interface ReportInput {
  project: { name: string; slug: string };
  base: VersionInput;
  target: VersionInput;
  engineVersion: string;
  rulesVersion: string;
  scoreVersion: string;
  score: number;
  scoreBreakdown: ScoreBreakdown;
  summary: ComparisonReport['summary'];
  changes: (ClassifiedChange & { points: number })[];
  impact?: ImpactReport | null;
  url?: string | null;
  now?: Date;
}

const version = (v: VersionInput): ReportVersion => ({
  label: v.label,
  title: v.title,
  specVersion: v.specVersion,
  createdAt: new Date(v.createdAt).toISOString(),
});

export function buildComparisonReport(input: ReportInput): ComparisonReport {
  return {
    reportFormat: REPORT_FORMAT_VERSION,
    generatedAt: (input.now ?? new Date()).toISOString(),
    project: input.project,
    base: version(input.base),
    target: version(input.target),
    engine: {
      engineVersion: input.engineVersion,
      rulesVersion: input.rulesVersion,
      scoreVersion: input.scoreVersion,
    },
    verdict: verdictOf(input.changes),
    score: input.score,
    scoreBreakdown: input.scoreBreakdown,
    summary: input.summary,
    impact: input.impact ?? null,
    changes: input.changes.map((c, i) => ({
      index: i + 1,
      classification: c.classification,
      severity: c.severity,
      points: c.points,
      method: c.operation?.method ?? null,
      path: c.operation?.path ?? null,
      location: c.location,
      ruleId: c.ruleId,
      message: c.message,
      explanation: c.explanation,
      migration: c.migration,
      ...(c.before !== undefined && { before: c.before }),
      ...(c.after !== undefined && { after: c.after }),
    })),
    migrationGuide: buildMigrationGuide({
      base: input.base.label,
      target: input.target.label,
      score: input.score,
      changes: input.changes,
    }),
    url: input.url ?? null,
  };
}

// ---------- CSV ----------

/**
 * RFC 4180 quoting. Cells that a spreadsheet would run as a formula (= + - @, tab, carriage return)
 * get a leading apostrophe: spec text is written by whoever uploaded it and must not execute when
 * someone opens the export in Excel.
 */
export function csvCell(value: unknown): string {
  let s =
    value === undefined || value === null
      ? ''
      : typeof value === 'string'
        ? value
        : JSON.stringify(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const CSV_COLUMNS = [
  '#',
  'Classification',
  'Severity',
  'Points',
  'Method',
  'Path',
  'Location',
  'Rule',
  'Change',
  'Why it matters',
  'What to do',
  'Before',
  'After',
] as const;

/** One row per change, in the comparison's order. Starts with a BOM so Excel reads it as UTF-8. */
export function reportToCsv(report: ComparisonReport): string {
  const rows = report.changes.map((c) => [
    c.index,
    c.classification,
    c.severity,
    c.points,
    c.method,
    c.path,
    c.location,
    c.ruleId,
    c.message,
    c.explanation,
    c.migration,
    c.before,
    c.after,
  ]);
  return `\uFEFF${[CSV_COLUMNS, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/** `orders-api_1.0.0-to-2.0.0` — safe for Content-Disposition and every file system. */
export function reportFileBase(report: Pick<ComparisonReport, 'project' | 'base' | 'target'>) {
  const safe = (s: string) =>
    s
      .replace(/[^\w.-]+/g, '_')
      .replace(/^[.]+/, '')
      .slice(0, 60) || 'x';
  return `${safe(report.project.slug)}_${safe(report.base.label)}-to-${safe(report.target.label)}`;
}
