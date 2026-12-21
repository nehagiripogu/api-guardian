import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { diffSpecs, type DetectedChange } from '../../src/engine/diff';
import { loadSpec } from '../../src/engine/normalize';
import type { NormalizedSpec } from '../../src/engine/types';

const fixture = (name: string) => readFileSync(join(__dirname, '../fixtures/diff', name), 'utf8');

/** Builds and normalizes a minimal valid OpenAPI 3.0 document. */
async function spec(
  paths: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): Promise<NormalizedSpec> {
  const doc = { openapi: '3.0.3', info: { title: 'T', version: '1' }, paths, ...extra };
  return (await loadSpec(JSON.stringify(doc))).normalized;
}

const ok = (schema?: unknown) => ({
  '200': {
    description: 'ok',
    ...(schema !== undefined && { content: { 'application/json': { schema } } }),
  },
});
const get = (op: Record<string, unknown> = {}) => ({ get: { responses: ok(), ...op } });

const brief = (changes: DetectedChange[]) =>
  changes.map((c): [string, string, string] => [c.operation?.key ?? '', c.ruleId, c.location]);
const rules = (changes: DetectedChange[]) => changes.map((c) => c.ruleId);

async function diffOf(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
  extraA: Record<string, unknown> = {},
  extraB: Record<string, unknown> = extraA,
) {
  return diffSpecs(await spec(a, extraA), await spec(b, extraB));
}

describe('diffSpecs: realistic before/after', () => {
  it('finds every change between Orders API v1 and v2, in a stable order', async () => {
    const v1 = (await loadSpec(fixture('orders-v1.yaml'))).normalized;
    const v2 = (await loadSpec(fixture('orders-v2.yaml'))).normalized;
    const orderChanges = (op: string, status: string) => {
      const base = `responses["${status}"].content["application/json"].schema`;
      const prefix = op === 'GET /orders' ? `${base}.items` : base; // the list endpoint returns an array of orders
      return [
        [op, 'response.schema.property.removed', `${prefix}.properties.coupon`],
        [op, 'response.schema.enum.values.added', `${prefix}.properties.status`],
        [op, 'response.schema.type.changed', `${prefix}.properties.total`],
      ];
    };

    expect(brief(diffSpecs(v1, v2))).toEqual([
      ['', 'server.added', 'servers'],
      ['', 'server.removed', 'servers'],
      ['DELETE /orders/{}', 'operation.added', ''],
      ['GET /health', 'operation.security.added', 'security'],
      ['GET /orders', 'operation.summary.changed', 'summary'],
      ['GET /orders', 'parameter.added.required', 'parameters["query:customerId"]'],
      ['GET /orders', 'request.schema.constraint.tightened', 'parameters["query:limit"].schema'],
      ['GET /orders', 'request.schema.enum.values.added', 'parameters["query:status"].schema'],
      ...orderChanges('GET /orders', '200'),
      ['GET /orders/{}', 'parameter.renamed', 'parameters["path:0"]'],
      ...orderChanges('GET /orders/{}', '200'),
      ['GET /orders/{}', 'response.status.removed', 'responses["404"]'],
      [
        'POST /orders',
        'request.schema.property.added.required',
        'requestBody.content["application/json"].schema.properties.currency',
      ],
      ...orderChanges('POST /orders', '201'),
      ['POST /orders', 'response.status.added', 'responses["422"]'],
      ['POST /orders/{}/cancel', 'operation.removed', ''],
    ]);
  });

  it('reports nothing for identical specs, regardless of key order', async () => {
    const v1 = (await loadSpec(fixture('orders-v1.yaml'))).normalized;
    // Simulates MySQL's JSON key reordering: same content, different key order.
    const reverseKeys = (v: unknown): unknown =>
      Array.isArray(v)
        ? v.map(reverseKeys)
        : v && typeof v === 'object'
          ? Object.fromEntries(
              Object.entries(v)
                .reverse()
                .map(([k, x]) => [k, reverseKeys(x)]),
            )
          : v;
    const shuffled = reverseKeys(v1) as NormalizedSpec;
    expect(Object.keys(shuffled.operations)[0]).not.toBe(Object.keys(v1.operations)[0]);
    expect(diffSpecs(v1, shuffled)).toEqual([]);
    expect(diffSpecs(v1, v1)).toEqual([]);
  });

  it('carries messages, before/after values and details', async () => {
    const v1 = (await loadSpec(fixture('orders-v1.yaml'))).normalized;
    const v2 = (await loadSpec(fixture('orders-v2.yaml'))).normalized;
    const changes = diffSpecs(v1, v2);
    expect(changes.find((c) => c.ruleId === 'parameter.added.required')).toMatchObject({
      operation: { key: 'GET /orders', method: 'GET', path: '/orders' },
      message: 'New required query parameter "customerId"',
      details: { in: 'query', name: 'customerId', required: true },
    });
    expect(changes.find((c) => c.ruleId === 'request.schema.constraint.tightened')).toMatchObject({
      message: 'maximum changed from 100 to 50',
      before: 100,
      after: 50,
      details: { constraint: 'maximum' },
    });
    expect(changes.find((c) => c.ruleId === 'request.schema.enum.values.added')).toMatchObject({
      message: 'Allowed value added: "refunded"',
      details: { values: ['refunded'] },
    });
    expect(changes.find((c) => c.ruleId === 'operation.removed')).toMatchObject({
      operation: { path: '/orders/{id}/cancel' },
      message: 'Endpoint POST /orders/{id}/cancel was removed',
    });
    // Path is taken from the target version for operations that still exist.
    expect(changes.find((c) => c.ruleId === 'parameter.renamed')).toMatchObject({
      operation: { path: '/orders/{orderId}' },
      before: 'id',
      after: 'orderId',
    });
  });
});

describe('diffSpecs: schemas', () => {
  const body = (schema: unknown) => ({
    '/x': {
      post: { requestBody: { content: { 'application/json': { schema } } }, responses: ok(schema) },
    },
  });

  it('tells request and response sides apart', async () => {
    const changes = await diffOf(
      body({ type: 'object', properties: { a: { type: 'string' } } }),
      body({ type: 'object', properties: { b: { type: 'string' } } }),
    );
    expect(rules(changes).sort()).toEqual([
      'request.schema.property.added.optional',
      'request.schema.property.removed',
      'response.schema.property.added.optional',
      'response.schema.property.removed',
    ]);
  });

  it('detects required changes, nullability and type widening/narrowing', async () => {
    const changes = await diffOf(
      body({
        type: 'object',
        required: ['a'],
        properties: { a: { type: 'integer' }, b: { type: 'number' }, c: { type: 'string' } },
      }),
      body({
        type: 'object',
        required: ['b'],
        properties: {
          a: { type: 'number' },
          b: { type: 'integer' },
          c: { type: 'string', nullable: true },
        },
      }),
    );
    const request = changes.filter((c) => c.ruleId.startsWith('request.'));
    expect(brief(request)).toEqual([
      [
        'POST /x',
        'request.schema.property.required.removed',
        'requestBody.content["application/json"].schema.properties.a',
      ],
      [
        'POST /x',
        'request.schema.type.widened',
        'requestBody.content["application/json"].schema.properties.a',
      ],
      [
        'POST /x',
        'request.schema.property.required.added',
        'requestBody.content["application/json"].schema.properties.b',
      ],
      [
        'POST /x',
        'request.schema.type.narrowed',
        'requestBody.content["application/json"].schema.properties.b',
      ],
      [
        'POST /x',
        'request.schema.nullable.added',
        'requestBody.content["application/json"].schema.properties.c',
      ],
    ]);
  });

  it('detects enum and constraint changes in both directions', async () => {
    const changes = await diffOf(
      body({ type: 'string', enum: ['a', 'b'], minLength: 1, maxLength: 10, pattern: '^x' }),
      body({ type: 'string', enum: ['b', 'c'], minLength: 2, maxLength: 20 }),
    );
    const request = changes.filter((c) => c.ruleId.startsWith('request.'));
    expect(request.map((c) => [c.ruleId, c.message])).toEqual([
      ['request.schema.enum.values.added', 'Allowed value added: "c"'],
      ['request.schema.enum.values.removed', 'Allowed value removed: "a"'],
      ['request.schema.constraint.tightened', 'minLength changed from 1 to 2'],
      ['request.schema.constraint.loosened', 'maxLength changed from 10 to 20'],
      ['request.schema.constraint.loosened', 'The pattern was removed'],
    ]);
  });

  it('ignores readOnly properties in requests and writeOnly properties in responses', async () => {
    const changes = await diffOf(
      body({ type: 'object', properties: {} }),
      body({
        type: 'object',
        required: ['id', 'password'],
        properties: {
          id: { type: 'string', readOnly: true },
          password: { type: 'string', writeOnly: true },
        },
      }),
    );
    expect(brief(changes)).toEqual([
      [
        'POST /x',
        'request.schema.property.added.required',
        'requestBody.content["application/json"].schema.properties.password',
      ],
      [
        'POST /x',
        'response.schema.property.added.required',
        'responses["200"].content["application/json"].schema.properties.id',
      ],
    ]);
  });

  it('stops at unrelated type changes instead of diffing their insides', async () => {
    const changes = await diffOf(
      body({ type: 'object', properties: { a: { type: 'string' } } }),
      body({ type: 'array', items: { type: 'string' } }),
    );
    expect(rules(changes)).toEqual(['request.schema.type.changed', 'response.schema.type.changed']);
  });

  it('compares array items, additionalProperties and oneOf alternatives', async () => {
    const changes = await diffOf(
      body({
        type: 'object',
        properties: {
          tags: { type: 'array', items: { type: 'string' } },
          meta: { type: 'object', additionalProperties: { type: 'string' } },
          pet: { oneOf: [{ type: 'string' }, { type: 'integer' }] },
        },
      }),
      body({
        type: 'object',
        properties: {
          tags: { type: 'array', items: { type: 'string', maxLength: 20 } },
          meta: { type: 'object', additionalProperties: false },
          pet: { oneOf: [{ type: 'string' }] },
        },
      }),
    );
    const response = changes.filter((c) => c.ruleId.startsWith('response.'));
    expect(
      brief(response).map(([, r, l]) => [
        r,
        l.replace('responses["200"].content["application/json"].schema.', ''),
      ]),
    ).toEqual([
      ['response.schema.additionalProperties.disallowed', 'properties.meta.additionalProperties'],
      ['response.schema.oneOf.variants.removed', 'properties.pet.oneOf'],
      ['response.schema.constraint.tightened', 'properties.tags.items'],
    ]);
  });

  it('handles recursive schemas without looping', async () => {
    const components = (extra: Record<string, unknown>) => ({
      components: {
        schemas: {
          Node: {
            type: 'object',
            properties: { next: { $ref: '#/components/schemas/Node' }, ...extra },
          },
        },
      },
    });
    const paths = { '/n': get({ responses: ok({ $ref: '#/components/schemas/Node' }) }) };
    const changes = await diffOf(
      paths,
      paths,
      components({}),
      components({ label: { type: 'string' } }),
    );
    expect(brief(changes)).toEqual([
      [
        'GET /n',
        'response.schema.property.added.optional',
        'responses["200"].content["application/json"].schema.properties.label',
      ],
    ]);
  });
});

describe('diffSpecs: operations', () => {
  it('detects parameter changes', async () => {
    const changes = await diffOf(
      {
        '/p': get({
          parameters: [
            { name: 'q', in: 'query', schema: { type: 'string' } },
            { name: 'X-Trace', in: 'header', required: true, schema: { type: 'string' } },
          ],
        }),
      },
      {
        '/p': get({
          parameters: [
            {
              name: 'q',
              in: 'query',
              required: true,
              deprecated: true,
              schema: { type: 'string' },
            },
            { name: 'page', in: 'query', schema: { type: 'integer' } },
          ],
        }),
      },
    );
    expect(brief(changes)).toEqual([
      ['GET /p', 'parameter.removed', 'parameters["header:x-trace"]'],
      ['GET /p', 'parameter.added.optional', 'parameters["query:page"]'],
      ['GET /p', 'parameter.required.added', 'parameters["query:q"]'],
      ['GET /p', 'parameter.deprecated', 'parameters["query:q"]'],
    ]);
  });

  it('detects request body and media type changes', async () => {
    const op = (requestBody?: unknown) => ({
      '/b': { post: { ...(requestBody !== undefined && { requestBody }), responses: ok() } },
    });
    const json = { 'application/json': { schema: { type: 'object' } } };
    expect(rules(await diffOf(op(), op({ required: true, content: json })))).toEqual([
      'request.body.added',
    ]);
    expect(rules(await diffOf(op({ content: json }), op()))).toEqual(['request.body.removed']);
    expect(
      rules(
        await diffOf(
          op({ content: json }),
          op({ required: true, content: { 'application/xml': { schema: { type: 'object' } } } }),
        ),
      ),
    ).toEqual([
      'request.body.required.added',
      'request.mediaType.removed',
      'request.mediaType.added',
    ]);
  });

  it('detects response status, media type and header changes', async () => {
    const op = (responses: unknown) => ({ '/r': { get: { responses } } });
    const changes = await diffOf(
      op({
        '200': {
          description: 'ok',
          headers: { 'X-Rate-Limit': { schema: { type: 'integer' } } },
          content: { 'application/json': { schema: { type: 'object' } } },
        },
      }),
      op({
        '200': {
          description: 'ok',
          headers: { 'X-Request-Id': { required: true, schema: { type: 'string' } } },
          content: { 'text/csv': { schema: { type: 'string' } } },
        },
        '429': { description: 'slow down' },
      }),
    );
    expect(brief(changes)).toEqual([
      ['GET /r', 'response.mediaType.removed', 'responses["200"].content["application/json"]'],
      ['GET /r', 'response.mediaType.added', 'responses["200"].content["text/csv"]'],
      ['GET /r', 'response.header.removed', 'responses["200"].headers["x-rate-limit"]'],
      ['GET /r', 'response.header.added', 'responses["200"].headers["x-request-id"]'],
      ['GET /r', 'response.status.added', 'responses["429"]'],
    ]);
  });

  it('detects deprecation, operationId and documentation changes', async () => {
    const changes = await diffOf(
      { '/d': get({ operationId: 'old', summary: 'A', tags: ['x'] }) },
      {
        '/d': get({
          operationId: 'new',
          summary: 'B',
          tags: ['y'],
          deprecated: true,
          description: 'Use /e',
        }),
      },
    );
    expect(rules(changes)).toEqual([
      'operation.deprecated',
      'operation.id.changed',
      'operation.summary.changed',
      'operation.description.changed',
      'operation.tags.changed',
    ]);
  });
});

describe('diffSpecs: security', () => {
  const schemes = (extra: Record<string, unknown> = {}) => ({
    components: {
      securitySchemes: {
        key: { type: 'apiKey', in: 'header', name: 'X-Key' },
        oauth: {
          type: 'oauth2',
          flows: {
            clientCredentials: { tokenUrl: 'https://a.test/t', scopes: { read: 'r', write: 'w' } },
          },
        },
        ...extra,
      },
    },
  });
  const secured = (security: unknown) => ({ '/s': get({ security }) });

  it('classifies requirement changes as added, removed, tightened or loosened', async () => {
    const s = schemes();
    expect(rules(await diffOf(secured([]), secured([{ key: [] }]), s))).toEqual([
      'operation.security.added',
    ]);
    expect(rules(await diffOf(secured([{ key: [] }]), secured([]), s))).toEqual([
      'operation.security.removed',
    ]);
    expect(
      rules(
        await diffOf(secured([{ oauth: ['read'] }]), secured([{ oauth: ['read', 'write'] }]), s),
      ),
    ).toEqual(['operation.security.tightened']);
    expect(
      rules(
        await diffOf(
          secured([{ oauth: ['read'] }]),
          secured([{ oauth: ['read'] }, { key: [] }]),
          s,
        ),
      ),
    ).toEqual(['operation.security.loosened']);
    expect(rules(await diffOf(secured([{ key: [] }]), secured([{ oauth: [] }]), s))).toEqual([
      'operation.security.tightened',
    ]);
  });

  it('detects scheme and scope changes API-wide', async () => {
    const changes = await diffOf({ '/s': get() }, { '/s': get() }, schemes(), {
      components: {
        securitySchemes: {
          key: { type: 'apiKey', in: 'query', name: 'key' },
          oauth: {
            type: 'oauth2',
            flows: {
              clientCredentials: {
                tokenUrl: 'https://a.test/t',
                scopes: { read: 'r', admin: 'a' },
              },
            },
          },
          bearer: { type: 'http', scheme: 'bearer' },
        },
      },
    });
    expect(brief(changes)).toEqual([
      ['', 'security.scheme.added', 'components.securitySchemes.bearer'],
      ['', 'security.scheme.changed', 'components.securitySchemes.key'],
      ['', 'security.scope.removed', 'components.securitySchemes.oauth.flows.clientCredentials'],
      ['', 'security.scope.added', 'components.securitySchemes.oauth.flows.clientCredentials'],
    ]);
  });
});
