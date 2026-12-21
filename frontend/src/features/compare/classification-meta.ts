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
