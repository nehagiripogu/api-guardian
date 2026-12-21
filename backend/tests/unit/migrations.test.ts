import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { diffSpecs, type DetectedChange } from '../../src/engine/diff';
import { buildMigrationGuide, guideToMarkdown } from '../../src/engine/guide';
import { loadSpec } from '../../src/engine/normalize';
import { classify, KNOWN_RULES } from '../../src/engine/rules';
import { MIGRATION_RULES, PROVIDER_RULES } from '../../src/engine/rules/migrations';

const load = async (f: string) =>
  (await loadSpec(readFileSync(join(__dirname, '../fixtures/diff', f), 'utf8'))).normalized;

const change = (ruleId: string, extra: Partial<DetectedChange> = {}): DetectedChange => ({
  ruleId,
  operation: { key: 'POST /orders', method: 'POST', path: '/orders' },
  location: '',
  message: 'm',
  ...extra,
});

describe('migration recommendations', () => {
  it('gives every breaking or potentially breaking rule its own advice', () => {
    for (const id of KNOWN_RULES) {
      for (const details of [{}, { required: true, status: '200', wasDeprecated: true }]) {
        const c = classify(change(id, { details }));
        if (c.classification === 'BREAKING' || c.classification === 'POTENTIALLY_BREAKING') {
          expect([id, MIGRATION_RULES.has(id)]).toEqual([id, true]);
        }
        expect(c.migration).toMatch(/^[A-Z]/);
        expect(c.migration).not.toMatch(/undefined|\[object| {2}/);
      }
    }
  });

  it('only suggests provider alternatives for rules that exist', () => {
    expect([...PROVIDER_RULES].filter((id) => !KNOWN_RULES.has(id))).toEqual([]);
    expect([...MIGRATION_RULES].filter((id) => !KNOWN_RULES.has(id))).toEqual([]);
  });

  it('writes concrete advice using the change details', () => {
    expect(
      classify(
        change('request.schema.property.added.required', {
          location: 'requestBody.content["application/json"].schema.properties.currency',
          details: { property: 'currency' },
        }),
      ).migration,
    ).toBe('Include the field "currency" in the request body in every request.');
    expect(
      classify(
        change('response.schema.type.changed', {
          location: 'responses["200"].content["application/json"].schema.properties.total',
          before: 'number',
          after: 'string',
        }),
      ).migration,
    ).toBe(
      'Parse the field "total" in the 200 response as string instead of number, and update your models.',
    );
    expect(classify(change('operation.removed')).migration).toMatch(
      /^Stop calling POST \/orders\./,
    );
    expect(classify(change('api.title.changed', { operation: null })).migration).toBe(
      'No action needed.',
    );
  });
});

describe('migration guide for Orders v1 → v2', () => {
  it('groups required and review items by endpoint and suggests how to avoid the breaks', async () => {
    const changes = diffSpecs(await load('orders-v1.yaml'), await load('orders-v2.yaml')).map(
      classify,
    );
    const guide = buildMigrationGuide({ base: '1.0.0', target: '2.0.0', score: 0, changes });

    expect(guide.verdict).toBe('BREAKING');
    expect(guide.required.map((g) => g.endpoint)).toEqual([
      'GET /health',
      'GET /orders',
      'POST /orders',
      'POST /orders/{id}/cancel', // removed endpoints keep the base version's path
      'GET /orders/{orderId}',
    ]);
    expect(guide.required.flatMap((g) => g.items)).toHaveLength(8);
    expect(guide.review[0]!.endpoint).toBeNull(); // the removed server is API-wide
    expect(guide.review.flatMap((g) => g.items)).toHaveLength(8);
    expect(guide.providerAlternatives).toContainEqual({
      endpoint: 'POST /orders',
      change: 'Required property "currency" added',
      suggestion: 'Make the new field optional with a server-side default.',
    });

    const md = guideToMarkdown(guide);
    expect(md).toMatch(/^# Migration guide: 1\.0\.0 → 2\.0\.0\n/);
    expect(md).toContain('Compatibility score: **0/100**');
    expect(md).toContain('## Required changes');
    expect(md).toContain('### `POST /orders`');
    expect(md).toContain('- [ ] **CRITICAL** · Required property "currency" added');
    expect(md).toContain('## For the API team: avoiding these breaks');
  });

  it('says no changes are needed for a compatible upgrade', async () => {
    const v2 = await load('orders-v2.yaml');
    const guide = buildMigrationGuide({
      base: 'a',
      target: 'b',
      score: 100,
      changes: diffSpecs(v2, v2).map(classify),
    });
    expect(guide.verdict).toBe('COMPATIBLE');
    expect(guideToMarkdown(guide)).toContain('No client changes are needed.');
  });
});
