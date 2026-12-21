import { useSearchParams } from 'react-router-dom';
import { canAct } from '@/api/projects';
import { Alert } from '@/components/ui/Alert';
import { useProjectContext } from '../projects/project-context';
import { ApiKeysSection } from './ApiKeysSection';
import { GithubSection } from './GithubSection';
import { WebhooksSection } from './WebhooksSection';

export function IntegrationsPage() {
  const { project } = useProjectContext();
  const [params, setParams] = useSearchParams();
  const readOnly = !canAct(project.role, 'MAINTAINER') || Boolean(project.archivedAt);
  const manage = canAct(project.role, 'MAINTAINER');
  const github = params.get('github');

  const dismiss = () => {
    params.delete('github');
    params.delete('message');
    setParams(params, { replace: true });
  };

  return (
    <div className="space-y-6">
      {github === 'connected' && (
        <Alert tone="success">
          GitHub authorization saved. Imports now use your GitHub access.{' '}
          <button type="button" className="underline" onClick={dismiss}>
            Dismiss
          </button>
        </Alert>
      )}
      {github === 'error' && (
        <Alert>
          {params.get('message') ?? 'GitHub authorization failed.'}{' '}
          <button type="button" className="underline" onClick={dismiss}>
            Dismiss
          </button>
        </Alert>
      )}
      {project.archivedAt && manage && (
        <Alert>This project is archived. Restore it to change its integrations.</Alert>
      )}
      <GithubSection projectId={project.id} readOnly={readOnly} />
      {manage ? (
        <>
          <WebhooksSection projectId={project.id} readOnly={readOnly} />
          <ApiKeysSection projectId={project.id} readOnly={readOnly} />
        </>
      ) : (
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Webhooks and CI keys are managed by project maintainers.
        </p>
      )}
    </div>
  );
}
