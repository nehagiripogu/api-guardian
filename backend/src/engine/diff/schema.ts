import type { NormalizedSchema } from '../types';
import { same, sortedKeys, type Side } from './types';

export interface SchemaEmit {
  (
    id: string,
    loc: string[],
    message: string,
    extra?: { before?: unknown; after?: unknown; details?: Record<string, unknown> },
  ): void;
}

const LOWER_BOUNDS = ['minimum', 'exclusiveMinimum', 'minLength', 'minItems'] as const;
const UPPER_BOUNDS = ['maximum', 'exclusiveMaximum', 'maxLength', 'maxItems'] as const;

/** `integer` values are always valid `number`s. */
function covers(types: string[], t: string) {
  return types.includes(t) || (t === 'integer' && types.includes('number'));
}

function describeType(s: NormalizedSchema) {
  const t = s.type?.join(' | ') ?? 'any';
  return s.nullable ? `${t} | null` : t;
}

/**
 * Recursively compares two schemas found at the same place on one side of the exchange.
 * `emit` receives ids without the side prefix (e.g. `schema.property.removed`); the caller adds it.
 * Properties marked readOnly are ignored on the request side and writeOnly ones on the response
 * side, because those properties don't exist in that direction.
 */
export function diffSchema(
  a: NormalizedSchema | null | undefined,
  b: NormalizedSchema | null | undefined,
  side: Side,
  loc: string[],
  emit: SchemaEmit,
): void {
  if (!a && !b) return;
  if (!a)
    return emit('schema.added', loc, 'A schema was defined where there was none', {
      after: summarize(b!),
    });
  if (!b) return emit('schema.removed', loc, 'The schema was removed', { before: summarize(a) });

  // References we couldn't follow can only be compared by name.
  if (a.unresolvedRef || b.unresolvedRef) {
    if (a.unresolvedRef !== b.unresolvedRef) {
      emit('schema.ref.changed', loc, 'The external schema reference changed', {
        before: a.unresolvedRef ?? summarize(a),
        after: b.unresolvedRef ?? summarize(b),
      });
    }
    return;
  }
  // A recursion cut-off: the referenced component is compared where it is fully expanded.
  if (a.circular || b.circular) {
    const nameA = a.circular ?? a.ref;
    const nameB = b.circular ?? b.ref;
    if (nameA !== nameB) {
      emit(
        'schema.ref.changed',
        loc,
        `The schema changed from ${nameA ?? describeType(a)} to ${nameB ?? describeType(b)}`,
        { before: nameA, after: nameB },
      );
    }
    return;
  }

  // --- type ------------------------------------------------------------------------------------
  const ta = a.type ?? [];
  const tb = b.type ?? [];
  if (!same([...ta].sort(), [...tb].sort())) {
    const widened = tb.length === 0 || (ta.length > 0 && ta.every((t) => covers(tb, t)));
    const narrowed = ta.length === 0 || tb.every((t) => covers(ta, t));
    const kind = widened ? 'widened' : narrowed ? 'narrowed' : 'changed';
    emit(
      `schema.type.${kind}`,
      loc,
      `Type changed from ${ta.join(' | ') || 'any'} to ${tb.join(' | ') || 'any'}`,
      {
        before: ta,
        after: tb,
      },
    );
    // Comparing the insides of unrelated types (object → string) only produces noise.
    if (kind === 'changed') return;
  }

  if (a.format !== b.format) {
    const id = !a.format
      ? 'schema.format.added'
      : !b.format
        ? 'schema.format.removed'
        : 'schema.format.changed';
    emit(id, loc, `Format changed from ${a.format ?? 'none'} to ${b.format ?? 'none'}`, {
      before: a.format ?? null,
      after: b.format ?? null,
    });
  }

  if (Boolean(a.nullable) !== Boolean(b.nullable)) {
    emit(
      b.nullable ? 'schema.nullable.added' : 'schema.nullable.removed',
      loc,
      b.nullable ? 'The value can now be null' : 'The value can no longer be null',
      {
        before: Boolean(a.nullable),
        after: Boolean(b.nullable),
      },
    );
  }

  // --- enum / const ----------------------------------------------------------------------------
  if (a.enum && !b.enum)
    emit('schema.enum.removed', loc, 'The list of allowed values was removed', { before: a.enum });
  else if (!a.enum && b.enum)
    emit('schema.enum.added', loc, `Values are now limited to: ${list(b.enum)}`, { after: b.enum });
  else if (a.enum && b.enum) {
    const key = (v: unknown) => JSON.stringify(v);
    const inA = new Set(a.enum.map(key));
    const inB = new Set(b.enum.map(key));
    const added = b.enum.filter((v) => !inA.has(key(v)));
    const removed = a.enum.filter((v) => !inB.has(key(v)));
    if (added.length) {
      emit(
        'schema.enum.values.added',
        loc,
        `Allowed value${added.length > 1 ? 's' : ''} added: ${list(added)}`,
        {
          before: a.enum,
          after: b.enum,
          details: { values: added },
        },
      );
    }
    if (removed.length) {
      emit(
        'schema.enum.values.removed',
        loc,
        `Allowed value${removed.length > 1 ? 's' : ''} removed: ${list(removed)}`,
        {
          before: a.enum,
          after: b.enum,
          details: { values: removed },
        },
      );
    }
  }
  if (!same(a.const, b.const)) {
    emit('schema.const.changed', loc, 'The fixed (const) value changed', {
      before: a.const,
      after: b.const,
    });
  }

  // --- constraints -----------------------------------------------------------------------------
  for (const key of LOWER_BOUNDS) compareBound(key, a[key], b[key], 'lower', loc, emit);
  for (const key of UPPER_BOUNDS) compareBound(key, a[key], b[key], 'upper', loc, emit);
  if (a.multipleOf !== b.multipleOf) {
    emit(
      b.multipleOf === undefined ? 'schema.constraint.loosened' : 'schema.constraint.tightened',
      loc,
      `multipleOf changed from ${a.multipleOf ?? 'none'} to ${b.multipleOf ?? 'none'}`,
      {
        before: a.multipleOf ?? null,
        after: b.multipleOf ?? null,
        details: { constraint: 'multipleOf' },
      },
    );
  }
  if (a.pattern !== b.pattern) {
    const id = !a.pattern
      ? 'schema.constraint.tightened'
      : !b.pattern
        ? 'schema.constraint.loosened'
        : 'schema.pattern.changed';
    emit(
      id,
      loc,
      a.pattern && b.pattern
        ? 'The pattern changed'
        : b.pattern
          ? 'A pattern was added'
          : 'The pattern was removed',
      {
        before: a.pattern ?? null,
        after: b.pattern ?? null,
        details: { constraint: 'pattern' },
      },
    );
  }
  if (Boolean(a.uniqueItems) !== Boolean(b.uniqueItems)) {
    emit(
      b.uniqueItems ? 'schema.constraint.tightened' : 'schema.constraint.loosened',
      loc,
      b.uniqueItems ? 'Items must now be unique' : 'Items no longer need to be unique',
      {
        before: Boolean(a.uniqueItems),
        after: Boolean(b.uniqueItems),
        details: { constraint: 'uniqueItems' },
      },
    );
  }

  // --- annotations -----------------------------------------------------------------------------
  if (!same(a.default, b.default)) {
    emit(
      'schema.default.changed',
      loc,
      `Default changed from ${show(a.default)} to ${show(b.default)}`,
      { before: a.default ?? null, after: b.default ?? null },
    );
  }
  if (!a.deprecated && b.deprecated) emit('schema.deprecated', loc, 'Marked as deprecated');
  if ((a.description ?? '') !== (b.description ?? '')) {
    emit('schema.description.changed', loc, 'Description changed', {
      before: a.description ?? null,
      after: b.description ?? null,
    });
  }

  // --- object properties -----------------------------------------------------------------------
  const hidden = side === 'request' ? 'readOnly' : 'writeOnly';
  const visible = (s: NormalizedSchema) =>
    Object.fromEntries(Object.entries(s.properties ?? {}).filter(([, p]) => !p[hidden]));
  const pa = visible(a);
  const pb = visible(b);
  const reqA = new Set(a.required ?? []);
  const reqB = new Set(b.required ?? []);
  for (const name of sortedKeys(pa, pb)) {
    const at = [...loc, 'properties', name];
    if (!(name in pa)) {
      const required = reqB.has(name);
      emit(
        `schema.property.added.${required ? 'required' : 'optional'}`,
        at,
        `${required ? 'Required' : 'Optional'} property "${name}" added`,
        {
          after: summarize(pb[name]!),
          details: { property: name, required },
        },
      );
    } else if (!(name in pb)) {
      const required = reqA.has(name);
      emit('schema.property.removed', at, `Property "${name}" removed`, {
        before: summarize(pa[name]!),
        details: { property: name, required },
      });
    } else {
      if (reqA.has(name) !== reqB.has(name)) {
        const nowRequired = reqB.has(name);
        emit(
          nowRequired ? 'schema.property.required.added' : 'schema.property.required.removed',
          at,
          `Property "${name}" is ${nowRequired ? 'now required' : 'no longer required'}`,
          {
            before: reqA.has(name),
            after: nowRequired,
            details: { property: name },
          },
        );
      }
      diffSchema(pa[name], pb[name], side, at, emit);
    }
  }

  // additionalProperties: absent means "anything else is allowed".
  const allowsA = a.additionalProperties !== false;
  const allowsB = b.additionalProperties !== false;
  if (allowsA !== allowsB) {
    emit(
      allowsB ? 'schema.additionalProperties.allowed' : 'schema.additionalProperties.disallowed',
      [...loc, 'additionalProperties'],
      allowsB
        ? 'Additional properties are now allowed'
        : 'Additional properties are no longer allowed',
      {
        before: a.additionalProperties ?? true,
        after: b.additionalProperties ?? true,
      },
    );
  } else if (
    typeof a.additionalProperties === 'object' ||
    typeof b.additionalProperties === 'object'
  ) {
    const asSchema = (v: NormalizedSchema['additionalProperties']) =>
      typeof v === 'object' ? v : {};
    diffSchema(
      asSchema(a.additionalProperties),
      asSchema(b.additionalProperties),
      side,
      [...loc, 'additionalProperties'],
      emit,
    );
  }

  // --- arrays and compositions -----------------------------------------------------------------
  if (a.items || b.items) diffSchema(a.items ?? {}, b.items ?? {}, side, [...loc, 'items'], emit);

  for (const key of ['oneOf', 'anyOf'] as const) {
    const la = a[key] ?? [];
    const lb = b[key] ?? [];
    if (la.length !== lb.length) {
      const added = lb.length > la.length;
      emit(
        `schema.${key}.variants.${added ? 'added' : 'removed'}`,
        [...loc, key],
        `${key} now has ${lb.length} alternative${lb.length === 1 ? '' : 's'} (was ${la.length})`,
        {
          before: la.length,
          after: lb.length,
        },
      );
    }
    for (let i = 0; i < Math.min(la.length, lb.length); i++)
      diffSchema(la[i], lb[i], side, [...loc, key, String(i)], emit);
  }
  if (!same(a.not, b.not))
    emit('schema.not.changed', [...loc, 'not'], 'The "not" constraint changed', {
      before: a.not ?? null,
      after: b.not ?? null,
    });
}

function compareBound(
  key: string,
  before: number | undefined,
  after: number | undefined,
  kind: 'lower' | 'upper',
  loc: string[],
  emit: SchemaEmit,
) {
  if (before === after) return;
  let tightened: boolean;
  if (before === undefined) tightened = true;
  else if (after === undefined) tightened = false;
  else tightened = kind === 'lower' ? after > before : after < before;
  emit(
    tightened ? 'schema.constraint.tightened' : 'schema.constraint.loosened',
    loc,
    `${key} changed from ${before ?? 'none'} to ${after ?? 'none'}`,
    {
      before: before ?? null,
      after: after ?? null,
      details: { constraint: key },
    },
  );
}

/** A compact view of a schema for before/after, so stored changes don't carry whole object trees. */
export function summarize(s: NormalizedSchema): Record<string, unknown> {
  const out: Record<string, unknown> = { type: describeType(s) };
  if (s.ref) out.ref = s.ref;
  if (s.format) out.format = s.format;
  if (s.enum) out.enum = s.enum;
  if (s.properties) out.properties = Object.keys(s.properties).sort();
  if (s.required) out.required = s.required;
  if (s.items) out.items = describeType(s.items) + (s.items.ref ? ` (${s.items.ref})` : '');
  return out;
}

function list(values: unknown[]) {
  const shown = values.slice(0, 8).map(show).join(', ');
  return values.length > 8 ? `${shown} and ${values.length - 8} more` : shown;
}

function show(v: unknown) {
  return v === undefined ? 'none' : JSON.stringify(v);
}
