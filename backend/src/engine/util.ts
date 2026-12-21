import { createHash } from 'node:crypto';

/** JSON.stringify with object keys sorted, so equal documents always serialize identically. */
export function stableStringify(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

/** Recursively sorts object keys (arrays keep their order). */
export function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort())
      out[key] = sortKeys((value as Record<string, unknown>)[key]);
    return out;
  }
  return value;
}

/** Content checksum that ignores formatting (JSON vs YAML, key order, whitespace). */
export function documentChecksum(document: unknown): string {
  return createHash('sha256').update(stableStringify(document)).digest('hex');
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `/users/{userId}/posts/{id}` → `/users/{}/posts/{}` */
export function templatePath(path: string): string {
  return path.replace(/\{[^}/]+\}/g, '{}');
}
