import { Fragment, useState } from 'react';
import { useAuditActions, useAuditLogs } from '@/api/admin';
import { Alert } from '@/components/ui/Alert';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { Select } from '@/components/ui/Field';
import { Pagination } from '@/components/ui/Pagination';
import { Spinner } from '@/components/ui/Spinner';
import { formatDateTime } from '@/lib/format';

function toneFor(action: string): BadgeTone {
  if (action.includes('failed') || action.includes('reuse')) return 'danger';
  if (action.startsWith('auth.')) return 'info';
  return 'neutral';
}

export function AuditLogPage() {
  const [action, setAction] = useState('');
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<string | null>(null);
  const actions = useAuditActions();
  const { data, isLoading, error } = useAuditLogs({ action: action || undefined, page });

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Audit log</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Security-relevant activity across the platform.</p>
        </div>
        <Select
          aria-label="Filter by action"
          className="w-full sm:w-64"
          value={action}
          onChange={(e) => {
            setAction(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All actions</option>
          {actions.data?.actions.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </Select>
      </div>

      <Card className="overflow-hidden">
        {isLoading ? (
          <div className="p-6">
            <Spinner />
          </div>
        ) : error ? (
          <Alert className="m-4">{error.message}</Alert>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-sm dark:divide-slate-800">
                <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500 dark:bg-slate-900/60 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3">When</th>
                    <th className="px-5 py-3">Action</th>
                    <th className="px-5 py-3">Actor</th>
                    <th className="px-5 py-3">Target</th>
                    <th className="hidden px-5 py-3 xl:table-cell">IP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {data!.data.map((log) => (
                    <Fragment key={log.id}>
                      <tr
                        className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50"
                        onClick={() => setExpanded(expanded === log.id ? null : log.id)}
                        aria-expanded={expanded === log.id}
                      >
                        <td className="whitespace-nowrap px-5 py-3 text-slate-500 dark:text-slate-400">{formatDateTime(log.createdAt)}</td>
                        <td className="px-5 py-3">
                          <Badge tone={toneFor(log.action)}>{log.action}</Badge>
                        </td>
                        <td className="px-5 py-3">{log.actor ? log.actor.email : <span className="text-slate-400">unauthenticated</span>}</td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-500">
                          {log.entityType}
                          {log.entityId ? `:${log.entityId.slice(0, 10)}` : ''}
                        </td>
                        <td className="hidden px-5 py-3 font-mono text-xs text-slate-500 xl:table-cell">{log.ip ?? '—'}</td>
                      </tr>
                      {expanded === log.id && (
                        <tr className="bg-slate-50 dark:bg-slate-900/60">
                          <td colSpan={5} className="px-5 py-3">
                            <pre className="overflow-x-auto font-mono text-xs text-slate-600 dark:text-slate-300">
                              {JSON.stringify({ metadata: log.metadata, userAgent: log.userAgent, entityId: log.entityId }, null, 2)}
                            </pre>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                  {data!.data.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-5 py-10 text-center text-slate-500">
                        No audit events yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <Pagination page={data!.page} pageSize={data!.pageSize} total={data!.total} onPageChange={setPage} />
          </>
        )}
      </Card>
    </div>
  );
}
