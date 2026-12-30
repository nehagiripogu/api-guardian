import { describe, expect, it } from 'vitest';
import { diffSpecs } from '../../src/engine/diff';
import { loadSpec } from '../../src/engine/normalize';
import { classify } from '../../src/engine/rules';

/**
 * Schema rules checked end to end (load → diff → classify) on the same schema used as request body
 * and as response body, because each change means opposite things on the two sides.
 */
const spec = (schema: object, components: object = {}) =>
  JSON.stringify({
    openapi: '3.1.0',
    info: { title: 't', version: '1' },
    paths: {
      '/x': {
        post: {
          requestBody: { required: true, content: { 'application/json': { schema } } },
          responses: { '200': { description: 'ok', content: { 'application/json': { schema } } } },
        },
      },
    },
    components: { schemas: components },
  });

async function outcomes(
  before: object,
  after: object,
  componentsBefore?: object,
  componentsAfter?: object,
) {
  const a = await loadSpec(spec(before, componentsBefore));
  const b = await loadSpec(spec(after, componentsAfter));
  return diffSpecs(a.normalized, b.normalized)
    .map(classify)
    .map(
      (c) =>
        `${c.ruleId} ${c.classification}/${c.severity} @${c.location.replace(/^.*\.schema/, '')}`,
    );
}

const str = { type: 'string' };
const arr = { type: 'array', items: str };
const node = (name: string) => ({
  [name]: { type: 'object', properties: { next: { $ref: `#/components/schemas/${name}` } } },
});

const cases: [string, object, object, string[]][] = [
  [
    'format added',
    str,
    { ...str, format: 'email' },
    [
      'request.schema.format.added POTENTIALLY_BREAKING/MEDIUM @',
      'response.schema.format.added NON_BREAKING/INFO @',
    ],
  ],
  [
    'format removed',
    { ...str, format: 'email' },
    str,
    [
      'request.schema.format.removed NON_BREAKING/INFO @',
      'response.schema.format.removed POTENTIALLY_BREAKING/MEDIUM @',
    ],
  ],
  [
    'format changed',
    { ...str, format: 'email' },
    { ...str, format: 'uri' },
    [
      'request.schema.format.changed POTENTIALLY_BREAKING/MEDIUM @',
      'response.schema.format.changed POTENTIALLY_BREAKING/MEDIUM @',
    ],
  ],
  [
    'const changed',
    { const: 'a' },
    { const: 'b' },
    [
      'request.schema.const.changed BREAKING/HIGH @',
      'response.schema.const.changed BREAKING/HIGH @',
    ],
  ],
  [
    'multipleOf added',
    { type: 'number' },
    { type: 'number', multipleOf: 5 },
    [
      'request.schema.constraint.tightened BREAKING/MEDIUM @',
      'response.schema.constraint.tightened NON_BREAKING/INFO @',
    ],
  ],
  [
    'multipleOf removed',
    { type: 'number', multipleOf: 5 },
    { type: 'number' },
    [
      'request.schema.constraint.loosened NON_BREAKING/INFO @',
      'response.schema.constraint.loosened POTENTIALLY_BREAKING/LOW @',
    ],
  ],
  [
    'pattern added',
    str,
    { ...str, pattern: '^a' },
    [
      'request.schema.constraint.tightened BREAKING/MEDIUM @',
      'response.schema.constraint.tightened NON_BREAKING/INFO @',
    ],
  ],
  [
    'pattern removed',
    { ...str, pattern: '^a' },
    str,
    [
      'request.schema.constraint.loosened NON_BREAKING/INFO @',
      'response.schema.constraint.loosened POTENTIALLY_BREAKING/LOW @',
    ],
  ],
  [
    'pattern changed',
    { ...str, pattern: '^a' },
    { ...str, pattern: '^b' },
    [
      'request.schema.pattern.changed POTENTIALLY_BREAKING/MEDIUM @',
      'response.schema.pattern.changed POTENTIALLY_BREAKING/LOW @',
    ],
  ],
  [
    'uniqueItems required',
    arr,
    { ...arr, uniqueItems: true },
    [
      'request.schema.constraint.tightened BREAKING/MEDIUM @',
      'response.schema.constraint.tightened NON_BREAKING/INFO @',
    ],
  ],
  [
    'uniqueItems dropped',
    { ...arr, uniqueItems: true },
    arr,
    [
      'request.schema.constraint.loosened NON_BREAKING/INFO @',
      'response.schema.constraint.loosened POTENTIALLY_BREAKING/LOW @',
    ],
  ],
  [
    'default changed',
    { type: 'integer', default: 10 },
    { type: 'integer', default: 20 },
    [
      'request.schema.default.changed POTENTIALLY_BREAKING/MEDIUM @',
      'response.schema.default.changed DOCUMENTATION/INFO @',
    ],
  ],
  [
    'map value type',
    { type: 'object', additionalProperties: str },
    { type: 'object', additionalProperties: { type: 'integer' } },
    [
      'request.schema.type.changed BREAKING/CRITICAL @.additionalProperties',
      'response.schema.type.changed BREAKING/CRITICAL @.additionalProperties',
    ],
  ],
  [
    'oneOf variant added',
    { oneOf: [str] },
    { oneOf: [str, { type: 'integer' }] },
    [
      'request.schema.oneOf.variants.added NON_BREAKING/INFO @.oneOf',
      'response.schema.oneOf.variants.added POTENTIALLY_BREAKING/MEDIUM @.oneOf',
    ],
  ],
  [
    'oneOf variant removed',
    { oneOf: [str, { type: 'integer' }] },
    { oneOf: [str] },
    [
      'request.schema.oneOf.variants.removed BREAKING/HIGH @.oneOf',
      'response.schema.oneOf.variants.removed NON_BREAKING/INFO @.oneOf',
    ],
  ],
  [
    'inside an anyOf variant',
    { anyOf: [{ ...str, maxLength: 5 }] },
    { anyOf: [{ ...str, maxLength: 3 }] },
    [
      'request.schema.constraint.tightened BREAKING/MEDIUM @.anyOf["0"]',
      'response.schema.constraint.tightened NON_BREAKING/INFO @.anyOf["0"]',
    ],
  ],
  [
    'not changed',
    { not: str },
    { not: { type: 'integer' } },
    [
      'request.schema.not.changed POTENTIALLY_BREAKING/LOW @.not',
      'response.schema.not.changed POTENTIALLY_BREAKING/LOW @.not',
    ],
  ],
  [
    'unchanged',
    { ...arr, uniqueItems: true, default: [] },
    { ...arr, uniqueItems: true, default: [] },
    [],
  ],
];

describe('schema rules on both sides', () => {
  it.each(cases)('%s', async (_name, before, after, expected) => {
    expect(await outcomes(before, after)).toEqual(expected);
  });

  it('compares recursive schemas by component name instead of looping', async () => {
    const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
    expect(await outcomes(ref('Node'), ref('Tree'), node('Node'), node('Tree'))).toEqual([
      'request.schema.ref.changed POTENTIALLY_BREAKING/MEDIUM @.properties.next',
      'response.schema.ref.changed POTENTIALLY_BREAKING/MEDIUM @.properties.next',
    ]);
    // Same recursive component on both sides: nothing to report.
    expect(await outcomes(ref('Node'), ref('Node'), node('Node'), node('Node'))).toEqual([]);
  });

  it('reports a body schema that appears or disappears', async () => {
    const withBody = (schema?: object) =>
      JSON.stringify({
        openapi: '3.1.0',
        info: { title: 't', version: '1' },
        paths: {
          '/x': {
            get: {
              responses: {
                '200': {
                  description: 'ok',
                  content: { 'application/json': schema ? { schema } : {} },
                },
              },
            },
          },
        },
      });
    const run = async (a?: object, b?: object) =>
      diffSpecs((await loadSpec(withBody(a))).normalized, (await loadSpec(withBody(b))).normalized)
        .map(classify)
        .map((c) => `${c.ruleId} ${c.classification}`);
    expect(await run(undefined, str)).toEqual(['response.schema.added NON_BREAKING']);
    expect(await run(str, undefined)).toEqual(['response.schema.removed POTENTIALLY_BREAKING']);
  });
});
