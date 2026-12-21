import type { Classification, Severity } from '@/api/compare';

export const CLASSIFICATIONS: Classification[] = [
  'BREAKING',
  'POTENTIALLY_BREAKING',
  'NON_BREAKING',
  'DOCUMENTATION',
];
export const SEVERITIES: Severity[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO'];

export const CLASSIFICATION_LABEL: Record<Classification, string> = {
  BREAKING: 'Breaking',
  POTENTIALLY_BREAKING: 'Potentially breaking',
  NON_BREAKING: 'Non-breaking',
  DOCUMENTATION: 'Documentation',
};

export const SEVERITY_LABEL: Record<Severity, string> = {
  CRITICAL: 'Critical',
  HIGH: 'High',
  MEDIUM: 'Medium',
  LOW: 'Low',
  INFO: 'Info',
};

/** Lower is worse: sorts breaking/critical first. */
export const rank = (c: { classification: Classification; severity: Severity }) =>
  CLASSIFICATIONS.indexOf(c.classification) * 10 + SEVERITIES.indexOf(c.severity);

export type ScoreBand = { label: string; text: string; bar: string };

/** How risky an upgrade is, judged by its score alone (the verdict says whether anything breaks). */
export function scoreBand(score: number): ScoreBand {
  if (score >= 100)
    return {
      label: 'No impact',
      text: 'text-emerald-600 dark:text-emerald-400',
      bar: 'bg-emerald-500',
    };
  if (score >= 90)
    return {
      label: 'Low risk',
      text: 'text-emerald-600 dark:text-emerald-400',
      bar: 'bg-emerald-500',
    };
  if (score >= 70)
    return {
      label: 'Moderate risk',
      text: 'text-amber-600 dark:text-amber-400',
      bar: 'bg-amber-500',
    };
  if (score >= 40)
    return {
      label: 'High risk',
      text: 'text-orange-600 dark:text-orange-400',
      bar: 'bg-orange-500',
    };
  return { label: 'Severe risk', text: 'text-red-600 dark:text-red-400', bar: 'bg-red-500' };
}
