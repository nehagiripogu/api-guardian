import SwaggerParser from '@apidevtools/swagger-parser';
import swagger2openapi from 'swagger2openapi';
import { SpecError, type SpecIssue } from '../errors';
import {
  MODEL_VERSION,
  type HttpMethod,
  type NormalizedHeader,
  type NormalizedMediaType,
  type NormalizedOperation,
  type NormalizedParameter,
  type NormalizedRequestBody,
  type NormalizedResponse,
  type NormalizedSecurityScheme,
  type NormalizedSpec,
  type SecurityRequirement,
} from '../types';
import { documentChecksum, isObject, templatePath } from '../util';
import { parseSpecText, type SpecFormat } from './parse';
import { deref } from './refs';
import { normalizeSchema } from './schema';

export { parseSpecText, MAX_SPEC_BYTES, type SpecFormat } from './parse';

const METHODS: HttpMethod[] = ['GET', 'PUT', 'POST', 'DELETE', 'OPTIONS', 'HEAD', 'PATCH', 'TRACE'];

export interface LoadedSpec {
  format: SpecFormat;
  /** Format version of the uploaded document ("2.0", "3.0.3", "3.1.0"). */
  specVersion: string;
  title: string;
  apiVersion: string;
  /** sha256 of the parsed document, independent of formatting. */
  checksum: string;
  normalized: NormalizedSpec;
  /** Non-fatal problems worth showing the uploader. */
  warnings: string[];
}

/**
 * Full pipeline for an uploaded document: parse JSON/YAML → validate against the OpenAPI/Swagger
 * schema → convert Swagger 2.0 to OpenAPI 3 → build the canonical model.
 * Throws SpecError (with per-location issues) when the document is unusable.
 * External $refs are never fetched: uploads must not make the server reach other hosts.
 */
export async function loadSpec(text: string): Promise<LoadedSpec> {
  const { document, format } = parseSpecText(text);
  const specVersion = detectVersion(document);
  await validate(document);

  const warnings: string[] = [];
  let oas3: Record<string, unknown> = document;
  if (specVersion.startsWith('2.')) {
    try {
      const converted = await swagger2openapi.convertObj(structuredClone(document) as never, {
        patch: true,
        warnOnly: true,
      });
      oas3 = converted.openapi as unknown as Record<string, unknown>;
    } catch (e) {
      throw new SpecError('The Swagger 2.0 document could not be converted to OpenAPI 3', [
        { path: '', message: (e as Error).message },
      ]);
    }
  }

  const normalized = normalizeDocument(oas3, specVersion, warnings);
  if (Object.keys(normalized.operations).length === 0)
    warnings.push('The document defines no operations.');
  if (JSON.stringify(normalized).includes('"unresolvedRef"')) {
    warnings.push(
      'Some $refs point to external files or URLs. They were not fetched, so those parts are not compared.',
    );
  }

  return {
    format,
    specVersion,
    title: normalized.title,
    apiVersion: normalized.apiVersion,
    checksum: documentChecksum(document),
    normalized,
    warnings,
  };
}

function detectVersion(doc: Record<string, unknown>): string {
  if (typeof doc.openapi === 'string') {
    if (!/^3\.[01]\.\d+/.test(doc.openapi)) {
      throw new SpecError(
        `OpenAPI ${doc.openapi} is not supported. Use OpenAPI 3.0, 3.1 or Swagger 2.0.`,
      );
    }
    return doc.openapi;
  }
  if (doc.swagger === '2.0') return '2.0';
  if (doc.swagger !== undefined)
    throw new SpecError(`Swagger ${String(doc.swagger)} is not supported. Use Swagger 2.0.`);
  throw new SpecError(
    'This is not an OpenAPI or Swagger document: it has no "openapi" or "swagger" field.',
  );
}

async function validate(document: Record<string, unknown>) {
  try {
    // The parser mutates its input, so give it a copy. `external: false` keeps it off the network and disk.
    await SwaggerParser.validate(structuredClone(document) as never, {
      resolve: { external: false },
      dereference: { circular: 'ignore' },
    });
  } catch (e) {
    throw new SpecError(
      'The document is not a valid OpenAPI/Swagger description',
      validationIssues(e),
    );
  }
}

interface AjvError {
  instancePath?: string;
  message?: string;
  keyword?: string;
  params?: Record<string, unknown>;
}

/** Turns the parser's schema errors into a short, de-duplicated list of path + message. */
function validationIssues(e: unknown): SpecIssue[] {
  const err = e as Error & { details?: AjvError[] };
  if (Array.isArray(err.details) && err.details.length) {
    // `oneOf` alternatives produce noise like "must have required property '$ref'"; drop it when there is anything better.
    const useful = err.details.filter(
      (d) =>
        d.keyword !== 'oneOf' &&
        d.keyword !== 'not' &&
        !(d.keyword === 'required' && d.params?.missingProperty === '$ref'),
    );
    const list = useful.length ? useful : err.details;
    const seen = new Set<string>();
    const perPath = new Map<string, number>();
    const issues: SpecIssue[] = [];
    for (const d of list) {
      const issue = { path: d.instancePath ?? '', message: describeAjv(d) };
      const id = `${issue.path}|${issue.message}`;
      // A failed oneOf reports every alternative's complaints; the first two per location are enough.
      const count = perPath.get(issue.path) ?? 0;
      if (!seen.has(id) && count < 2) {
        perPath.set(issue.path, count + 1);
        seen.add(id);
        issues.push(issue);
      }
    }
    return issues.slice(0, 50);
  }
  const message = err.message.replace(/^Swagger schema validation failed\.\s*/, '');
  return message
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 50)
    .map((line) => ({ path: '', message: line }));
}

function describeAjv(d: AjvError): string {
  if (d.keyword === 'additionalProperties' && d.params?.additionalProperty) {
    return `unexpected property "${String(d.params.additionalProperty)}"`;
  }
  if (d.keyword === 'required' && d.params?.missingProperty) {
    return `missing required property "${String(d.params.missingProperty)}"`;
  }
  return d.message ?? 'is invalid';
}

// ---------------------------------------------------------------------------------------------

/** Builds the canonical model from a (validated) OpenAPI 3.x document. Exported for unit tests. */
export function normalizeDocument(
  doc: Record<string, unknown>,
  specVersion: string,
  warnings: string[] = [],
): NormalizedSpec {
  const info = isObject(doc.info) ? doc.info : {};
  const paths = isObject(doc.paths) ? doc.paths : {};
  const rootSecurity = Array.isArray(doc.security) ? doc.security : [];

  const operations: Record<string, NormalizedOperation> = {};
  for (const path of Object.keys(paths)) {
    const item = deref(doc, paths[path]);
    if (!item) continue;
    const shared = Array.isArray(item.parameters) ? item.parameters : [];
    for (const method of METHODS) {
      const op = item[method.toLowerCase()];
      if (!isObject(op)) continue;
      const operation = normalizeOperation(doc, method, path, op, shared, rootSecurity);
      if (operations[operation.key]) {
        warnings.push(
          `${method} ${path} has the same shape as ${operations[operation.key]!.method} ${operations[operation.key]!.path}; only the last one is compared.`,
        );
      }
      operations[operation.key] = operation;
    }
  }

  const tags = new Set<string>();
  if (Array.isArray(doc.tags))
    for (const t of doc.tags) if (isObject(t) && typeof t.name === 'string') tags.add(t.name);
  for (const op of Object.values(operations)) for (const t of op.tags) tags.add(t);

  return {
    modelVersion: MODEL_VERSION,
    specVersion,
    title: typeof info.title === 'string' ? info.title : 'Untitled API',
    apiVersion: typeof info.version === 'string' ? info.version : String(info.version ?? ''),
    ...(typeof info.description === 'string' && { description: info.description }),
    servers: Array.isArray(doc.servers)
      ? doc.servers.flatMap((s) => (isObject(s) && typeof s.url === 'string' ? [s.url] : []))
      : [],
    securitySchemes: normalizeSecuritySchemes(doc),
    operations: Object.fromEntries(
      Object.entries(operations).sort(([a], [b]) => a.localeCompare(b)),
    ),
    tags: [...tags].sort(),
  };
}

function normalizeOperation(
  doc: Record<string, unknown>,
  method: HttpMethod,
  path: string,
  op: Record<string, unknown>,
  sharedParams: unknown[],
  rootSecurity: unknown[],
): NormalizedOperation {
  // Operation-level parameters override path-level ones with the same in+name.
  const byInName = new Map<string, Record<string, unknown>>();
  for (const raw of [...sharedParams, ...(Array.isArray(op.parameters) ? op.parameters : [])]) {
    const p = deref(doc, raw);
    if (!p || typeof p.name !== 'string' || typeof p.in !== 'string') continue;
    byInName.set(`${p.in}:${p.in === 'header' ? p.name.toLowerCase() : p.name}`, p);
  }

  const pathParamOrder = [...path.matchAll(/\{([^}/]+)\}/g)].map((m) => m[1]);
  const parameters: Record<string, NormalizedParameter> = {};
  for (const [inName, p] of byInName) {
    const param = normalizeParameter(doc, p);
    const position = param.in === 'path' ? pathParamOrder.indexOf(param.name) : -1;
    parameters[position >= 0 ? `path:${position}` : inName] = param;
  }

  const responses: Record<string, NormalizedResponse> = {};
  if (isObject(op.responses)) {
    for (const code of Object.keys(op.responses).sort()) {
      const r = deref(doc, op.responses[code]);
      // `4xx` and `4XX` are the same range.
      if (r) responses[code.toUpperCase()] = normalizeResponse(doc, r);
    }
  }

  const security = Array.isArray(op.security) ? op.security : rootSecurity;

  return {
    key: `${method} ${templatePath(path)}`,
    method,
    path,
    ...(typeof op.operationId === 'string' && { operationId: op.operationId }),
    ...(typeof op.summary === 'string' && { summary: op.summary }),
    ...(typeof op.description === 'string' && { description: op.description }),
    tags: Array.isArray(op.tags) ? op.tags.filter((t): t is string => typeof t === 'string') : [],
    deprecated: op.deprecated === true,
    parameters: Object.fromEntries(
      Object.entries(parameters).sort(([a], [b]) => a.localeCompare(b)),
    ),
    requestBody: normalizeRequestBody(doc, op.requestBody),
    responses,
    security: normalizeSecurity(security),
  };
}

function normalizeParameter(
  doc: Record<string, unknown>,
  p: Record<string, unknown>,
): NormalizedParameter {
  return {
    in: p.in as NormalizedParameter['in'],
    name: p.name as string,
    required: p.in === 'path' ? true : p.required === true,
    deprecated: p.deprecated === true,
    ...(typeof p.description === 'string' && { description: p.description }),
    schema: schemaOf(doc, p),
    ...(typeof p.style === 'string' && { style: p.style }),
    ...(typeof p.explode === 'boolean' && { explode: p.explode }),
  };
}

/** Parameters and headers carry their schema either directly or inside `content`. */
function schemaOf(doc: Record<string, unknown>, holder: Record<string, unknown>) {
  if (holder.schema !== undefined) return normalizeSchema(doc, holder.schema);
  if (isObject(holder.content)) {
    const first = Object.values(holder.content)[0];
    if (isObject(first) && first.schema !== undefined) return normalizeSchema(doc, first.schema);
  }
  return null;
}

function normalizeContent(
  doc: Record<string, unknown>,
  content: unknown,
): Record<string, NormalizedMediaType> {
  const out: Record<string, NormalizedMediaType> = {};
  if (!isObject(content)) return out;
  for (const type of Object.keys(content).sort()) {
    const media = content[type];
    // Media types are case-insensitive; parameters like charset are kept.
    out[type.toLowerCase()] = {
      schema:
        isObject(media) && media.schema !== undefined ? normalizeSchema(doc, media.schema) : null,
    };
  }
  return out;
}

function normalizeRequestBody(
  doc: Record<string, unknown>,
  raw: unknown,
): NormalizedRequestBody | null {
  const body = deref(doc, raw);
  if (!body) return null;
  return {
    required: body.required === true,
    ...(typeof body.description === 'string' && { description: body.description }),
    content: normalizeContent(doc, body.content),
  };
}

function normalizeResponse(
  doc: Record<string, unknown>,
  r: Record<string, unknown>,
): NormalizedResponse {
  const headers: Record<string, NormalizedHeader> = {};
  if (isObject(r.headers)) {
    for (const name of Object.keys(r.headers).sort()) {
      const h = deref(doc, r.headers[name]);
      if (!h) continue;
      headers[name.toLowerCase()] = {
        required: h.required === true,
        deprecated: h.deprecated === true,
        ...(typeof h.description === 'string' && { description: h.description }),
        schema: schemaOf(doc, h),
      };
    }
  }
  return {
    description: typeof r.description === 'string' ? r.description : '',
    content: normalizeContent(doc, r.content),
    headers,
  };
}

function normalizeSecurity(list: unknown[]): SecurityRequirement[] {
  return list.filter(isObject).map((req) =>
    Object.fromEntries(
      Object.keys(req)
        .sort()
        .map((name) => [
          name,
          Array.isArray(req[name]) ? (req[name] as unknown[]).map(String).sort() : [],
        ]),
    ),
  );
}

function normalizeSecuritySchemes(
  doc: Record<string, unknown>,
): Record<string, NormalizedSecurityScheme> {
  const components = isObject(doc.components) ? doc.components : {};
  const schemes = isObject(components.securitySchemes) ? components.securitySchemes : {};
  const out: Record<string, NormalizedSecurityScheme> = {};
  for (const name of Object.keys(schemes).sort()) {
    const s = deref(doc, schemes[name]);
    if (!s || typeof s.type !== 'string') continue;
    const scheme: NormalizedSecurityScheme = { type: s.type };
    for (const key of [
      'scheme',
      'bearerFormat',
      'in',
      'name',
      'openIdConnectUrl',
      'description',
    ] as const) {
      if (typeof s[key] === 'string')
        scheme[key] = key === 'scheme' ? (s[key] as string).toLowerCase() : (s[key] as string);
    }
    if (isObject(s.flows)) {
      scheme.flows = {};
      for (const flow of Object.keys(s.flows).sort()) {
        const f = s.flows[flow];
        scheme.flows[flow] = isObject(f) && isObject(f.scopes) ? Object.keys(f.scopes).sort() : [];
      }
    }
    out[name] = scheme;
  }
  return out;
}
