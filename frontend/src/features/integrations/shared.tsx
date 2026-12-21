import { Check, Copy } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';

/** Copies `value`; `label` is the accessible name, `text` the visible one (defaults to the label). */
export function CopyButton({
  value,
  label = 'Copy',
  text = label,
}: {
  value: string;
  label?: string;
  text?: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="secondary"
      size="sm"
      aria-label={copied ? 'Copied' : label}
      onClick={() =>
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        })
      }
    >
      {copied ? (
        <Check className="h-4 w-4" aria-hidden />
      ) : (
        <Copy className="h-4 w-4" aria-hidden />
      )}
      {copied ? 'Copied' : text}
    </Button>
  );
}

/** A read-only value in a monospace box with a copy button. */
export function CopyField({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: ReactNode;
}) {
  return (
    <div>
      <div className="mb-1 text-sm font-medium text-slate-700 dark:text-slate-300">{label}</div>
      <div className="flex items-center gap-2">
        <code
          aria-label={label}
          className="min-w-0 flex-1 truncate rounded-lg bg-slate-100 px-3 py-2 font-mono text-xs text-slate-800 dark:bg-slate-800 dark:text-slate-200"
        >
          {value}
        </code>
        <CopyButton value={value} label={`Copy ${label.toLowerCase()}`} text="Copy" />
      </div>
      {hint && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
}

/** Shown once after creating or rotating a secret: the server never returns it again. */
export function OneTimeSecret({
  label,
  value,
  onDone,
}: {
  label: string;
  value: string;
  onDone: () => void;
}) {
  return (
    <div
      role="status"
      className="space-y-3 rounded-lg bg-amber-50 p-4 text-sm ring-1 ring-inset ring-amber-200 dark:bg-amber-950/40 dark:ring-amber-900"
    >
      <p className="font-medium text-amber-900 dark:text-amber-200">
        Copy this {label.toLowerCase()} now. You won&apos;t be able to see it again.
      </p>
      <CopyField label={label} value={value} />
      <Button size="sm" variant="secondary" onClick={onDone}>
        Done
      </Button>
    </div>
  );
}

export function Checkbox({
  label,
  hint,
  ...props
}: { label: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input
        type="checkbox"
        className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300"
        {...props}
      />
      <span>
        <span className="font-medium">{label}</span>
        {hint && <span className="block text-xs text-slate-500 dark:text-slate-400">{hint}</span>}
      </span>
    </label>
  );
}
