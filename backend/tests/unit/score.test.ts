import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { diffSpecs } from '../../src/engine/diff';
import { loadSpec } from '../../src/engine/normalize';
import { classify, type Classification, type Severity } from '../../src/engine/rules';
import { pointsFor, scoreChanges } from '../../src/engine/score';

const c = (classification: Classification, severity: Severity) => ({ classification, severity });

describe('compatibility score', () => {
  it('is 100 when nothing changed or only safe changes were made', () => {
    expect(scoreChanges([])).toMatchObject({
      score: 100,
      totalDeduction: 0,
      clamped: false,
      lines: [],
    });
    const safe = scoreChanges([
      c('NON_BREAKING', 'INFO'),
      c('NON_BREAKING', 'LOW'),
      c('DOCUMENTATION', 'INFO'),
    ]);
    expect(safe.score).toBe(100);
    // Safe changes are still listed, at zero points, so the breakdown accounts for every change.
    expect(safe.lines.map((l) => [l.classification, l.severity, l.points])).toEqual([
      ['NON_BREAKING', 'LOW', 0],
      ['NON_BREAKING', 'INFO', 0],
      ['DOCUMENTATION', 'INFO', 0],
    ]);
  });

  it('deducts severity weight × classification factor per change', () => {
    expect(pointsFor(c('BREAKING', 'CRITICAL'))).toBe(30);
    expect(pointsFor(c('BREAKING', 'MEDIUM'))).toBe(10);
    expect(pointsFor(c('POTENTIALLY_BREAKING', 'MEDIUM'))).toBe(4);
    expect(pointsFor(c('POTENTIALLY_BREAKING', 'LOW'))).toBe(1.6);
    expect(pointsFor(c('NON_BREAKING', 'LOW'))).toBe(0);

    const s = scoreChanges([
      c('BREAKING', 'HIGH'),
      c('POTENTIALLY_BREAKING', 'MEDIUM'),
      c('POTENTIALLY_BREAKING', 'MEDIUM'),
      c('POTENTIALLY_BREAKING', 'LOW'),
    ]);
    // 20 + 2 × 4 + 1.6 = 29.6 → 70.4 → 70
    expect(s).toMatchObject({ score: 70, totalDeduction: 29.6, clamped: false });
    expect(s.lines).toEqual([
      { classification: 'BREAKING', severity: 'HIGH', count: 1, pointsEach: 20, points: 20 },
      {
        classification: 'POTENTIALLY_BREAKING',
        severity: 'MEDIUM',
        count: 2,
        pointsEach: 4,
        points: 8,
      },
      {
        classification: 'POTENTIALLY_BREAKING',
        severity: 'LOW',
        count: 1,
        pointsEach: 1.6,
        points: 1.6,
      },
    ]);
  });

  it('never goes below zero and says when it was clamped', () => {
    const s = scoreChanges(Array.from({ length: 5 }, () => c('BREAKING', 'CRITICAL')));
    expect(s).toMatchObject({ score: 0, totalDeduction: 150, clamped: true });
  });

  it('only gets worse as changes are added', () => {
    const all: ReturnType<typeof c>[] = [];
    let previous = 100;
    for (const next of [
      c('NON_BREAKING', 'INFO'),
      c('POTENTIALLY_BREAKING', 'LOW'),
      c('BREAKING', 'MEDIUM'),
      c('BREAKING', 'CRITICAL'),
    ]) {
      all.push(next);
      const { score } = scoreChanges(all);
      expect(score).toBeLessThanOrEqual(previous);
      previous = score;
    }
  });

  it('can be recomputed from the breakdown alone', async () => {
    const load = async (f: string) =>
      (await loadSpec(readFileSync(join(__dirname, '../fixtures/diff', f), 'utf8'))).normalized;
    const s = scoreChanges(
      diffSpecs(await load('orders-v1.yaml'), await load('orders-v2.yaml')).map(classify),
    );
    const sum = s.lines.reduce(
      (t, l) => t + s.weights[l.severity] * s.factors[l.classification] * l.count,
      0,
    );
    expect(Math.round(sum * 10) / 10).toBe(s.totalDeduction);
    expect(s.lines.reduce((t, l) => t + l.count, 0)).toBe(22);
    // 7 critical breaking (210) + 1 medium breaking (10) + 7 medium potentially (28) + 1 low potentially (1.6)
    expect(s).toMatchObject({ totalDeduction: 249.6, score: 0, clamped: true });
  });
});
