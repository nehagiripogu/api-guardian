import { Check, ClipboardCopy, Download } from 'lucide-react';
import { useState } from 'react';
import {
  downloadGuideMarkdown,
  fetchGuideMarkdown,
  useMigrationGuide,
  type GuideGroup,
} from '@/api/compare';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Spinner } from '@/components/ui/Spinner';
import { MethodBadge } from '@/features/versions/MethodBadge';
import { SeverityBadge } from './classification';

/** Step-by-step upgrade instructions for client developers, exportable as Markdown. */
export function MigrationGuideView({
  projectId,
  base,
  target,
}: {
  projectId: string;
  base: string;
  target: string;
}) {
  const { data: guide, isLoading, error } = useMigrationGuide(projectId, base, target);
  const [copied, setCopied] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  if (isLoading) return <Spinner label="Preparing migration guide" />;
  if (error) return <Alert>{error.message}</Alert>;
  const g = guide!;

  const copy = async () => {
    setActionError(null);
    try {
      await navigator.clipboard.writeText(await fetchGuideMarkdown(projectId, base, target));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Could not copy the guide');
    }
  };

  const nothingToDo = !g.required.length && !g.review.length && !g.deprecations.length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto text-sm text-slate-600 dark:text-slate-300">
          What client developers need to do to upgrade from <strong>{g.base}</strong> to{' '}
          <strong>{g.target}</strong>.
        </p>
        <Button variant="secondary" size="sm" onClick={() => void copy()}>
          {copied ? (
            <Check className="h-4 w-4" aria-hidden />
          ) : (
            <ClipboardCopy className="h-4 w-4" aria-hidden />
          )}
          {copied ? 'Copied' : 'Copy as Markdown'}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={() =>
            void downloadGuideMarkdown(projectId, g, { base, target }).catch((e: Error) =>
              setActionError(e.message),
            )
          }
        >
          <Download className="h-4 w-4" aria-hidden /> Download .md
        </Button>
      </div>
      {actionError && <Alert>{actionError}</Alert>}

      {nothingToDo && (
        <Card className="p-5 text-sm text-slate-600 dark:text-slate-300">
          No client changes are needed for this upgrade.
        </Card>
      )}
      <Section
        title="Required changes"
        description="Breaking changes: update your client for each of these before upgrading."
        groups={g.required}
        checklist
      />
      <Section
        title="Review"
        description="Potentially breaking: these may affect your client, depending on how it uses the API."
        groups={g.review}
        checklist
      />
      <Section
        title="Deprecations"
        description="Still working, but plan to move off these."
        groups={g.deprecations}
      />

      {g.providerAlternatives.length > 0 && (
        <Card className="p-5">
          <h3 className="font-semibold">For the API team: avoiding these breaks</h3>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            Ways to ship the same change without breaking existing clients.
          </p>
          <ul className="mt-3 space-y-2 text-sm">
            {g.providerAlternatives.map((p, i) => (
              <li key={i}>
                {p.endpoint && <code className="mr-1 text-xs">{p.endpoint}</code>}
                <span className="text-slate-500 dark:text-slate-400">{p.change}.</span>{' '}
                {p.suggestion}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function Section({
  title,
  description,
  groups,
  checklist = false,
}: {
  title: string;
  description: string;
  groups: GuideGroup[];
  checklist?: boolean;
}) {
  if (!groups.length) return null;
  const count = groups.reduce((n, g) => n + g.items.length, 0);
  return (
    <Card className="overflow-hidden">
      <div className="border-b border-slate-200 px-5 py-3 dark:border-slate-800">
        <h3 className="font-semibold">
          {title} <span className="font-normal text-slate-500">({count})</span>
        </h3>
        <p className="text-sm text-slate-500 dark:text-slate-400">{description}</p>
      </div>
      <div className="divide-y divide-slate-200 dark:divide-slate-800">
        {groups.map((group) => (
          <div key={group.endpoint ?? 'api'} className="px-5 py-3">
            <div className="mb-2 flex items-center gap-2 text-sm font-medium">
              {group.endpoint ? (
                <>
                  <MethodBadge method={group.endpoint.split(' ')[0] as never} />
                  <code>{group.endpoint.slice(group.endpoint.indexOf(' ') + 1)}</code>
                </>
              ) : (
                'API-wide'
              )}
            </div>
            <ul className="space-y-2">
              {group.items.map((item, i) => (
                <li key={i} className="flex items-start gap-2 text-sm">
                  {checklist && (
                    <input
                      type="checkbox"
                      className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300"
                      aria-label={`Done: ${item.message}`}
                    />
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <SeverityBadge value={item.severity} />
                      <span className="font-medium">{item.message}</span>
                    </div>
                    <p className="mt-0.5 text-slate-600 dark:text-slate-300">{item.action}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Card>
  );
}
