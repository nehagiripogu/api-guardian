import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Navigate, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { canAct, useDeleteProject, useSetArchived, useUpdateProject } from '@/api/projects';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { TextField } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { TextAreaField } from '@/components/ui/TextArea';
import { useProjectContext } from './project-context';

const detailsSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120),
  description: z.string().trim().max(2000),
});

export function ProjectSettingsPage() {
  const { project } = useProjectContext();
  const navigate = useNavigate();
  const update = useUpdateProject(project.id);
  const setArchived = useSetArchived(project.id);
  const del = useDeleteProject(project.id);
  const [deleting, setDeleting] = useState(false);
  const [confirmName, setConfirmName] = useState('');

  const form = useForm<z.infer<typeof detailsSchema>>({
    resolver: zodResolver(detailsSchema),
    values: { name: project.name, description: project.description ?? '' },
  });

  if (!canAct(project.role, 'MAINTAINER')) return <Navigate to=".." replace />;
  const isOwner = canAct(project.role, 'OWNER');
  const archived = Boolean(project.archivedAt);

  const closeDelete = () => {
    setDeleting(false);
    setConfirmName('');
    del.reset();
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="Project details" description="The URL slug stays the same when you rename a project." />
        <CardBody>
          <form
            noValidate
            className="grid max-w-xl gap-4"
            onSubmit={form.handleSubmit((v) => update.mutate({ name: v.name, description: v.description }))}
          >
            {update.error && <Alert>{update.error.message}</Alert>}
            {update.isSuccess && !form.formState.isDirty && <Alert tone="success">Project updated.</Alert>}
            <fieldset disabled={archived} className="grid gap-4 disabled:opacity-60">
              <TextField label="Name" error={form.formState.errors.name?.message} {...form.register('name')} />
              <TextAreaField label="Description" rows={4} error={form.formState.errors.description?.message} {...form.register('description')} />
            </fieldset>
            <div>
              <Button type="submit" loading={update.isPending} disabled={archived || !form.formState.isDirty}>
                Save changes
              </Button>
            </div>
          </form>
        </CardBody>
      </Card>

      {isOwner && (
        <Card className="border-red-200 dark:border-red-900/60">
          <CardHeader title="Danger zone" />
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="text-sm font-medium">{archived ? 'Restore project' : 'Archive project'}</div>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  {archived
                    ? 'Make the project editable again and show it in the active list.'
                    : 'Make the project read-only and move it to the archived list. You can restore it later.'}
                </p>
                {setArchived.error && <p className="mt-1 text-sm text-red-600">{setArchived.error.message}</p>}
              </div>
              <Button variant="secondary" loading={setArchived.isPending} onClick={() => setArchived.mutate(!archived)}>
                {archived ? 'Restore' : 'Archive'}
              </Button>
            </div>
            <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="text-sm font-medium">Delete project</div>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  Permanently delete this project with all its versions, comparisons and members. This cannot be undone.
                </p>
              </div>
              <Button variant="danger" onClick={() => setDeleting(true)}>
                Delete
              </Button>
            </div>
          </div>
        </Card>
      )}

      <Modal
        open={deleting}
        onClose={closeDelete}
        title="Delete project permanently?"
        description="This removes every version, comparison and member. It cannot be undone."
        footer={
          <>
            <Button variant="secondary" onClick={closeDelete}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={confirmName !== project.name}
              loading={del.isPending}
              onClick={async () => {
                await del.mutateAsync(confirmName);
                navigate('/projects', { replace: true });
              }}
            >
              Delete project
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {del.error && <Alert>{del.error.message}</Alert>}
          <TextField
            label={`Type "${project.name}" to confirm`}
            value={confirmName}
            onChange={(e) => setConfirmName(e.target.value)}
            autoComplete="off"
          />
        </div>
      </Modal>
    </div>
  );
}
