import type { Classification, Severity } from '@/api/compare';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { CLASSIFICATION_LABEL, SEVERITY_LABEL } from './classification-meta';

const CLASSIFICATION_TONE: Record<Classification, BadgeTone> = {
  BREAKING: 'danger',
  POTENTIALLY_BREAKING: 'warning',
  NON_BREAKING: 'success',
  DOCUMENTATION: 'neutral',
};

const SEVERITY_CLASS: Record<Severity, string> = {
  CRITICAL: 'bg-red-600 text-white dark:bg-red-500',
  HIGH: 'bg-orange-500 text-white dark:bg-orange-500',
  MEDIUM: 'bg-amber-300 text-amber-950 dark:bg-amber-400',
  LOW: 'bg-sky-100 text-sky-800 dark:bg-sky-900 dark:text-sky-200',
  INFO: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
};

export function ClassificationBadge({ value }: { value: Classification }) {
  return <Badge tone={CLASSIFICATION_TONE[value]}>{CLASSIFICATION_LABEL[value]}</Badge>;
}

export function SeverityBadge({ value }: { value: Severity }) {
  return (
    <span
      className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${SEVERITY_CLASS[value]}`}
      title={`Severity: ${SEVERITY_LABEL[value]}`}
    >
      {SEVERITY_LABEL[value]}
    </span>
  );
}
