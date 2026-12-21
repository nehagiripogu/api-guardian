import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { diffSpecs, type DetectedChange } from '../../src/engine/diff';
import { loadSpec } from '../../src/engine/normalize';
import {
  CLASSIFICATIONS,
  classify,
  KNOWN_RULES,
  SEVERITIES,
  summarizeClassified,
} from '../../src/engine/rules';
import type { NormalizedSpec } from '../../src/engine/types';

const fixtures = join(__dirname, '../fixtures');
const load = async (path: string) =>
  (await loadSpec(readFileSync(join(fixtures, path), 'utf8'))).normalized;

const change = (ruleId: string, extra: Partial<DetectedChange> = {}): DetectedChange => ({
  ruleId,
  operation: { key: 'POST /orders', method: 'POST', path: '/orders' },
  location: '',
  message: 'm',
  ...extra,
});

async function spec(
  paths: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): Promise<NormalizedSpec> {
  return (
    await loadSpec(
      JSON.stringify({ openapi: '3.0.3', info: { title: 'T', version: '1' }, paths, ...extra }),
    )
  ).normalized;
}

describe('rule table', () => {
  it('covers every rule id the diff engine produces for the fixture specs, in both directions', async () => {
    const files = [
      ...readdirSync(join(fixtures, 'diff')).map((f) => `diff/${f}`),
      ...readdirSync(join(fixtures, 'specs')).map((f) => `specs/${f}`),
    ];
    const specs = await Promise.all(files.map(load));
    const seen = new Set<string>();
    for (const a of specs)
      for (const b of specs) if (a !== b) for (const c of diffSpecs(a, b)) seen.add(c.ruleId);

    expect(seen.size).toBeGreaterThan(30);
    expect([...seen].filter((id) => !KNOWN_RULES.has(id))).toEqual([]);
  });

  it('only uses valid classifications and severities, with an explanation for every rule', () => {
    for (const id of KNOWN_RULES) {
      const c = classify(
        change(id, {
          details: {
            status: '200',
            required: true,
            property: 'x',
            values: ['a'],
            in: 'query',
            name: 'q',
            mediaType: 'application/json',
            header: 'X-Rate',
            constraint: 'maxLength',
          },
        }),
      );
      expect(CLASSIFICATIONS).toContain(c.classification);
      expect(SEVERITIES).toContain(c.severity);
      expect(c.explanation.length).toBeGreaterThan(10);
      expect(c.explanation).not.toMatch(/undefined|\[object/);
    }
  });

  it('keeps documentation and non-breaking rules at INFO/LOW and breaking ones at MEDIUM or above', () => {
    for (const id of KNOWN_RULES) {
      for (const details of [{}, { required: true, status: '200', wasDeprecated: true }]) {
        const c = classify(change(id, { details }));
        if (c.classification === 'DOCUMENTATION') expect(c.severity).toBe('INFO');
        if (c.classification === 'NON_BREAKING') expect(['LOW', 'INFO']).toContain(c.severity);
        if (c.classification === 'BREAKING')
          expect(['CRITICAL', 'HIGH', 'MEDIUM']).toContain(c.severity);
      }
    }
  });

  it('never prints undefined when a change carries no details', () => {
    for (const id of KNOWN_RULES)
      expect([id, classify(change(id)).explanation]).not.toEqual([
        id,
        expect.stringMatching(/undefined|\[object/),
      ]);
  });

  it('describes parameters from the location', () => {
    expect(
      classify(change('parameter.added.required', { location: 'parameters["query:customerId"]' }))
        .explanation,
    ).toBe(
      'Requests that don\'t send the query parameter "customerId", which is new and required, will be rejected.',
    );
  });

  it('treats unknown rule ids cautiously', () => {
    expect(classify(change('something.new'))).toMatchObject({
      classification: 'POTENTIALLY_BREAKING',
      severity: 'MEDIUM',
    });
  });
});

describe('classification', () => {
  it('gives the same schema change opposite meanings on the request and response side', () => {
    const pairs: [string, string, string][] = [
      ['schema.property.added.required', 'BREAKING', 'NON_BREAKING'],
      ['schema.enum.values.removed', 'BREAKING', 'NON_BREAKING'],
      ['schema.enum.values.added', 'NON_BREAKING', 'POTENTIALLY_BREAKING'],
      ['schema.type.widened', 'NON_BREAKING', 'BREAKING'],
      ['schema.type.narrowed', 'BREAKING', 'NON_BREAKING'],
      ['schema.nullable.added', 'NON_BREAKING', 'BREAKING'],
      ['schema.property.required.removed', 'NON_BREAKING', 'BREAKING'],
      ['schema.constraint.tightened', 'BREAKING', 'NON_BREAKING'],
    ];
    for (const [id, request, response] of pairs) {
      expect([id, classify(change(`request.${id}`)).classification]).toEqual([id, request]);
      expect([id, classify(change(`response.${id}`)).classification]).toEqual([id, response]);
    }
  });

  it('uses details: deprecation, status codes and required-ness', () => {
    expect(classify(change('operation.removed')).severity).toBe('CRITICAL');
    expect(
      classify(change('operation.removed', { details: { wasDeprecated: true } })).severity,
    ).toBe('HIGH');

    expect(
      classify(change('response.status.removed', { details: { status: '200' } })),
    ).toMatchObject({ classification: 'BREAKING', severity: 'HIGH' });
    expect(
      classify(change('response.status.removed', { details: { status: '404' } })),
    ).toMatchObject({ classification: 'POTENTIALLY_BREAKING', severity: 'LOW' });
    expect(
      classify(change('response.status.added', { details: { status: '202' } })).classification,
    ).toBe('POTENTIALLY_BREAKING');
    expect(
      classify(change('response.status.added', { details: { status: '429' } })).classification,
    ).toBe('NON_BREAKING');

    expect(
      classify(
        change('response.schema.property.removed', { details: { required: true, property: 'id' } }),
      ),
    ).toMatchObject({ classification: 'BREAKING', severity: 'HIGH' });
    expect(
      classify(
        change('response.schema.property.removed', {
          details: { required: false, property: 'coupon' },
        }),
      ),
    ).toMatchObject({ classification: 'POTENTIALLY_BREAKING', severity: 'MEDIUM' });

    expect(
      classify(change('request.body.added', { details: { required: true } })).classification,
    ).toBe('BREAKING');
    expect(
      classify(change('request.body.added', { details: { required: false } })).classification,
    ).toBe('NON_BREAKING');
  });

  it('writes explanations that name the affected field or parameter', () => {
    expect(
      classify(
        change('request.schema.property.added.required', {
          location: 'requestBody.content["application/json"].schema.properties.currency',
          details: { property: 'currency', required: true },
        }),
      ).explanation,
    ).toBe('Requests without the field "currency" in the request body will be rejected.');

    expect(
      classify(
        change('request.schema.enum.values.removed', {
          location: 'parameters["query:status"].schema',
          details: { values: ['paid'] },
        }),
      ).explanation,
    ).toBe('Requests sending "paid" for the query parameter "status" will now be rejected.');

    expect(
      classify(
        change('response.schema.nullable.added', {
          location: 'responses["200"].content["application/json"].schema.properties["first name"]',
        }),
      ).explanation,
    ).toBe(
      'The field "first name" in the 200 response can now be null; clients that don\'t check for null may crash.',
    );
  });
});

describe('Orders API v1 → v2', () => {
  it('classifies the realistic change set', async () => {
    const changes = diffSpecs(
      await load('diff/orders-v1.yaml'),
      await load('diff/orders-v2.yaml'),
    ).map(classify);
    const breakingRules = changes
      .filter((c) => c.classification === 'BREAKING')
      .map((c) => `${c.operation?.key ?? ''} ${c.ruleId} ${c.severity}`);
    expect(breakingRules).toEqual([
      'GET /health operation.security.added CRITICAL',
      'GET /orders parameter.added.required CRITICAL',
      'GET /orders request.schema.constraint.tightened MEDIUM',
      'GET /orders response.schema.type.changed CRITICAL',
      'GET /orders/{} response.schema.type.changed CRITICAL',
      'POST /orders request.schema.property.added.required CRITICAL',
      'POST /orders response.schema.type.changed CRITICAL',
      'POST /orders/{}/cancel operation.removed CRITICAL',
    ]);
    expect(summarizeClassified(changes)).toEqual({
      breaking: 8,
      potentiallyBreaking: 8,
      nonBreaking: 5,
      documentation: 1,
      total: 22,
      maxSeverity: 'CRITICAL',
      bySeverity: { CRITICAL: 7, HIGH: 0, MEDIUM: 8, LOW: 1, INFO: 6 },
    });
  });

  it('summarizes an empty diff', async () => {
    const a = await spec({ '/x': { get: { responses: { '200': { description: 'ok' } } } } });
    expect(summarizeClassified(diffSpecs(a, a).map(classify))).toMatchObject({
      total: 0,
      maxSeverity: null,
      breaking: 0,
    });
  });
});
