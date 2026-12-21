import { diffSpecs } from './diff';
import { buildMigrationGuide, guideToMarkdown } from './guide';
import type { ImpactReport } from './impact';
import { classify, summarizeClassified, type ClassifiedChange } from './rules';
import { pointsFor, scoreChanges } from './score';
import type { NormalizedSpec } from './types';

export type Verdict = 'BREAKING' | 'POTENTIALLY_BREAKING' | 'COMPATIBLE';
export type FailOn = 'breaking' | 'potentially-breaking' | 'none';

export interface CheckReport {
  base: string;
  target: string;
  verdict: Verdict;
  score: number;
  summary: ReturnType<typeof summarizeClassified>;
  changes: {
    classification: ClassifiedChange['classification'];
    severity: ClassifiedChange['severity'];
    endpoint: string | null;
    location: string;
    message: string;
    explanation: string;
    migration: string;
    points: number;
  }[];
  impact: ImpactReport | null;
  markdown: string;
}

/** Marker so the GitHub Action can find and update its own pull request comment. */
export const REPORT_MARKER = '<!-- api-guardian-report -->';

const VERDICT_LINE: Record<Verdict, string> = {
  BREAKING: '❌ **Breaking changes**: existing clients will fail unless they are updated.',
  POTENTIALLY_BREAKING: '⚠️ **Potentially breaking changes**: some clients may be affected.',
  COMPATIBLE: '✅ **Backward compatible**: existing clients keep working.',
};

export function verdictOf(changes: ClassifiedChange[]): Verdict {
  if (changes.some((c) => c.classification === 'BREAKING')) return 'BREAKING';
  if (changes.some((c) => c.classification === 'POTENTIALLY_BREAKING'))
    return 'POTENTIALLY_BREAKING';
  return 'COMPATIBLE';
}

/** Whether a CI check should fail for this verdict. */
export function shouldFail(verdict: Verdict, failOn: FailOn) {
  if (failOn === 'none') return false;
  if (failOn === 'breaking') return verdict === 'BREAKING';
  return verdict !== 'COMPATIBLE';
}

/**
 * Compares two normalized specs and builds the report CI shows: verdict, score, changes with
 * migration advice, consumer impact when known, and a Markdown version for pull request comments.
 */
export function buildCheckReport(input: {
  base: { label: string; spec: NormalizedSpec };
  target: { label: string; spec: NormalizedSpec };
  impact?: (changes: ClassifiedChange[]) => ImpactReport;
  links?: { compare?: string };
}): CheckReport {
  const changes = diffSpecs(input.base.spec, input.target.spec).map(classify);
  const { score } = scoreChanges(changes);
  const summary = summarizeClassified(changes);
  const verdict = verdictOf(changes);
  const impact = input.impact ? input.impact(changes) : null;

  const guide = buildMigrationGuide({
    base: input.base.label,
    target: input.target.label,
    score,
    changes,
  });
  const lines = [
    REPORT_MARKER,
    `## API Guardian: ${input.base.label} → ${input.target.label}`,
    '',
    VERDICT_LINE[verdict],
    '',
    `| Score | Breaking | Potentially breaking | Non-breaking | Documentation |`,
    `|---:|---:|---:|---:|---:|`,
    `| **${score}/100** | ${summary.breaking} | ${summary.potentiallyBreaking} | ${summary.nonBreaking} | ${summary.documentation} |`,
    '',
  ];
  if (impact && impact.consumersTotal > 0) {
    lines.push(
      impact.affected.length
        ? `**Affected consumers (${impact.affected.length} of ${impact.consumersTotal}):** ${impact.affected
            .map(
              (a) => `${a.name} (${a.risk === 'BREAKING' ? 'breaking' : 'potentially breaking'})`,
            )
            .join(', ')}`
        : `No registered consumer (of ${impact.consumersTotal}) is affected.`,
      '',
    );
  }
  if (input.links?.compare) lines.push(`[Open the full comparison](${input.links.compare})`, '');
  if (changes.length) {
    // The guide's own title and score line are already covered above.
    const body = guideToMarkdown(guide).split('\n').slice(4).join('\n').replace(/^#/gm, '##');
    lines.push('<details><summary>Migration guide</summary>', '', body.trim(), '', '</details>');
  }

  return {
    base: input.base.label,
    target: input.target.label,
    verdict,
    score,
    summary,
    changes: changes.map((c) => ({
      classification: c.classification,
      severity: c.severity,
      endpoint: c.operation ? `${c.operation.method} ${c.operation.path}` : null,
      location: c.location,
      message: c.message,
      explanation: c.explanation,
      migration: c.migration,
      points: pointsFor(c),
    })),
    impact,
    markdown: lines.join('\n').trimEnd() + '\n',
  };
}
