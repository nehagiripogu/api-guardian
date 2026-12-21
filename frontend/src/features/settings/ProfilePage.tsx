import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { authApi } from '@/api/auth';
import { ApiError } from '@/api/client';
import { useAuth } from '@/auth/auth-context';
import { Alert } from '@/components/ui/Alert';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { TextField } from '@/components/ui/Field';
import { passwordSchema } from '../auth/schemas';

const profileSchema = z.object({ name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120) });

const passwordFormSchema = z
  .object({ currentPassword: z.string(), newPassword: passwordSchema, confirmPassword: z.string() })
  .refine((v) => v.newPassword === v.confirmPassword, { message: 'Passwords do not match', path: ['confirmPassword'] });

export function ProfilePage() {
  const { user, setUser, applySession } = useAuth();

  const profileForm = useForm<z.infer<typeof profileSchema>>({
    resolver: zodResolver(profileSchema),
    values: { name: user?.name ?? '' },
  });
  const updateProfile = useMutation({
    mutationFn: authApi.updateProfile,
    onSuccess: ({ user: updated }) => setUser(updated),
  });

  const pwForm = useForm<z.infer<typeof passwordFormSchema>>({
    resolver: zodResolver(passwordFormSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });
  const changePassword = useMutation({
    mutationFn: authApi.changePassword,
    onSuccess: (session) => {
      applySession(session);
      pwForm.reset();
    },
  });

  if (!user) return null;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Profile</h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Manage your account details and password.</p>
      </div>

      <Card>
        <CardHeader title="Account" />
        <CardBody>
          <div className="mb-6 flex items-center gap-4">
            <Avatar name={user.name} src={user.avatarUrl} size={48} />
            <div>
              <div className="font-medium">{user.email}</div>
              <div className="mt-1 flex flex-wrap gap-2">
                <Badge tone={user.role === 'ADMIN' ? 'brand' : 'neutral'}>{user.role === 'ADMIN' ? 'Admin' : 'User'}</Badge>
                {user.githubLogin && <Badge>GitHub: {user.githubLogin}</Badge>}
              </div>
            </div>
          </div>
          <form
            noValidate
            className="flex flex-col gap-4 sm:flex-row sm:items-end"
            onSubmit={profileForm.handleSubmit((v) => updateProfile.mutate(v))}
          >
            <TextField
              className="flex-1"
              label="Display name"
              error={profileForm.formState.errors.name?.message}
              {...profileForm.register('name')}
            />
            <Button type="submit" loading={updateProfile.isPending}>
              Save
            </Button>
          </form>
          {updateProfile.isSuccess && <Alert tone="success" className="mt-4">Profile updated.</Alert>}
          {updateProfile.error && <Alert className="mt-4">{updateProfile.error.message}</Alert>}
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title={user.hasPassword ? 'Change password' : 'Set a password'}
          description={
            user.hasPassword
              ? 'Changing your password signs you out on all other devices.'
              : 'You signed up with GitHub. Set a password to also sign in with email.'
          }
        />
        <CardBody>
          <form
            noValidate
            className="grid gap-4 sm:max-w-sm"
            onSubmit={pwForm.handleSubmit(({ currentPassword, newPassword }) =>
              changePassword.mutate({ currentPassword: currentPassword || undefined, newPassword }),
            )}
          >
            {changePassword.error && (
              <Alert>{changePassword.error instanceof ApiError ? changePassword.error.message : 'Could not change password'}</Alert>
            )}
            {changePassword.isSuccess && <Alert tone="success">Password updated.</Alert>}
            {user.hasPassword && (
              <TextField label="Current password" type="password" autoComplete="current-password" {...pwForm.register('currentPassword')} />
            )}
            <TextField
              label="New password"
              type="password"
              autoComplete="new-password"
              error={pwForm.formState.errors.newPassword?.message}
              {...pwForm.register('newPassword')}
            />
            <TextField
              label="Confirm new password"
              type="password"
              autoComplete="new-password"
              error={pwForm.formState.errors.confirmPassword?.message}
              {...pwForm.register('confirmPassword')}
            />
            <div>
              <Button type="submit" loading={changePassword.isPending}>
                Update password
              </Button>
            </div>
          </form>
        </CardBody>
      </Card>
    </div>
  );
}
