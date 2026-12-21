import type { Classification, ClassifiedChange, Severity } from './rules';
import { CLASSIFICATIONS, SEVERITIES } from './rules';

/** Bump when weights or the formula change, so stored scores can be recomputed. */
export const SCORE_VERSION = '1.0.0';

/**
 * Compatibility score = 100 − Σ (severity weight × classification factor), clamped to 0–100 and rounded.
 *
 * - Severity weight: how many points one change of that severity costs at full weight.
 * - Classification factor: breaking changes cost the full weight, potentially breaking ones a share of
 *   it, and non-breaking or documentation changes cost nothing (they never hurt existing clients).
 *
 * The weights are deliberately simple so anyone can recompute a score by hand from the breakdown.
 */
export const SEVERITY_WEIGHTS: Record<Severity, number> = {
  CRITICAL: 30,
  HIGH: 20,
  MEDIUM: 10,
  LOW: 4,
  INFO: 0,
};

export const CLASSIFICATION_FACTORS: Record<Classification, number> = {
  BREAKING: 1,
  POTENTIALLY_BREAKING: 0.4,
  NON_BREAKING: 0,
  DOCUMENTATION: 0,
};

export interface ScoreLine {
  classification: Classification;
  severity: Severity;
  count: number;
  /** Points deducted per change of this kind. */
  pointsEach: number;
  /** pointsEach × count. */
  points: number;
}

export interface ScoreBreakdown {
  scoreVersion: string;
  score: number;
  /** Sum of all deductions before clamping; can exceed 100. */
  totalDeduction: number;
  /** True when deductions exceeded 100 and the score was clamped to 0. */
  clamped: boolean;
  weights: Record<Severity, number>;
  factors: Record<Classification, number>;
  /** Only kinds of change that occurred, worst first. */
  lines: ScoreLine[];
}

/** Rounded to one decimal so 0.4 × 4 = 1.6 doesn't show up as 1.6000000000000003. */
const round1 = (n: number) => Math.round(n * 10) / 10;

export function pointsFor(change: Pick<ClassifiedChange, 'classification' | 'severity'>): number {
  return round1(SEVERITY_WEIGHTS[change.severity] * CLASSIFICATION_FACTORS[change.classification]);
}

export function scoreChanges(
  changes: Pick<ClassifiedChange, 'classification' | 'severity'>[],
): ScoreBreakdown {
  const lines: ScoreLine[] = [];
  for (const classification of CLASSIFICATIONS) {
    for (const severity of SEVERITIES) {
      const count = changes.filter(
        (c) => c.classification === classification && c.severity === severity,
      ).length;
      if (!count) continue;
      const pointsEach = pointsFor({ classification, severity });
      lines.push({
        classification,
        severity,
        count,
        pointsEach,
        points: round1(pointsEach * count),
      });
    }
  }
  const totalDeduction = round1(lines.reduce((sum, l) => sum + l.points, 0));
  return {
    scoreVersion: SCORE_VERSION,
    score: Math.max(0, Math.round(100 - totalDeduction)),
    totalDeduction,
    clamped: totalDeduction > 100,
    weights: { ...SEVERITY_WEIGHTS },
    factors: { ...CLASSIFICATION_FACTORS },
    lines,
  };
}
