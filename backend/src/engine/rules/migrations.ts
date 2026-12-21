import type { DetectedChange } from '../diff/types';
import { cap, detail, subject, values } from './describe';
import type { Classification } from './index';

/** A value from a change's before/after, as short readable text. */
function show(v: unknown): string {
  if (v === undefined || v === null) return 'none';
  if (Array.isArray(v))
    return v.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' | ');
  if (typeof v === 'string') return v;
  return JSON.stringify(v);
}

type Text = string | ((c: DetectedChange) => string);

/**
 * What a client developer should do about each kind of change. Breaking and potentially breaking
 * rules must have an entry here (enforced by tests); safe rules only where there is something useful
 * to do, otherwise the fallback for their classification applies.
 */
const CONSUMER: Record<string, Text> = {
  // API-wide
  'server.removed': (c) =>
    `Switch any client configured with ${show(c.before)} to one of the remaining server URLs.`,
  'server.added': (c) => `Optional: ${show(c.after)} can be used as a base URL.`,
  'security.scheme.removed':
    'Move to one of the remaining authentication schemes before this one is switched off.',
  'security.scheme.changed':
    'Update how credentials are sent (header, query parameter or scheme) to match the new definition.',
  'security.flow.removed': 'Obtain tokens through one of the remaining OAuth flows.',
  'security.scope.removed':
    'Stop requesting this scope when obtaining tokens; request the scopes the endpoints now list.',

  // Operations
  'operation.removed': (c) =>
    `Stop calling ${c.operation?.method} ${c.operation?.path}. Find its replacement in the target version's documentation or with the API team before upgrading.`,
  'operation.deprecated': (c) =>
    `Plan to move off ${c.operation?.method} ${c.operation?.path}; it will be removed in a future version.`,
  'operation.id.changed': (c) =>
    `If you use a generated SDK, regenerate it and rename calls from ${show(c.before)} to ${show(c.after)}.`,
  'operation.security.added':
    'Send credentials with every call to this endpoint (see its security requirements).',
  'operation.security.tightened':
    'Make sure your credentials satisfy the new requirement (the listed scheme and scopes); request the extra scopes if needed.',
  'operation.added': 'Optional: a new endpoint is available.',

  // Parameters
  'parameter.added.required': (c) => `Send ${subject(c)} with every request to this endpoint.`,
  'parameter.added.optional': (c) => `Optional: you can now send ${subject(c)}.`,
  'parameter.removed': (c) => `Stop sending ${subject(c)}; the server no longer reads it.`,
  'parameter.required.added': (c) => `Always send ${subject(c)}; it is now mandatory.`,
  'parameter.style.changed': (c) =>
    `Serialize ${subject(c)} in the new style (see the parameter's style/explode settings).`,
  'parameter.deprecated': (c) => `Stop sending ${subject(c)} before it is removed.`,

  // Request bodies
  'request.body.added': 'Send a request body that matches the documented schema.',
  'request.body.removed': 'Stop sending a request body to this endpoint.',
  'request.body.required.added': 'Always send a request body to this endpoint.',
  'request.mediaType.removed': (c) =>
    `Send requests in one of the remaining content types instead of ${detail(c, 'mediaType', 'this one')}, and set Content-Type accordingly.`,

  // Responses
  'response.status.added': (c) =>
    `Handle the ${detail(c, 'status', 'new')} response wherever you check status codes for this endpoint.`,
  'response.status.removed': (c) =>
    `Stop relying on the ${detail(c, 'status', 'removed')} response; check which status the endpoint returns in that situation now.`,
  'response.mediaType.removed': (c) =>
    `Request and parse one of the remaining response formats instead of ${detail(c, 'mediaType', 'this one')} (update Accept headers).`,
  'response.header.removed': (c) => `Stop reading the ${detail(c, 'header', 'removed')} header.`,
  'response.header.required.removed': (c) =>
    `Handle responses where the ${detail(c, 'header', 'this')} header is missing.`,

  // Request schemas (what clients send)
  'request.schema.added': (c) =>
    `Check that what you send for ${subject(c)} matches the new schema.`,
  'request.schema.ref.changed': (c) =>
    `Check that what you send for ${subject(c)} matches the new schema ${show(c.after)}.`,
  'request.schema.type.narrowed': (c) => `Send ${subject(c)} only as ${show(c.after)}.`,
  'request.schema.type.changed': (c) =>
    `Send ${subject(c)} as ${show(c.after)} instead of ${show(c.before)}.`,
  'request.schema.format.added': (c) => `Make sure ${subject(c)} is a valid ${show(c.after)}.`,
  'request.schema.format.changed': (c) =>
    `Format ${subject(c)} as ${show(c.after)} instead of ${show(c.before)}.`,
  'request.schema.nullable.removed': (c) =>
    `Never send null for ${subject(c)}; omit it or send a real value.`,
  'request.schema.enum.added': (c) =>
    `Send only the allowed values for ${subject(c)}: ${show(c.after)}.`,
  'request.schema.enum.values.removed': (c) =>
    `Stop sending ${values(c) || 'the removed values'} for ${subject(c)}.`,
  'request.schema.const.changed': (c) => `Send ${show(c.after)} for ${subject(c)}.`,
  'request.schema.constraint.tightened': (c) =>
    `Validate ${subject(c)} against the new ${detail(c, 'constraint', 'size')} limit (${show(c.after)}) before sending.`,
  'request.schema.pattern.changed': (c) =>
    `Make sure ${subject(c)} matches the new pattern ${show(c.after)}.`,
  'request.schema.default.changed': (c) =>
    `If you rely on the default for ${subject(c)}, send the value you want (${show(c.before)}) explicitly.`,
  'request.schema.property.added.required': (c) => `Include ${subject(c)} in every request.`,
  'request.schema.property.removed': (c) => `Stop sending ${subject(c)}.`,
  'request.schema.property.required.added': (c) => `Always include ${subject(c)}.`,
  'request.schema.additionalProperties.disallowed':
    'Send only the documented fields; remove any extra ones.',
  'request.schema.oneOf.variants.removed': (c) =>
    `Send ${subject(c)} in one of the remaining shapes.`,
  'request.schema.anyOf.variants.removed': (c) =>
    `Send ${subject(c)} in one of the remaining shapes.`,
  'request.schema.not.changed': (c) =>
    `Check that what you send for ${subject(c)} is still allowed.`,
  'request.schema.deprecated': (c) => `Stop sending ${subject(c)} before it is removed.`,
  'request.schema.property.added.optional': (c) => `Optional: you can now send ${subject(c)}.`,

  // Response schemas (what clients read)
  'response.schema.removed': (c) =>
    `Don't assume a shape for ${subject(c)}; validate it before use.`,
  'response.schema.ref.changed': (c) =>
    `Update your models for ${subject(c)} to the schema ${show(c.after)}.`,
  'response.schema.type.widened': (c) => `Handle ${subject(c)} being any of: ${show(c.after)}.`,
  'response.schema.type.changed': (c) =>
    `Parse ${subject(c)} as ${show(c.after)} instead of ${show(c.before)}, and update your models.`,
  'response.schema.format.removed': (c) =>
    `Don't rely on ${subject(c)} being a ${show(c.before)}; parse it defensively.`,
  'response.schema.format.changed': (c) =>
    `Parse ${subject(c)} as ${show(c.after)} instead of ${show(c.before)}.`,
  'response.schema.nullable.added': (c) => `Handle null for ${subject(c)}.`,
  'response.schema.enum.removed': (c) =>
    `Handle any value for ${subject(c)}, not just the previously listed ones.`,
  'response.schema.enum.values.added': (c) =>
    `Handle ${values(c) || 'the new values'} for ${subject(c)}, and give switch statements or generated enums a fallback for unknown values.`,
  'response.schema.const.changed': (c) => `Expect ${show(c.after)} for ${subject(c)}.`,
  'response.schema.constraint.loosened': (c) =>
    `Make sure your storage and validation accept ${subject(c)} beyond the old ${detail(c, 'constraint', 'size')} limit.`,
  'response.schema.pattern.changed': (c) =>
    `Update any parsing or validation of ${subject(c)} to the new pattern.`,
  'response.schema.property.removed': (c) =>
    `Stop reading ${subject(c)}; remove it from your models or treat it as absent.`,
  'response.schema.property.required.removed': (c) => `Handle ${subject(c)} being missing.`,
  'response.schema.additionalProperties.allowed':
    'Make sure your deserializer ignores unknown fields.',
  'response.schema.oneOf.variants.added': (c) => `Handle the new shape(s) of ${subject(c)}.`,
  'response.schema.anyOf.variants.added': (c) => `Handle the new shape(s) of ${subject(c)}.`,
  'response.schema.not.changed': (c) =>
    `Check that your handling of ${subject(c)} still matches what is returned.`,
  'response.schema.deprecated': (c) => `Stop relying on ${subject(c)} before it is removed.`,
  'response.schema.property.added.optional': (c) => `Optional: ${subject(c)} is now returned.`,
  'response.schema.property.added.required': (c) =>
    `Optional: ${subject(c)} is now always returned.`,
};

/**
 * How the API team could have shipped the change without breaking clients. Only for breaking
 * changes; shown in the migration guide.
 */
const PROVIDER: Record<string, Text> = {
  'operation.removed': 'Deprecate the endpoint first and remove it in a later major version.',
  'operation.security.added':
    'Introduce authentication on a new version of the endpoint, or announce a cut-over date.',
  'operation.security.tightened':
    'Accept both the old and the new credentials during a transition period.',
  'security.scheme.changed':
    'Add the new scheme alongside the old one and remove the old one later.',
  'security.flow.removed': 'Keep the old flow available until clients have moved.',
  'parameter.added.required': 'Make the new parameter optional with a sensible default.',
  'parameter.required.added': 'Keep the parameter optional and apply a default when it is missing.',
  'parameter.style.changed': 'Accept both serialization styles for a while.',
  'request.body.added': 'Make the request body optional.',
  'request.body.required.added': 'Keep the request body optional.',
  'request.mediaType.removed': 'Keep accepting the old content type alongside the new one.',
  'response.status.removed': 'Keep returning the old status code, or version the endpoint.',
  'response.mediaType.removed': 'Keep serving the old format when clients ask for it.',
  'response.header.removed': 'Keep sending the header, at least until clients have moved off it.',
  'request.schema.type.narrowed': 'Keep accepting the old types and convert them on the server.',
  'request.schema.type.changed':
    'Accept both types for a while, or add a new field with the new type.',
  'response.schema.type.widened':
    'Add a new field for the new types instead of widening the existing one.',
  'response.schema.type.changed': 'Add a new field with the new type and deprecate the old one.',
  'request.schema.nullable.removed': 'Keep accepting null and treat it like an absent value.',
  'response.schema.nullable.added':
    'Omit the field instead of returning null, or add a new nullable field.',
  'request.schema.enum.added':
    'Validate against the list but keep accepting other values for a transition period.',
  'request.schema.enum.values.removed':
    'Keep accepting the removed values and map them to new ones.',
  'request.schema.const.changed': 'Accept both the old and the new value.',
  'response.schema.const.changed': 'Add a new field for the new value.',
  'request.schema.constraint.tightened':
    'Enforce the stricter limit only on new data, or announce it with a date.',
  'request.schema.property.added.required':
    'Make the new field optional with a server-side default.',
  'request.schema.property.required.added':
    'Keep the field optional and apply a default when it is missing.',
  'request.schema.additionalProperties.disallowed':
    'Ignore unknown fields instead of rejecting them.',
  'request.schema.oneOf.variants.removed': 'Keep accepting the removed shape and convert it.',
  'request.schema.anyOf.variants.removed': 'Keep accepting the removed shape and convert it.',
  'response.schema.property.removed':
    'Keep returning the field (deprecated) until clients have moved off it.',
  'response.schema.property.required.removed': 'Keep always returning the field.',
  'response.header.required.removed': 'Keep always sending the header.',
};

const FALLBACK: Record<Classification, string> = {
  BREAKING: 'Review this change and update your client before upgrading.',
  POTENTIALLY_BREAKING: 'Review this change and update your client if it is affected.',
  NON_BREAKING: 'No action needed; existing clients keep working.',
  DOCUMENTATION: 'No action needed.',
};

const render = (t: Text, c: DetectedChange) => cap(typeof t === 'function' ? t(c) : t);

export function migrationFor(c: DetectedChange, classification: Classification): string {
  const t = CONSUMER[c.ruleId];
  return t ? render(t, c) : FALLBACK[classification];
}

export function providerAlternativeFor(c: DetectedChange): string | null {
  const t = PROVIDER[c.ruleId];
  return t ? render(t, c) : null;
}

/** Rule ids with a specific consumer migration (for tests). */
export const MIGRATION_RULES = new Set(Object.keys(CONSUMER));
export const PROVIDER_RULES = new Set(Object.keys(PROVIDER));
