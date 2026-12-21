import type { Classification, ClassifiedChange, Severity } from './rules';
import { SEVERITIES } from './rules';

export interface DependencyPattern {
  /** HTTP method in upper case, or "*" for any. */
  method: string;
  /** "/orders/{id}", "/orders/*" (one segment) or "/orders/**" (any depth). */
  pathPattern: string;
}

export interface ConsumerInput {
  id: string;
  name: string;
  dependencies: DependencyPattern[];
}

const segments = (path: string) => path.split('/').filter(Boolean);
const isParam = (s: string) => /^\{[^}]*\}$/.test(s);

/**
 * Whether an API path (as written in the spec, e.g. "/orders/{orderId}") matches a consumer's pattern.
 * Path parameters match each other whatever their names, `*` matches exactly one segment and `**`
 * matches any number of remaining segments (including none). Literal segments compare
 * case-sensitively, as URLs do.
 */
export function pathMatches(pattern: string, path: string): boolean {
  const p = segments(pattern);
  const s = segments(path);
  for (let i = 0; i < p.length; i++) {
    const seg = p[i]!;
    if (seg === '**') return true;
    const actual = s[i];
    if (actual === undefined) return false;
    if (seg === '*') continue;
    if (isParam(seg) && isParam(actual)) continue;
    if (seg !== actual) return false;
  }
  return p.length === s.length;
}

export function dependencyMatches(dep: DependencyPattern, method: string, path: string) {
  return (
    (dep.method === '*' || dep.method.toUpperCase() === method.toUpperCase()) &&
    pathMatches(dep.pathPattern, path)
  );
}

/** Only these change kinds can hurt a consumer. */
const RELEVANT: Classification[] = ['BREAKING', 'POTENTIALLY_BREAKING'];

export interface ConsumerImpact {
  consumerId: string;
  name: string;
  /** Worst classification among the changes that reach this consumer. */
  risk: 'BREAKING' | 'POTENTIALLY_BREAKING';
  maxSeverity: Severity;
  breaking: number;
  potentiallyBreaking: number;
  /** Indexes into the comparison's `changes` array, in that order. */
  changeIndexes: number[];
  /** Endpoints (METHOD path) this consumer uses that are affected. */
  endpoints: string[];
}

export interface ImpactReport {
  consumersTotal: number;
  /** Affected consumers, worst first. */
  affected: ConsumerImpact[];
  unaffected: { consumerId: string; name: string }[];
}

/**
 * Maps a comparison's changes onto consumers. An operation change reaches a consumer when one of its
 * dependency patterns matches the operation; an API-wide change (servers, security schemes) reaches
 * every consumer. Non-breaking and documentation changes are ignored.
 */
export function analyzeImpact(
  changes: ClassifiedChange[],
  consumers: ConsumerInput[],
): ImpactReport {
  const affected: ConsumerImpact[] = [];
  const unaffected: ImpactReport['unaffected'] = [];

  for (const consumer of consumers) {
    const changeIndexes: number[] = [];
    const endpoints = new Set<string>();
    changes.forEach((c, i) => {
      if (!RELEVANT.includes(c.classification)) return;
      if (!c.operation) {
        changeIndexes.push(i);
        return;
      }
      const { method, path } = c.operation;
      if (consumer.dependencies.some((d) => dependencyMatches(d, method, path))) {
        changeIndexes.push(i);
        endpoints.add(`${method} ${path}`);
      }
    });

    if (!changeIndexes.length) {
      unaffected.push({ consumerId: consumer.id, name: consumer.name });
      continue;
    }
    const hits = changeIndexes.map((i) => changes[i]!);
    const breaking = hits.filter((c) => c.classification === 'BREAKING').length;
    affected.push({
      consumerId: consumer.id,
      name: consumer.name,
      risk: breaking ? 'BREAKING' : 'POTENTIALLY_BREAKING',
      maxSeverity: SEVERITIES.find((s) => hits.some((c) => c.severity === s))!,
      breaking,
      potentiallyBreaking: hits.length - breaking,
      changeIndexes,
      endpoints: [...endpoints].sort(),
    });
  }

  affected.sort(
    (a, b) =>
      Number(b.risk === 'BREAKING') - Number(a.risk === 'BREAKING') ||
      SEVERITIES.indexOf(a.maxSeverity) - SEVERITIES.indexOf(b.maxSeverity) ||
      b.changeIndexes.length - a.changeIndexes.length ||
      a.name.localeCompare(b.name),
  );
  unaffected.sort((a, b) => a.name.localeCompare(b.name));
  return { consumersTotal: consumers.length, affected, unaffected };
}

/** How many of the given operations a dependency matches (to flag patterns that match nothing). */
export function countMatches(
  dep: DependencyPattern,
  operations: { method: string; path: string }[],
) {
  return operations.filter((o) => dependencyMatches(dep, o.method, o.path)).length;
}
