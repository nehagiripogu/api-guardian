import type { DetectedChange } from '../diff/types';

/** `…properties.email` or `…properties["first name"]` → `email` / `first name` (the innermost property). */
function propertyName(location: string): string | null {
  const re = /properties(?:\.([A-Za-z_$][\w$]*)|\["((?:[^"\\]|\\.)*)"\])/g;
  let last: string | null = null;
  for (const m of location.matchAll(re)) last = m[1] ?? JSON.parse(`"${m[2]}"`);
  return last;
}

/** `parameters["query:limit"]` → `query parameter "limit"`. */
function parameterName(location: string): string | null {
  const m = /^parameters\["(\w+):([^"]+)"\]/.exec(location);
  if (!m) return null;
  return m[1] === 'path' ? `path parameter #${Number(m[2]) + 1}` : `${m[1]} parameter "${m[2]}"`;
}

/** A short noun phrase for the thing that changed, e.g. `the field "email" in the request body`. */
export function subject(c: DetectedChange): string {
  const prop = (c.details?.property as string | undefined) ?? propertyName(c.location);
  const param = parameterName(c.location);
  const status = /^responses\["([^"]+)"\]/.exec(c.location)?.[1];
  const header = /headers\["([^"]+)"\]/.exec(c.location)?.[1];
  const container = param
    ? `the ${param}`
    : header
      ? `the ${header} response header`
      : c.location.startsWith('requestBody')
        ? 'the request body'
        : status
          ? `the ${status} response`
          : null;
  if (prop) return container ? `the field "${prop}" in ${container}` : `the field "${prop}"`;
  return container ?? 'the value';
}

export const values = (c: DetectedChange) => {
  const v = (c.details?.values as unknown[] | undefined) ?? [];
  return v.map((x) => JSON.stringify(x)).join(', ');
};

/** A detail as text, or a fallback when the change carries no such detail. */
export const detail = (c: DetectedChange, key: string, fallback: string) => {
  const v = c.details?.[key];
  return typeof v === 'string' || typeof v === 'number' ? String(v) : fallback;
};

export function cap(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
