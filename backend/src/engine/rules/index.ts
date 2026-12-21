import type { DetectedChange } from '../diff/types';

/** Bump when a rule's classification or severity changes, so stored comparisons can be told apart. */
export const RULES_VERSION = '1.0.0';

export type Classification = 'BREAKING' | 'POTENTIALLY_BREAKING' | 'NON_BREAKING' | 'DOCUMENTATION';
export type Severity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';

/** Most severe first. */
export const SEVERITIES: Severity[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO'];
export const CLASSIFICATIONS: Classification[] = [
  'BREAKING',
  'POTENTIALLY_BREAKING',
  'NON_BREAKING',
  'DOCUMENTATION',
];

/*
 * Severity scale, from the point of view of an existing client that is not updated:
 *   CRITICAL  every call that uses the affected feature fails (endpoint gone, new mandatory input, incompatible type)
 *   HIGH      a common way of calling or reading the API stops working (value no longer accepted, field gone)
 *   MEDIUM    some requests or responses are affected (tighter limit, new response value, null now possible)
 *   LOW       only strict or unusual clients are affected (renamed operationId, extra success status)
 *   INFO      no effect on correct clients
 */

export interface RuleOutcome {
  classification: Classification;
  severity: Severity;
  /** Why this matters to API consumers. */
  explanation: string;
}

export interface ClassifiedChange extends DetectedChange, RuleOutcome {}

type Explain = string | ((c: DetectedChange) => string);
type Rule = { classification: Classification; severity: Severity; explain: Explain };
type RuleEntry = Rule | ((c: DetectedChange) => Rule);

const rule = (classification: Classification, severity: Severity, explain: Explain): Rule => ({
  classification,
  severity,
  explain,
});
const breaking = (severity: Severity, explain: Explain) => rule('BREAKING', severity, explain);
const potentially = (severity: Severity, explain: Explain) =>
  rule('POTENTIALLY_BREAKING', severity, explain);
const safe = (explain: Explain, severity: Severity = 'INFO') =>
  rule('NON_BREAKING', severity, explain);
const docs = (explain: Explain) => rule('DOCUMENTATION', 'INFO', explain);

// --- describing where a change happened -----------------------------------------------------------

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
function subject(c: DetectedChange): string {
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

const values = (c: DetectedChange) => {
  const v = (c.details?.values as unknown[] | undefined) ?? [];
  return v.map((x) => JSON.stringify(x)).join(', ');
};

/** A detail as text, or a fallback when the change carries no such detail. */
const detail = (c: DetectedChange, key: string, fallback: string) => {
  const v = c.details?.[key];
  return typeof v === 'string' || typeof v === 'number' ? String(v) : fallback;
};

const isSuccess = (status: unknown) => typeof status === 'string' && /^[23]/.test(status);

// --- rules ------------------------------------------------------------------------------------------

/** Schema rules come in pairs: the same change means different things in requests and responses. */
function sided(id: string, request: RuleEntry, response: RuleEntry): Record<string, RuleEntry> {
  return { [`request.${id}`]: request, [`response.${id}`]: response };
}

const RULES: Record<string, RuleEntry> = {
  // API-wide ------------------------------------------------------------------------------------------
  'api.title.changed': docs('The API title is descriptive only.'),
  'api.description.changed': docs('The API description is descriptive only.'),
  'server.added': safe('A new base URL is available; existing URLs keep working.'),
  'server.removed': potentially(
    'MEDIUM',
    'Clients configured with this base URL will fail to connect if it is actually switched off.',
  ),
  'security.scheme.added': safe(
    'A new way to authenticate is defined. It only matters for endpoints that start requiring it.',
  ),
  'security.scheme.removed': potentially(
    'MEDIUM',
    'Clients that authenticate with this scheme may no longer be able to call the endpoints that used it.',
  ),
  'security.scheme.changed': breaking(
    'HIGH',
    'Credentials must now be sent differently (for example in another header or as a query parameter); existing clients will be rejected.',
  ),
  'security.scheme.description.changed': docs(
    'The description of the security scheme is descriptive only.',
  ),
  'security.flow.added': safe('An additional OAuth flow can be used to obtain tokens.'),
  'security.flow.removed': breaking(
    'HIGH',
    'Clients that obtain tokens through this OAuth flow can no longer authenticate.',
  ),
  'security.scope.added': safe('A new OAuth scope is defined; existing tokens are unaffected.'),
  'security.scope.removed': potentially(
    'MEDIUM',
    'Clients that request this scope when obtaining a token may be refused by the authorization server.',
  ),

  // Operations -----------------------------------------------------------------------------------------
  'operation.added': safe('A new endpoint is available; existing clients are unaffected.'),
  'operation.removed': (c) =>
    c.details?.wasDeprecated
      ? breaking(
          'HIGH',
          'Every call to this endpoint will now fail (typically 404 or 405). It was already deprecated, so clients have had a warning.',
        )
      : breaking(
          'CRITICAL',
          'Every call to this endpoint will now fail (typically 404 or 405). It was not deprecated first, so clients had no warning.',
        ),
  'operation.deprecated': safe(
    'The endpoint still works, but clients should plan to move off it before it is removed.',
    'LOW',
  ),
  'operation.undeprecated': safe('The endpoint is supported again.'),
  'operation.id.changed': potentially(
    'LOW',
    'Generated SDKs name methods after operationId, so regenerated clients will have a renamed method; the HTTP call itself is unchanged.',
  ),
  'operation.summary.changed': docs('The summary is descriptive only.'),
  'operation.description.changed': docs('The description is descriptive only.'),
  'operation.tags.changed': docs(
    'Tags only group endpoints in documentation (and in some generated SDKs).',
  ),
  'operation.security.added': breaking(
    'CRITICAL',
    'The endpoint now requires authentication; clients calling it anonymously will get 401 or 403.',
  ),
  'operation.security.removed': safe(
    'The endpoint no longer requires authentication. Existing clients keep working, but make sure exposing it publicly is intended.',
  ),
  'operation.security.tightened': breaking(
    'HIGH',
    'Some credentials that used to be accepted (a scheme or scope) no longer satisfy the endpoint; those clients will get 401 or 403.',
  ),
  'operation.security.loosened': safe(
    'More kinds of credentials are accepted; existing ones still work.',
  ),

  // Parameters -----------------------------------------------------------------------------------------
  'parameter.added.required': (c) =>
    breaking(
      'CRITICAL',
      `Requests that don't send ${subject(c)}, which is new and required, will be rejected.`,
    ),
  'parameter.added.optional': safe(
    'A new optional parameter; requests without it behave as before.',
  ),
  'parameter.removed': (c) =>
    potentially(
      'MEDIUM',
      `Clients still sending ${subject(c)} will have it ignored (silently changing results) or rejected by strict servers.`,
    ),
  'parameter.required.added': (c) =>
    breaking('HIGH', `Requests that omit ${subject(c)} will now be rejected.`),
  'parameter.required.removed': safe(
    'The parameter became optional; requests that send it keep working.',
  ),
  'parameter.renamed': safe(
    'Path parameters are positional in the URL, so renaming one does not change requests (only generated SDK argument names).',
  ),
  'parameter.deprecated': safe(
    'The parameter still works, but clients should stop sending it.',
    'LOW',
  ),
  'parameter.style.changed': (c) =>
    breaking(
      'HIGH',
      `The way ${subject(c)} is serialized in the URL or headers changed, so values sent the old way may be misread.`,
    ),
  'parameter.description.changed': docs('The parameter description is descriptive only.'),

  // Request bodies -------------------------------------------------------------------------------------
  'request.body.added': (c) =>
    c.details?.required
      ? breaking(
          'CRITICAL',
          'A request body is now required; existing requests without one will be rejected.',
        )
      : safe('An optional request body was added; requests without one behave as before.'),
  'request.body.removed': potentially(
    'MEDIUM',
    'The endpoint no longer documents a request body. Clients that still send one may have it ignored or rejected.',
  ),
  'request.body.required.added': breaking('HIGH', 'Requests without a body will now be rejected.'),
  'request.body.required.removed': safe(
    'The request body became optional; requests that send it keep working.',
  ),
  'request.body.description.changed': docs('The request body description is descriptive only.'),
  'request.mediaType.added': safe('Clients may now send this additional content type.'),
  'request.mediaType.removed': (c) =>
    breaking(
      'HIGH',
      `Requests sent as ${detail(c, 'mediaType', 'this media type')} will be rejected (typically 415 Unsupported Media Type).`,
    ),

  // Responses ------------------------------------------------------------------------------------------
  'response.status.added': (c) =>
    isSuccess(c.details?.status)
      ? potentially(
          'LOW',
          `Clients that only expect the previously documented success codes may not handle the new ${detail(c, 'status', 'success')} response.`,
        )
      : safe(
          `The ${detail(c, 'status', 'new')} response is now documented. Well-behaved clients already handle unexpected error codes.`,
        ),
  'response.status.removed': (c) =>
    isSuccess(c.details?.status)
      ? breaking(
          'HIGH',
          `Clients that check for the ${detail(c, 'status', 'removed')} response will no longer get it; the endpoint now answers differently.`,
        )
      : potentially(
          'LOW',
          `The ${detail(c, 'status', 'this')} response is no longer documented; the server may now report that situation differently.`,
        ),
  'response.description.changed': docs('The response description is descriptive only.'),
  'response.mediaType.added': safe(
    'Responses may now be served in an additional content type when clients ask for it.',
  ),
  'response.mediaType.removed': (c) =>
    breaking(
      'HIGH',
      `Clients that ask for or parse ${detail(c, 'mediaType', 'this media type')} responses will get a different format or 406 Not Acceptable.`,
    ),
  'response.header.added': safe('A new response header; clients that ignore it are unaffected.'),
  'response.header.removed': (c) =>
    c.details?.required
      ? breaking(
          'MEDIUM',
          `Clients that read the ${detail(c, 'header', 'removed')} header, which was guaranteed, will no longer find it.`,
        )
      : potentially(
          'LOW',
          `Clients that read the optional ${detail(c, 'header', 'removed')} header will no longer find it.`,
        ),
  'response.header.required.added': safe('The header is now always sent.'),
  'response.header.required.removed': potentially(
    'MEDIUM',
    'The header is no longer guaranteed; clients that rely on it must handle its absence.',
  ),

  // Schemas: request side breaks when it gets stricter, response side when it gets looser ----------------
  ...sided(
    'schema.added',
    potentially(
      'MEDIUM',
      (c) =>
        `A schema now constrains ${subject(c)}; values that used to be accepted may be rejected.`,
    ),
    safe('The response content is now documented.'),
  ),
  ...sided(
    'schema.removed',
    safe('The request content is no longer constrained.'),
    potentially(
      'MEDIUM',
      (c) => `${cap(subject(c))} is no longer described, so clients can't rely on its shape.`,
    ),
  ),
  ...sided(
    'schema.ref.changed',
    potentially(
      'MEDIUM',
      (c) =>
        `${cap(subject(c))} now refers to a different schema; check that what clients send still matches it.`,
    ),
    potentially(
      'MEDIUM',
      (c) =>
        `${cap(subject(c))} now refers to a different schema; check that clients can still read it.`,
    ),
  ),
  ...sided(
    'schema.type.widened',
    safe('More value types are accepted; existing values still are.'),
    breaking(
      'HIGH',
      (c) =>
        `${cap(subject(c))} may now contain types clients don't expect, which can break parsing.`,
    ),
  ),
  ...sided(
    'schema.type.narrowed',
    breaking(
      'HIGH',
      (c) =>
        `${cap(subject(c))} accepts fewer types; requests sending the others will be rejected.`,
    ),
    safe('Responses use a subset of the previous types; clients already handle them.'),
  ),
  ...sided(
    'schema.type.changed',
    breaking(
      'CRITICAL',
      (c) =>
        `${cap(subject(c))} has an incompatible new type; requests using the old type will be rejected.`,
    ),
    breaking(
      'CRITICAL',
      (c) =>
        `${cap(subject(c))} has an incompatible new type; clients parsing the old type will fail.`,
    ),
  ),
  ...sided(
    'schema.format.added',
    potentially(
      'MEDIUM',
      (c) => `${cap(subject(c))} must now match a format; values that don't will be rejected.`,
    ),
    safe('The response value is now documented with a specific format.'),
  ),
  ...sided(
    'schema.format.removed',
    safe('The format restriction was lifted; existing values are still accepted.'),
    potentially(
      'MEDIUM',
      (c) =>
        `${cap(subject(c))} no longer follows a guaranteed format; clients parsing it (e.g. as a date or UUID) may fail.`,
    ),
  ),
  ...sided(
    'schema.format.changed',
    potentially(
      'MEDIUM',
      (c) =>
        `${cap(subject(c))} expects a different format; values in the old one may be rejected.`,
    ),
    potentially(
      'MEDIUM',
      (c) => `${cap(subject(c))} uses a different format; clients parsing the old format may fail.`,
    ),
  ),
  ...sided(
    'schema.nullable.added',
    safe('null is now accepted as well.'),
    breaking(
      'MEDIUM',
      (c) => `${cap(subject(c))} can now be null; clients that don't check for null may crash.`,
    ),
  ),
  ...sided(
    'schema.nullable.removed',
    breaking('HIGH', (c) => `Requests sending null for ${subject(c)} will now be rejected.`),
    safe('The value is never null any more; clients that check for null keep working.'),
  ),
  ...sided(
    'schema.enum.added',
    breaking(
      'HIGH',
      (c) => `${cap(subject(c))} is now limited to a fixed list; other values will be rejected.`,
    ),
    safe('Responses are now limited to a documented list of values.'),
  ),
  ...sided(
    'schema.enum.removed',
    safe('Any value is now accepted.'),
    potentially(
      'MEDIUM',
      (c) =>
        `${cap(subject(c))} is no longer limited to known values; clients that switch over them need a fallback.`,
    ),
  ),
  ...sided(
    'schema.enum.values.added',
    safe('Additional values are accepted; existing ones still are.'),
    potentially(
      'MEDIUM',
      (c) =>
        `${cap(subject(c))} may now be ${values(c)}; clients with exhaustive handling (switch statements, generated enums) may fail on it.`,
    ),
  ),
  ...sided(
    'schema.enum.values.removed',
    breaking(
      'HIGH',
      (c) => `Requests sending ${values(c)} for ${subject(c)} will now be rejected.`,
    ),
    safe('Responses no longer use these values; clients that handle them are unaffected.'),
  ),
  ...sided(
    'schema.const.changed',
    breaking(
      'HIGH',
      (c) =>
        `${cap(subject(c))} must now be a different fixed value; requests with the old one will be rejected.`,
    ),
    breaking(
      'HIGH',
      (c) =>
        `${cap(subject(c))} now has a different fixed value; clients that check it will misbehave.`,
    ),
  ),
  ...sided(
    'schema.constraint.tightened',
    breaking(
      'MEDIUM',
      (c) =>
        `${cap(subject(c))} has a stricter ${detail(c, 'constraint', 'size')} limit; values that used to be valid may now be rejected.`,
    ),
    safe('Responses fall within a narrower range than before; clients already handle it.'),
  ),
  ...sided(
    'schema.constraint.loosened',
    safe('The limit was relaxed; values that were valid still are.'),
    potentially(
      'LOW',
      (c) =>
        `${cap(subject(c))} may now fall outside the previous ${detail(c, 'constraint', 'size')} limit; clients with fixed-size storage or validation may fail.`,
    ),
  ),
  ...sided(
    'schema.pattern.changed',
    potentially(
      'MEDIUM',
      (c) =>
        `${cap(subject(c))} must match a different pattern; some previously valid values may be rejected.`,
    ),
    potentially(
      'LOW',
      (c) =>
        `${cap(subject(c))} follows a different pattern; clients that validate or parse it may need updating.`,
    ),
  ),
  ...sided(
    'schema.default.changed',
    potentially(
      'MEDIUM',
      (c) => `Requests that omit ${subject(c)} will now get different behaviour from the server.`,
    ),
    docs('A documented default in a response is descriptive only.'),
  ),
  ...sided(
    'schema.deprecated',
    safe('Still accepted, but clients should stop sending it.', 'LOW'),
    safe('Still returned, but clients should stop relying on it.', 'LOW'),
  ),
  ...sided(
    'schema.description.changed',
    docs('Schema descriptions are descriptive only.'),
    docs('Schema descriptions are descriptive only.'),
  ),
  ...sided(
    'schema.property.added.required',
    breaking('CRITICAL', (c) => `Requests without ${subject(c)} will be rejected.`),
    safe(
      'Responses always include an extra field; clients that ignore unknown fields are unaffected.',
    ),
  ),
  ...sided(
    'schema.property.added.optional',
    safe('A new optional field; requests without it behave as before.'),
    safe(
      'Responses may include an extra field; clients that ignore unknown fields are unaffected.',
    ),
  ),
  ...sided(
    'schema.property.removed',
    potentially(
      'LOW',
      (c) =>
        `Clients still sending ${subject(c)} will have it ignored, or rejected if additional properties are not allowed.`,
    ),
    (c) =>
      c.details?.required
        ? breaking(
            'HIGH',
            `${cap(subject(c))} was always present and is now gone; clients reading it will find it missing or fail to deserialize.`,
          )
        : potentially(
            'MEDIUM',
            `${cap(subject(c))} is no longer returned; clients that use it when present will lose that data.`,
          ),
  ),
  ...sided(
    'schema.property.required.added',
    breaking('HIGH', (c) => `Requests that omit ${subject(c)} will now be rejected.`),
    safe('The field is now always present in responses.'),
  ),
  ...sided(
    'schema.property.required.removed',
    safe('The field became optional; requests that send it keep working.'),
    breaking(
      'HIGH',
      (c) =>
        `${cap(subject(c))} may now be missing; clients that assume it is always present may fail.`,
    ),
  ),
  ...sided(
    'schema.additionalProperties.allowed',
    safe('Extra fields are now tolerated in requests.'),
    potentially(
      'LOW',
      'Responses may now contain fields that are not documented; strict deserializers may reject them.',
    ),
  ),
  ...sided(
    'schema.additionalProperties.disallowed',
    breaking('MEDIUM', 'Requests containing undocumented fields will now be rejected.'),
    safe('Responses contain only documented fields.'),
  ),
  ...variantRules('oneOf'),
  ...variantRules('anyOf'),
  ...sided(
    'schema.not.changed',
    potentially('LOW', 'The exclusion rule changed; some values may now be rejected.'),
    potentially(
      'LOW',
      'The exclusion rule changed; responses may differ from what clients expect.',
    ),
  ),
};

function variantRules(key: 'oneOf' | 'anyOf') {
  return {
    ...sided(
      `schema.${key}.variants.added`,
      safe('More shapes are accepted; existing ones still are.'),
      potentially(
        'MEDIUM',
        (c) => `${cap(subject(c))} may now have a shape clients don't recognise.`,
      ),
    ),
    ...sided(
      `schema.${key}.variants.removed`,
      breaking(
        'HIGH',
        (c) =>
          `${cap(subject(c))} accepts fewer shapes; requests using a removed one will be rejected.`,
      ),
      safe('Responses use fewer shapes; clients already handle the remaining ones.'),
    ),
  };
}

function cap(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Every rule id the table knows. */
export const KNOWN_RULES = new Set(Object.keys(RULES));

/** Unknown rule ids are treated cautiously rather than silently ignored. */
const FALLBACK: Rule = potentially(
  'MEDIUM',
  'This kind of change is not in the rule table yet; review it manually.',
);

export function classify(change: DetectedChange): ClassifiedChange {
  const entry = RULES[change.ruleId] ?? FALLBACK;
  const r = typeof entry === 'function' ? entry(change) : entry;
  const explanation = typeof r.explain === 'function' ? r.explain(change) : r.explain;
  return { ...change, classification: r.classification, severity: r.severity, explanation };
}

export interface ClassificationSummary {
  breaking: number;
  potentiallyBreaking: number;
  nonBreaking: number;
  documentation: number;
  total: number;
  /** Highest severity among all changes; null when there are none. */
  maxSeverity: Severity | null;
  bySeverity: Record<Severity, number>;
}

export function summarizeClassified(changes: ClassifiedChange[]): ClassificationSummary {
  const bySeverity = Object.fromEntries(SEVERITIES.map((s) => [s, 0])) as Record<Severity, number>;
  const count = (c: Classification) => changes.filter((x) => x.classification === c).length;
  for (const c of changes) bySeverity[c.severity]++;
  return {
    breaking: count('BREAKING'),
    potentiallyBreaking: count('POTENTIALLY_BREAKING'),
    nonBreaking: count('NON_BREAKING'),
    documentation: count('DOCUMENTATION'),
    total: changes.length,
    maxSeverity: SEVERITIES.find((s) => bySeverity[s] > 0) ?? null,
    bySeverity,
  };
}
