import { Download } from 'lucide-react';
import { useState } from 'react';
import { downloadReport, type ReportFormat } from '@/api/compare';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';

const FORMATS: { format: ReportFormat; label: string; hint: string }[] = [
  { format: 'pdf', label: 'PDF', hint: 'Summary, score breakdown, impact and every change' },
  { format: 'csv', label: 'CSV', hint: 'One row per change, for spreadsheets' },
  { format: 'json', label: 'JSON', hint: 'Everything, including the migration guide, for tools' },
];

/** Buttons that download the comparison report as PDF, CSV or JSON. */
export function ReportDownloads({
  projectId,
  baseId,
  targetId,
}: {
  projectId: string;
  baseId: string;
  targetId: string;
}) {
  const [busy, setBusy] = useState<ReportFormat | null>(null);
  const [error, setError] = useState<string | null>(null);

  const download = async (format: ReportFormat) => {
    setBusy(format);
    setError(null);
    try {
      await downloadReport(projectId, baseId, targetId, format);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-2">
      <div
        role="group"
        aria-label="Download report"
        className="flex flex-wrap items-center justify-end gap-2"
      >
        <span className="flex items-center gap-1.5 text-sm text-slate-500 dark:text-slate-400">
          <Download className="h-4 w-4" aria-hidden />
          Report
        </span>
        {FORMATS.map((f) => (
          <Button
            key={f.format}
            size="sm"
            variant="secondary"
            title={f.hint}
            aria-label={`Download ${f.label} report`}
            loading={busy === f.format}
            disabled={busy !== null && busy !== f.format}
            onClick={() => void download(f.format)}
          >
            {f.label}
          </Button>
        ))}
      </div>
      {error && <Alert>Could not download the report: {error}</Alert>}
    </div>
  );
}
