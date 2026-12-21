import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { diffSpecs } from '../../src/engine/diff';
import {
  analyzeImpact,
  countMatches,
  dependencyMatches,
  pathMatches,
} from '../../src/engine/impact';
import { loadSpec } from '../../src/engine/normalize';
import { classify } from '../../src/engine/rules';

describe('path patterns', () => {
  it('matches literal paths and path parameters regardless of their names', () => {
    expect(pathMatches('/orders', '/orders')).toBe(true);
    expect(pathMatches('/orders/', '/orders')).toBe(true);
    expect(pathMatches('/orders/{id}', '/orders/{orderId}')).toBe(true);
    expect(pathMatches('/orders/{id}', '/orders')).toBe(false);
    expect(pathMatches('/orders', '/orders/{id}')).toBe(false);
    expect(pathMatches('/orders/{id}', '/orders/search')).toBe(false);
    expect(pathMatches('/Orders', '/orders')).toBe(false);
  });

  it('supports * for one segment and ** for any depth', () => {
    expect(pathMatches('/orders/*', '/orders/{id}')).toBe(true);
    expect(pathMatches('/orders/*', '/orders/search')).toBe(true);
    expect(pathMatches('/orders/*', '/orders/{id}/cancel')).toBe(false);
    expect(pathMatches('/orders/**', '/orders')).toBe(true);
    expect(pathMatches('/orders/**', '/orders/{id}/cancel')).toBe(true);
    expect(pathMatches('/**', '/anything/at/all')).toBe(true);
    expect(pathMatches('/*/{id}', '/users/{userId}')).toBe(true);
  });

  it('matches methods exactly or with *', () => {
    expect(dependencyMatches({ method: 'GET', pathPattern: '/orders' }, 'GET', '/orders')).toBe(
      true,
    );
    expect(dependencyMatches({ method: 'get', pathPattern: '/orders' }, 'GET', '/orders')).toBe(
      true,
    );
    expect(dependencyMatches({ method: 'POST', pathPattern: '/orders' }, 'GET', '/orders')).toBe(
      false,
    );
    expect(dependencyMatches({ method: '*', pathPattern: '/orders' }, 'DELETE', '/orders')).toBe(
      true,
    );
    const ops = [
      { method: 'GET', path: '/orders' },
      { method: 'POST', path: '/orders' },
      { method: 'GET', path: '/orders/{id}' },
    ];
    expect(countMatches({ method: '*', pathPattern: '/orders/**' }, ops)).toBe(3);
    expect(countMatches({ method: 'GET', pathPattern: '/invoices' }, ops)).toBe(0);
  });
});

describe('impact analysis on Orders v1 → v2', () => {
  const load = async (f: string) =>
    (await loadSpec(readFileSync(join(__dirname, '../fixtures/diff', f), 'utf8'))).normalized;

  it('ranks consumers by how badly they are hit and lists what reaches them', async () => {
    const changes = diffSpecs(await load('orders-v1.yaml'), await load('orders-v2.yaml')).map(
      classify,
    );
    const report = analyzeImpact(changes, [
      {
        id: 'c1',
        name: 'Mobile app',
        dependencies: [{ method: 'GET', pathPattern: '/orders/{id}' }],
      },
      { id: 'c2', name: 'Checkout', dependencies: [{ method: 'POST', pathPattern: '/orders/**' }] },
      { id: 'c3', name: 'Status page', dependencies: [{ method: 'GET', pathPattern: '/health' }] },
      { id: 'c4', name: 'Billing', dependencies: [{ method: '*', pathPattern: '/invoices/**' }] },
    ]);

    expect(report.consumersTotal).toBe(4);
    // server.removed is API-wide and potentially breaking, so every consumer hears about it.
    expect(report.unaffected).toEqual([]);
    expect(report.affected.map((a) => [a.name, a.risk, a.maxSeverity])).toEqual([
      ['Checkout', 'BREAKING', 'CRITICAL'],
      ['Mobile app', 'BREAKING', 'CRITICAL'],
      ['Status page', 'BREAKING', 'CRITICAL'],
      ['Billing', 'POTENTIALLY_BREAKING', 'MEDIUM'],
    ]);

    const checkout = report.affected[0]!;
    expect(checkout.endpoints).toEqual(['POST /orders', 'POST /orders/{id}/cancel']);
    const rules = checkout.changeIndexes.map((i) => changes[i]!.ruleId);
    expect(rules).toContain('operation.removed');
    expect(rules).toContain('request.schema.property.added.required');
    expect(rules).toContain('server.removed');
    // Non-breaking changes (the new 422 response) never count.
    expect(rules).not.toContain('response.status.added');

    const billing = report.affected[3]!;
    expect(billing.changeIndexes.map((i) => changes[i]!.ruleId)).toEqual(['server.removed']);
    expect(billing.endpoints).toEqual([]);
  });

  it('reports nobody affected when only safe changes reach them', async () => {
    const changes = diffSpecs(await load('orders-v2.yaml'), await load('orders-v2.yaml')).map(
      classify,
    );
    expect(analyzeImpact(changes, [{ id: 'c1', name: 'A', dependencies: [] }])).toEqual({
      consumersTotal: 1,
      affected: [],
      unaffected: [{ consumerId: 'c1', name: 'A' }],
    });
  });
});
