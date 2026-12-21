import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { ApiError } from '@/api/client';
import { useCreateProject } from '@/api/projects';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { TextAreaField } from '@/components/ui/TextArea';

const schema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120, 'Name must be at most 120 characters'),
  description: z.string().trim().max(2000, 'Description must be at most 2000 characters').optional(),
});
type Values = z.infer<typeof schema>;

export function CreateProjectDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const create = useCreateProject();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: '', description: '' } });

  const close = () => {
    reset();
    create.reset();
    onClose();
  };

  const onSubmit = handleSubmit(async (values) => {
    const project = await create.mutateAsync({ name: values.name, description: values.description || undefined });
    close();
    navigate(`/projects/${project.id}`);
  });

  return (
    <Modal
      open={open}
      onClose={close}
      title="New project"
      description="A project groups the versions, comparisons and consumers of one API."
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="create-project-form" loading={create.isPending}>
            Create project
          </Button>
        </>
      }
    >
      <form id="create-project-form" noValidate onSubmit={onSubmit} className="space-y-4">
        {create.error && <Alert>{create.error instanceof ApiError ? create.error.message : 'Could not create project'}</Alert>}
        <TextField label="Name" placeholder="e.g. Payments API" error={errors.name?.message} {...register('name')} />
        <TextAreaField
          label="Description"
          placeholder="What does this API do and who uses it? (optional)"
          error={errors.description?.message}
          {...register('description')}
        />
      </form>
    </Modal>
  );
}
