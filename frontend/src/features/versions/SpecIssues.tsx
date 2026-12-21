import { AlertTriangle } from 'lucide-react';
import type { SpecIssue } from '@/api/versions';

/** Lists parse/validation problems returned by the API (422 INVALID_SPEC). */
export function SpecIssues({ message, issues }: { message: string; issues: SpecIssue[] }) {
  return (
    <div
      role="alert"
      className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm dark:border-red-900/60 dark:bg-red-950/40"
    >
      <div className="flex items-center gap-2 font-medium text-red-800 dark:text-red-300">
        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
        {message}
      </div>
      {issues.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {issues.map((issue, i) => (
            <li key={i} className="text-red-700 dark:text-red-300">
              {issue.line !== undefined && (
                <span className="mr-2 font-mono text-xs text-red-500">
                  line {issue.line}
                  {issue.column !== undefined && `:${issue.column}`}
                </span>
              )}
              {issue.path && (
                <code className="mr-2 rounded bg-red-100 px-1 py-0.5 text-xs dark:bg-red-900/50">
                  {readablePointer(issue.path)}
                </code>
              )}
              {issue.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** `/paths/~1orders/get` → `paths › /orders › get` */
function readablePointer(pointer: string) {
  return pointer
    .split('/')
    .slice(1)
    .map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'))
    .join(' › ');
}
