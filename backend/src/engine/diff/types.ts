import type { HttpMethod } from '../types';

/** Bump when the diff output changes meaning, so stored comparisons can be recomputed. */
export const ENGINE_VERSION = '1.0.0';

export interface OperationRef {
  key: string;
  method: HttpMethod;
  /** Path as written in the target version (base version for removed operations). */
  path: string;
}

/**
 * One fact about how the target differs from the base. Facts only: whether it breaks clients is
 * decided later by the rule table, which is keyed by `ruleId` and may look at `details`.
 *
 * Rule ids are dotted. Schema changes are prefixed with the side they occur on (`request.` or
 * `response.`) because the same change means opposite things there, e.g. a removed property is
 * harmless in a request body but breaks clients reading a response.
 */
export interface DetectedChange {
  ruleId: string;
  /** null for API-wide changes (security schemes, servers, info). */
  operation: OperationRef | null;
  /** Where in the operation (or document), e.g. `requestBody.content["application/json"].schema.properties.email`. */
  location: string;
  /** Short, human-readable statement of what changed. */
  message: string;
  before?: unknown;
  after?: unknown;
  /** Extra facts the classifier may need (status code, whether a property was required, …). */
  details?: Record<string, unknown>;
}

export type Side = 'request' | 'response';

/** Path segments → `a.b["application/json"].c` */
export function formatLocation(segments: string[]): string {
  let out = '';
  for (const seg of segments) {
    if (/^[A-Za-z_$][\w$]*$/.test(seg)) out += out ? `.${seg}` : seg;
    else out += `[${JSON.stringify(seg)}]`;
  }
  return out;
}

/** Iterate object keys in a stable order (stored JSON may come back reordered). */
export function sortedKeys(...objects: (Record<string, unknown> | undefined | null)[]): string[] {
  const keys = new Set<string>();
  for (const o of objects) if (o) for (const k of Object.keys(o)) keys.add(k);
  return [...keys].sort();
}

export function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}
