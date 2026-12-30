import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SpecError } from '../../src/engine/errors';
import { loadSpec } from '../../src/engine/normalize';
import { documentChecksum } from '../../src/engine/util';

const fixture = (name: string) => readFileSync(join(__dirname, '../fixtures/specs', name), 'utf8');

async function expectSpecError(text: string) {
  try {
    await loadSpec(text);
  } catch (e) {
    expect(e).toBeInstanceOf(SpecError);
    return e as SpecError;
  }
  throw new Error('expected loadSpec to throw');
}

describe('loadSpec: OpenAPI 3.0', () => {
  it('reads metadata and keys operations by method and templated path', async () => {
    const spec = await loadSpec(fixture('petstore-3.0.yaml'));
    expect(spec).toMatchObject({
      format: 'YAML',
      specVersion: '3.0.3',
      title: 'Petstore',
      apiVersion: '1.0.0',
      warnings: [],
    });
    expect(Object.keys(spec.normalized.operations)).toEqual([
      'DELETE /pets/{}',
      'GET /pets',
      'GET /pets/{}',
      'POST /pets',
    ]);
    expect(spec.normalized.servers).toEqual(['https://api.petstore.test/v1']);
    expect(spec.normalized.tags).toEqual(['pets']);
  });

  it('merges path-level parameters, resolves $ref parameters and lower-cases header names', async () => {
    const { normalized } = await loadSpec(fixture('petstore-3.0.yaml'));
    const list = normalized.operations['GET /pets']!;
    expect(Object.keys(list.parameters)).toEqual(['header:x-request-id', 'query:limit']);
    expect(list.parameters['query:limit']).toMatchObject({
      required: false,
      schema: { type: ['integer'], maximum: 100, default: 20 },
    });

    const get = normalized.operations['GET /pets/{}']!;
    // Path params are keyed by position; 3.0 boolean exclusiveMinimum becomes the 3.1 numeric form.
    expect(get.parameters['path:0']).toMatchObject({
      name: 'petId',
      required: true,
      schema: { type: ['integer'], format: 'int64', exclusiveMinimum: 1 },
    });
    expect(get.parameters['path:0']!.schema).not.toHaveProperty('minimum');
  });

  it('inlines component schemas, flattens allOf and stops at recursive references', async () => {
    const { normalized } = await loadSpec(fixture('petstore-3.0.yaml'));
    const pet =
      normalized.operations['GET /pets/{}']!.responses['200']!.content['application/json']!.schema!;
    expect(pet.ref).toBe('Pet');
    expect(pet.type).toEqual(['object']);
    expect(pet.required).toEqual(['id', 'name']);
    expect(Object.keys(pet.properties!)).toEqual(['id', 'name', 'parent', 'status', 'tag']);
    expect(pet.properties!.tag).toEqual({ type: ['string'], nullable: true });
    expect(pet.properties!.status!.enum).toEqual(['available', 'sold']);
    expect(pet.properties!.parent).toEqual({ circular: 'Pet' });
  });

  it('normalizes request bodies, responses, headers and response ranges', async () => {
    const { normalized } = await loadSpec(fixture('petstore-3.0.yaml'));
    const create = normalized.operations['POST /pets']!;
    expect(create.requestBody).toMatchObject({
      required: true,
      content: { 'application/json': { schema: { ref: 'NewPet' } } },
    });

    const list = normalized.operations['GET /pets']!;
    expect(Object.keys(list.responses)).toEqual(['200', 'DEFAULT']);
    expect(list.responses['200']!.headers['x-total-count']).toMatchObject({
      required: false,
      schema: { type: ['integer'] },
    });
    expect(list.responses['200']!.content['application/json']!.schema).toMatchObject({
      type: ['array'],
      items: { ref: 'Pet' },
    });
    expect(Object.keys(normalized.operations['GET /pets/{}']!.responses)).toEqual(['200', '4XX']);
  });

  it('computes effective security per operation', async () => {
    const { normalized } = await loadSpec(fixture('petstore-3.0.yaml'));
    expect(normalized.operations['GET /pets']!.security).toEqual([{ bearerAuth: [] }]);
    expect(normalized.operations['GET /pets/{}']!.security).toEqual([]);
    expect(normalized.operations['DELETE /pets/{}']).toMatchObject({
      deprecated: true,
      security: [{ oauth: ['pets:admin', 'pets:write'] }],
    });
    expect(normalized.securitySchemes).toEqual({
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      oauth: { type: 'oauth2', flows: { clientCredentials: ['pets:admin', 'pets:write'] } },
    });
  });
});

describe('loadSpec: other versions', () => {
  it('converts Swagger 2.0 to the same canonical shape', async () => {
    const spec = await loadSpec(fixture('petstore-2.0.json'));
    expect(spec).toMatchObject({
      format: 'JSON',
      specVersion: '2.0',
      title: 'Petstore (Swagger 2)',
      apiVersion: '0.9',
    });
    const op = spec.normalized.operations['GET /pets/{}']!;
    expect(op.parameters['query:fields']!.schema).toEqual({
      type: ['array'],
      items: { type: ['string'] },
    });
    expect(op.responses['200']!.content['application/json']!.schema).toMatchObject({
      ref: 'Pet',
      required: ['id'],
    });
    expect(op.security).toEqual([{ apiKey: [] }]);
    expect(spec.normalized.securitySchemes.apiKey).toEqual({
      type: 'apiKey',
      in: 'header',
      name: 'X-API-Key',
    });
    expect(spec.normalized.servers).toEqual(['https://api.petstore.test/v1']);
  });

  it('handles OpenAPI 3.1 null types and leaves external refs unfetched', async () => {
    const spec = await loadSpec(fixture('users-3.1.yaml'));
    expect(spec.specVersion).toBe('3.1.0');
    const schema =
      spec.normalized.operations['GET /users/{}']!.responses['200']!.content['application/json']!
        .schema!;
    expect(schema.properties!.nickname).toEqual({ type: ['string'], nullable: true });
    expect(schema.properties!.age).toEqual({ type: ['integer'], exclusiveMinimum: 0 });
    expect(schema.properties!.avatar).toEqual({
      unresolvedRef: 'https://schemas.example.invalid/avatar.json',
    });
    expect(spec.warnings).toEqual([expect.stringContaining('external files or URLs')]);
  });
});

describe('loadSpec: errors', () => {
  it('reports JSON syntax errors with a line number', async () => {
    const err = await expectSpecError('{\n  "openapi": "3.0.0",\n  "info": {,\n}');
    expect(err.message).toBe('The document is not valid JSON');
    expect(err.issues[0]!.line).toBe(3);
  });

  it('reports YAML syntax errors with a line number', async () => {
    const err = await expectSpecError('openapi: 3.0.0\ninfo:\n  title: x\n   version: 1\n');
    expect(err.message).toBe('The document is not valid YAML');
    expect(err.issues[0]!.line).toBe(4);
  });

  it('rejects documents that are not OpenAPI', async () => {
    expect((await expectSpecError('{"name": "package.json"}')).message).toMatch(
      /no "openapi" or "swagger" field/,
    );
    expect(
      (await expectSpecError('openapi: 4.0.0\ninfo: {title: x, version: "1"}\npaths: {}')).message,
    ).toMatch(/4\.0\.0 is not supported/);
    expect((await expectSpecError('   ')).message).toBe('The document is empty');
    // Size is checked before parsing, so a huge upload never reaches the YAML parser.
    expect((await expectSpecError('a'.repeat(5 * 1024 * 1024 + 1))).message).toBe(
      'The document is larger than 5 MB',
    );
  });

  it('lists schema validation problems by location', async () => {
    const err = await expectSpecError(
      JSON.stringify({
        openapi: '3.0.3',
        info: { title: 't' },
        paths: { '/a': { get: { responses: { '200': {} } } } },
      }),
    );
    expect(err.message).toMatch(/not a valid OpenAPI/);
    expect(err.issues).toEqual(
      expect.arrayContaining([
        { path: '/info', message: 'missing required property "version"' },
        {
          path: '/paths/~1a/get/responses/200',
          message: 'missing required property "description"',
        },
      ]),
    );
    expect(err.issues.some((i) => i.message.includes('$ref'))).toBe(false);
  });
});

describe('documentChecksum', () => {
  it('ignores key order and formatting', () => {
    expect(documentChecksum({ a: 1, b: { c: [1, 2] } })).toBe(
      documentChecksum({ b: { c: [1, 2] }, a: 1 }),
    );
    expect(documentChecksum({ a: 1 })).not.toBe(documentChecksum({ a: 2 }));
  });
});
