import { zodResolver } from '@hookform/resolvers/zod';
import { UserPlus } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import { z } from 'zod';
import {
  canAct,
  ROLE_HELP,
  ROLE_LABEL,
  useAddMember,
  useMembers,
  useRemoveMember,
  useUpdateMember,
  type ProjectMember,
  type ProjectRole,
} from '@/api/projects';
import { useAuth } from '@/auth/auth-context';
import { Alert } from '@/components/ui/Alert';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Select, TextField } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { Spinner } from '@/components/ui/Spinner';
import { formatDateTime } from '@/lib/format';
import { useProjectContext } from './project-context';
import { RoleBadge } from './RoleBadge';

const ROLES: ProjectRole[] = ['OWNER', 'MAINTAINER', 'VIEWER'];

const addSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  role: z.enum(['OWNER', 'MAINTAINER', 'VIEWER']),
});

export function ProjectMembersPage() {
  const { project } = useProjectContext();
  const { user } = useAuth();
  const navigate = useNavigate();
  const members = useMembers(project.id);
  const update = useUpdateMember(project.id);
  const remove = useRemoveMember(project.id);
  const [pendingRemoval, setPendingRemoval] = useState<ProjectMember | null>(null);

  const isOwner = canAct(project.role, 'OWNER');
  const writable = !project.archivedAt;
  const mutationError = update.error ?? remove.error;

  const confirmRemoval = async () => {
    if (!pendingRemoval) return;
    const leaving = pendingRemoval.user.id === user?.id;
    await remove.mutateAsync(pendingRemoval.id);
    setPendingRemoval(null);
    if (leaving) navigate('/projects', { replace: true });
  };

  return (
    <div className="space-y-6">
      {isOwner && writable && <AddMemberCard projectId={project.id} />}

      <Card className="overflow-hidden">
        <CardHeader title="Members" description="Owners manage membership. Every member can leave a project." />
        {mutationError && <Alert className="mx-5 mt-4">{mutationError.message}</Alert>}
        {members.isLoading ? (
          <div className="p-5">
            <Spinner />
          </div>
        ) : members.error ? (
          <Alert className="m-5">{members.error.message}</Alert>
        ) : (
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {members.data!.map((m) => {
              const isSelf = m.user.id === user?.id;
              // The API refuses to remove or demote the last owner; don't offer it.
              const isLastOwner = m.role === 'OWNER' && members.data!.filter((x) => x.role === 'OWNER').length === 1;
              return (
                <li key={m.id} className="flex flex-col gap-3 px-5 py-3 sm:flex-row sm:items-center">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <Avatar name={m.user.name} src={m.user.avatarUrl} />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">
                        {m.user.name} {isSelf && <span className="text-xs text-slate-400">(you)</span>}
                      </div>
                      <div className="truncate text-sm text-slate-500 dark:text-slate-400">{m.user.email}</div>
                    </div>
                  </div>
                  <div className="hidden text-xs text-slate-400 lg:block">Added {formatDateTime(m.createdAt)}</div>
                  <div className="flex items-center gap-2">
                    {isOwner && writable ? (
                      <Select
                        aria-label={`Role for ${m.user.name}`}
                        className="w-36"
                        value={m.role}
                        disabled={isLastOwner || (update.isPending && update.variables?.memberId === m.id)}
                        title={isLastOwner ? 'Add another owner before changing this role' : undefined}
                        onChange={(e) => update.mutate({ memberId: m.id, role: e.target.value as ProjectRole })}
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABEL[r]}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <RoleBadge role={m.role} />
                    )}
                    <div className="w-20 text-right">
                      {writable && (isOwner || isSelf) && !isLastOwner && (
                        <Button variant="ghost" size="sm" onClick={() => setPendingRemoval(m)}>
                          {isSelf ? 'Leave' : 'Remove'}
                        </Button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Modal
        open={pendingRemoval !== null}
        onClose={() => setPendingRemoval(null)}
        title={pendingRemoval?.user.id === user?.id ? 'Leave project?' : 'Remove member?'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setPendingRemoval(null)}>
              Cancel
            </Button>
            <Button variant="danger" loading={remove.isPending} onClick={confirmRemoval}>
              {pendingRemoval?.user.id === user?.id ? 'Leave project' : 'Remove'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {pendingRemoval?.user.id === user?.id
            ? `You will lose access to ${project.name} unless an owner adds you again.`
            : `${pendingRemoval?.user.name} will lose access to ${project.name}.`}
        </p>
      </Modal>
    </div>
  );
}

function AddMemberCard({ projectId }: { projectId: string }) {
  const add = useAddMember(projectId);
  const {
    register,
    handleSubmit,
    reset,
    watch,
    setError,
    formState: { errors },
  } = useForm<z.infer<typeof addSchema>>({ resolver: zodResolver(addSchema), defaultValues: { email: '', role: 'VIEWER' } });
  const role = watch('role');

  const onSubmit = handleSubmit(async (values) => {
    try {
      await add.mutateAsync(values);
      reset({ email: '', role: values.role });
    } catch (e) {
      setError('email', { message: (e as Error).message });
    }
  });

  return (
    <Card>
      <CardHeader title="Add a member" description="They need an API Guardian account first." />
      <CardBody>
        <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4 md:flex-row md:items-start">
          <TextField className="flex-1" label="Email" type="email" placeholder="teammate@company.com" error={errors.email?.message} {...register('email')} />
          <div>
            <label htmlFor="member-role" className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300">
              Role
            </label>
            <Select id="member-role" className="w-full md:w-40" {...register('role')}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </Select>
            <p className="mt-1 text-xs text-slate-500 md:w-40 dark:text-slate-400">{ROLE_HELP[role]}</p>
          </div>
          <Button type="submit" className="md:mt-6" loading={add.isPending}>
            <UserPlus className="h-4 w-4" aria-hidden /> Add
          </Button>
        </form>
        {add.isSuccess && <Alert tone="success" className="mt-4">{add.data.member.user.name} was added as {ROLE_LABEL[add.data.member.role]}.</Alert>}
      </CardBody>
    </Card>
  );
}
