/**
 * Canonical, version-independent model of an API description.
 * Produced by `normalize/` from OpenAPI 3.0, 3.1 or Swagger 2.0 and consumed by the diff engine.
 * Everything is keyed so that two specs can be compared map-to-map, and every $ref is inlined.
 */

export type HttpMethod = 'GET' | 'PUT' | 'POST' | 'DELETE' | 'OPTIONS' | 'HEAD' | 'PATCH' | 'TRACE';

export interface NormalizedSchema {
  /** JSON types without "null" (nullability is tracked separately), sorted. */
  type?: string[];
  nullable?: boolean;
  format?: string;
  enum?: unknown[];
  const?: unknown;
  properties?: Record<string, NormalizedSchema>;
  /** Sorted list of required property names. */
  required?: string[];
  additionalProperties?: boolean | NormalizedSchema;
  items?: NormalizedSchema;
  oneOf?: NormalizedSchema[];
  anyOf?: NormalizedSchema[];
  not?: NormalizedSchema;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  multipleOf?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minItems?: number;
  maxItems?: number;
  uniqueItems?: boolean;
  default?: unknown;
  description?: string;
  deprecated?: boolean;
  readOnly?: boolean;
  writeOnly?: boolean;
  /** Name of the component schema this node was inlined from (informational). */
  ref?: string;
  /** Set where a recursive reference was cut off; the value is the component name. */
  circular?: string;
  /** A $ref that points outside the document and was deliberately not fetched. */
  unresolvedRef?: string;
}

export interface NormalizedParameter {
  in: 'path' | 'query' | 'header' | 'cookie';
  name: string;
  required: boolean;
  deprecated: boolean;
  description?: string;
  schema: NormalizedSchema | null;
  style?: string;
  explode?: boolean;
}

export interface NormalizedMediaType {
  schema: NormalizedSchema | null;
}

export interface NormalizedRequestBody {
  required: boolean;
  description?: string;
  content: Record<string, NormalizedMediaType>;
}

export interface NormalizedHeader {
  required: boolean;
  deprecated: boolean;
  description?: string;
  schema: NormalizedSchema | null;
}

export interface NormalizedResponse {
  description: string;
  content: Record<string, NormalizedMediaType>;
  /** Keyed by lower-cased header name. */
  headers: Record<string, NormalizedHeader>;
}

/** One alternative of a security requirement: scheme name → sorted scopes. All entries must be satisfied together. */
export type SecurityRequirement = Record<string, string[]>;

export interface NormalizedOperation {
  /** `METHOD /path/{}`: path parameter names are blanked so renaming one doesn't look like a new endpoint. */
  key: string;
  method: HttpMethod;
  /** Path as written in the spec. */
  path: string;
  operationId?: string;
  summary?: string;
  description?: string;
  tags: string[];
  deprecated: boolean;
  /**
   * Keyed `in:name` (header names lower-cased). Path parameters are keyed by position (`path:0`)
   * for the same reason as `key`.
   */
  parameters: Record<string, NormalizedParameter>;
  requestBody: NormalizedRequestBody | null;
  /** Keyed by status code or range (`200`, `4XX`, `default`). */
  responses: Record<string, NormalizedResponse>;
  /** Effective requirements (operation-level, else document-level). Empty = no authentication. */
  security: SecurityRequirement[];
}

export interface NormalizedSecurityScheme {
  type: string;
  scheme?: string;
  bearerFormat?: string;
  in?: string;
  name?: string;
  openIdConnectUrl?: string;
  /** Flow name → sorted scope names. */
  flows?: Record<string, string[]>;
  description?: string;
}

export interface NormalizedSpec {
  /** Bumped when the shape of this model changes, so stored models can be recomputed. */
  modelVersion: number;
  /** Version of the source document format, e.g. "2.0", "3.0.3", "3.1.0". */
  specVersion: string;
  title: string;
  /** `info.version` of the API itself. */
  apiVersion: string;
  description?: string;
  servers: string[];
  securitySchemes: Record<string, NormalizedSecurityScheme>;
  /** Keyed by `NormalizedOperation.key`, sorted. */
  operations: Record<string, NormalizedOperation>;
  tags: string[];
}

export const MODEL_VERSION = 1;
