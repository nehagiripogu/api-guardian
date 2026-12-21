import type { NormalizedSchema } from '../types';
import { isObject } from '../util';
import { resolvePointer } from './refs';

/** Deeper than this is almost certainly a generated or pathological schema; stop expanding. */
const MAX_DEPTH = 40;

const NUMERIC_KEYS = [
  'minimum',
  'maximum',
  'multipleOf',
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
] as const;
const COPY_KEYS = ['format', 'pattern', 'description', 'default', 'const'] as const;
const FLAG_KEYS = ['deprecated', 'readOnly', 'writeOnly', 'uniqueItems'] as const;

/**
 * Converts an OpenAPI 3.0/3.1 schema object into a NormalizedSchema with every local $ref inlined.
 * `stack` holds the component refs currently being expanded, so recursive schemas stop at the
 * second visit with `{ circular: name }` instead of looping.
 */
export function normalizeSchema(
  doc: Record<string, unknown>,
  input: unknown,
  stack: string[] = [],
): NormalizedSchema {
  if (!isObject(input)) return {};
  if (stack.length > MAX_DEPTH) return { circular: stack[stack.length - 1] ?? 'depth' };

  if (typeof input.$ref === 'string') {
    const ref = input.$ref;
    if (!ref.startsWith('#')) return { unresolvedRef: ref };
    const name = refName(ref);
    if (stack.includes(ref)) return { circular: name };
    const target = resolvePointer(doc, ref);
    if (target === undefined) return { unresolvedRef: ref };
    // In 3.1 a $ref may have siblings (description etc.); let them override the target's.
    const siblings = Object.fromEntries(Object.entries(input).filter(([k]) => k !== '$ref'));
    const merged =
      Object.keys(siblings).length && isObject(target) ? { ...target, ...siblings } : target;
    const resolved = normalizeSchema(doc, merged, [...stack, ref]);
    return { ...resolved, ref: resolved.ref ?? name };
  }

  // allOf is flattened into one schema: the diff engine then sees a single set of properties.
  if (Array.isArray(input.allOf)) {
    const { allOf, ...rest } = input;
    const parts = [...allOf, rest].map((part) => normalizeSchema(doc, part, stack));
    return mergeAll(parts);
  }

  const out: NormalizedSchema = {};

  // Type, including 3.0 `nullable: true` and 3.1 `type: [..., "null"]`.
  const rawTypes = Array.isArray(input.type)
    ? input.type
    : typeof input.type === 'string'
      ? [input.type]
      : [];
  const types = rawTypes.filter((t): t is string => typeof t === 'string');
  if (types.includes('null') || input.nullable === true) out.nullable = true;
  const nonNull = types.filter((t) => t !== 'null').sort();
  if (nonNull.length) out.type = nonNull;

  for (const key of COPY_KEYS)
    if (input[key] !== undefined) (out as Record<string, unknown>)[key] = input[key];
  for (const key of NUMERIC_KEYS)
    if (typeof input[key] === 'number') out[key] = input[key] as number;
  for (const key of FLAG_KEYS) if (input[key] === true) out[key] = true;

  // 3.0 uses booleans for exclusive bounds; 3.1 uses numbers. Normalize to the 3.1 form.
  for (const [ex, bound] of [
    ['exclusiveMinimum', 'minimum'],
    ['exclusiveMaximum', 'maximum'],
  ] as const) {
    const value = input[ex];
    if (typeof value === 'number') out[ex] = value;
    else if (value === true && typeof out[bound] === 'number') {
      out[ex] = out[bound];
      delete out[bound];
    }
  }

  if (Array.isArray(input.enum)) {
    const values = input.enum.filter((v) => v !== null);
    if (input.enum.includes(null)) out.nullable = true;
    out.enum = values;
  }

  if (isObject(input.properties)) {
    out.properties = {};
    for (const name of Object.keys(input.properties).sort()) {
      out.properties[name] = normalizeSchema(doc, input.properties[name], stack);
    }
  }
  if (Array.isArray(input.required)) {
    const required = [
      ...new Set(input.required.filter((r): r is string => typeof r === 'string')),
    ].sort();
    if (required.length) out.required = required;
  }
  if (typeof input.additionalProperties === 'boolean')
    out.additionalProperties = input.additionalProperties;
  else if (isObject(input.additionalProperties)) {
    out.additionalProperties = normalizeSchema(doc, input.additionalProperties, stack);
  }

  if (input.items !== undefined) out.items = normalizeSchema(doc, input.items, stack);
  for (const key of ['oneOf', 'anyOf'] as const) {
    const list = input[key];
    if (Array.isArray(list)) out[key] = list.map((s) => normalizeSchema(doc, s, stack));
  }
  if (input.not !== undefined) out.not = normalizeSchema(doc, input.not, stack);

  // Infer an obvious missing type so `{properties: …}` and `{type: object, properties: …}` compare equal.
  if (!out.type && !out.oneOf && !out.anyOf && !out.ref) {
    if (out.properties) out.type = ['object'];
    else if (out.items) out.type = ['array'];
  }
  return out;
}

/** Combines allOf members: union of properties and required, first value wins for scalars. */
function mergeAll(parts: NormalizedSchema[]): NormalizedSchema {
  const out: NormalizedSchema = {};
  for (const part of parts) {
    for (const [key, value] of Object.entries(part) as [keyof NormalizedSchema, unknown][]) {
      if (value === undefined) continue;
      if (key === 'properties') {
        out.properties = { ...out.properties, ...(value as Record<string, NormalizedSchema>) };
      } else if (key === 'required') {
        out.required = [...new Set([...(out.required ?? []), ...(value as string[])])].sort();
      } else if (key === 'type' && out.type) {
        // Intersection of the allowed types; keep the first if they don't overlap (invalid schema anyway).
        const both = out.type.filter((t) => (value as string[]).includes(t));
        if (both.length) out.type = both;
      } else if (key === 'ref') {
        // A schema composed with allOf is its own thing; don't label it with one of the parts.
        continue;
      } else if (out[key] === undefined) {
        (out as Record<string, unknown>)[key] = value;
      }
    }
  }
  if (out.properties) {
    out.properties = Object.fromEntries(
      Object.entries(out.properties).sort(([a], [b]) => a.localeCompare(b)),
    );
  }
  if (!out.type && out.properties) out.type = ['object'];
  return out;
}

/** `#/components/schemas/User` → `User` */
export function refName(ref: string): string {
  const last = ref.split('/').pop() ?? ref;
  return last.replace(/~1/g, '/').replace(/~0/g, '~');
}
