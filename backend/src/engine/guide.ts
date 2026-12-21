import type { ClassifiedChange, Severity } from './rules';
import { SEVERITIES } from './rules';
import { providerAlternativeFor } from './rules/migrations';

export interface GuideItem {
  severity: Severity;
  message: string;
  action: string;
  location: string;
}

export interface GuideGroup {
  /** "METHOD path", or null for API-wide changes. */
  endpoint: string | null;
  items: GuideItem[];
}

export interface MigrationGuide {
  base: string;
  target: string;
  score: number;
  verdict: 'BREAKING' | 'POTENTIALLY_BREAKING' | 'COMPATIBLE';
  /** Breaking changes: clients must act before upgrading. */
  required: GuideGroup[];
  /** Potentially breaking changes: check whether your client is affected. */
  review: GuideGroup[];
  /** Deprecated endpoints, parameters and fields: plan to move off them. */
  deprecations: GuideGroup[];
  /** How the API team could avoid each breaking change. */
  providerAlternatives: { endpoint: string | null; change: string; suggestion: string }[];
}

const endpointOf = (c: ClassifiedChange) =>
  c.operation ? `${c.operation.method} ${c.operation.path}` : null;
const bySeverity = (a: GuideItem, b: GuideItem) =>
  SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity);

/** API-wide first, then endpoints by path and method; items worst first. */
function group(changes: ClassifiedChange[]): GuideGroup[] {
  const groups = new Map<string, GuideGroup>();
  for (const c of changes) {
    const endpoint = endpointOf(c);
    const key = endpoint ?? '';
    if (!groups.has(key)) groups.set(key, { endpoint, items: [] });
    groups
      .get(key)!
      .items.push({
        severity: c.severity,
        message: c.message,
        action: c.migration,
        location: c.location,
      });
  }
  const pathOf = (g: GuideGroup) =>
    g.endpoint ? g.endpoint.slice(g.endpoint.indexOf(' ') + 1) : '';
  return [...groups.values()]
    .map((g) => ({ ...g, items: g.items.sort(bySeverity) }))
    .sort(
      (a, b) =>
        (a.endpoint === null ? -1 : b.endpoint === null ? 1 : 0) ||
        pathOf(a).localeCompare(pathOf(b)) ||
        (a.endpoint ?? '').localeCompare(b.endpoint ?? ''),
    );
}

const isDeprecation = (c: ClassifiedChange) => /\.deprecated$/.test(c.ruleId);

export function buildMigrationGuide(input: {
  base: string;
  target: string;
  score: number;
  changes: ClassifiedChange[];
}): MigrationGuide {
  const { changes } = input;
  const breaking = changes.filter((c) => c.classification === 'BREAKING');
  const potentially = changes.filter((c) => c.classification === 'POTENTIALLY_BREAKING');
  const seen = new Set<string>();
  const providerAlternatives: MigrationGuide['providerAlternatives'] = [];
  for (const c of breaking) {
    const suggestion = providerAlternativeFor(c);
    if (!suggestion) continue;
    const endpoint = endpointOf(c);
    const key = `${endpoint}|${c.message}|${suggestion}`;
    if (seen.has(key)) continue;
    seen.add(key);
    providerAlternatives.push({ endpoint, change: c.message, suggestion });
  }
  return {
    base: input.base,
    target: input.target,
    score: input.score,
    verdict: breaking.length
      ? 'BREAKING'
      : potentially.length
        ? 'POTENTIALLY_BREAKING'
        : 'COMPATIBLE',
    required: group(breaking),
    review: group(potentially),
    deprecations: group(
      changes.filter((c) => c.classification === 'NON_BREAKING' && isDeprecation(c)),
    ),
    providerAlternatives,
  };
}

const VERDICT_TEXT: Record<MigrationGuide['verdict'], string> = {
  BREAKING:
    'This upgrade contains **breaking changes**: existing clients will fail unless they are updated.',
  POTENTIALLY_BREAKING:
    'This upgrade contains **potentially breaking changes**: some clients may be affected.',
  COMPATIBLE: 'This upgrade is **backward compatible**: existing clients keep working.',
};

const code = (s: string) => `\`${s.replace(/`/g, "'")}\``;

function groupsToMarkdown(groups: GuideGroup[], checkbox: boolean): string[] {
  const lines: string[] = [];
  for (const g of groups) {
    lines.push(`### ${g.endpoint ? code(g.endpoint) : 'API-wide'}`, '');
    for (const i of g.items) {
      lines.push(`- ${checkbox ? '[ ] ' : ''}**${i.severity}** · ${i.message}`);
      lines.push(`  ${i.action}`);
      if (i.location) lines.push(`  <sub>${code(i.location)}</sub>`);
    }
    lines.push('');
  }
  return lines;
}

/** The guide as Markdown, e.g. for a pull request comment or a wiki page. */
export function guideToMarkdown(g: MigrationGuide): string {
  const lines = [
    `# Migration guide: ${g.base} → ${g.target}`,
    '',
    `Compatibility score: **${g.score}/100**. ${VERDICT_TEXT[g.verdict]}`,
    '',
  ];
  if (g.required.length) {
    lines.push(
      '## Required changes',
      '',
      'Update your client for each of these before upgrading.',
      '',
    );
    lines.push(...groupsToMarkdown(g.required, true));
  }
  if (g.review.length) {
    lines.push(
      '## Review',
      '',
      'These may affect your client, depending on how it uses the API.',
      '',
    );
    lines.push(...groupsToMarkdown(g.review, true));
  }
  if (g.deprecations.length) {
    lines.push('## Deprecations', '', 'Still working, but plan to move off these.', '');
    lines.push(...groupsToMarkdown(g.deprecations, false));
  }
  if (!g.required.length && !g.review.length && !g.deprecations.length) {
    lines.push('No client changes are needed.', '');
  }
  if (g.providerAlternatives.length) {
    lines.push('## For the API team: avoiding these breaks', '');
    for (const p of g.providerAlternatives) {
      lines.push(`- ${p.endpoint ? `${code(p.endpoint)}: ` : ''}${p.change}. ${p.suggestion}`);
    }
    lines.push('');
  }
  return lines.join('\n').trimEnd() + '\n';
}
