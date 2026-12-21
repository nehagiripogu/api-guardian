import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';
import { useAuthProviders } from '@/api/auth';
import { ApiError } from '@/api/client';
import { useAuth } from '@/auth/auth-context';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/Field';
import { AuthLayout, Divider, GithubButton } from './AuthLayout';
import { registerSchema, type RegisterValues } from './schemas';

export function RegisterPage() {
  const { register: registerAccount } = useAuth();
  const navigate = useNavigate();
  const providers = useAuthProviders();
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<RegisterValues>({ resolver: zodResolver(registerSchema) });

  const onSubmit = handleSubmit(async ({ name, email, password }) => {
    setFormError(null);
    try {
      await registerAccount(name, email, password);
      navigate('/', { replace: true });
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.status === 409) return setError('email', { message: e.message });
        const fields = e.fieldErrors;
        for (const key of ['name', 'email', 'password'] as const) {
          if (fields[key]?.[0]) setError(key, { message: fields[key][0] });
        }
        if (Object.keys(fields).length === 0) setFormError(e.message);
      } else {
        setFormError('Something went wrong. Please try again.');
      }
    }
  });

  return (
    <AuthLayout
      title="Create your account"
      subtitle="Start tracking how your APIs evolve."
      footer={
        <>
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-brand-600 hover:underline dark:text-brand-400">
            Sign in
          </Link>
        </>
      }
    >
      {providers.data?.github && (
        <>
          <GithubButton />
          <Divider />
        </>
      )}
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {formError && <Alert>{formError}</Alert>}
        <TextField label="Full name" autoComplete="name" error={errors.name?.message} {...register('name')} />
        <TextField label="Email" type="email" autoComplete="email" error={errors.email?.message} {...register('email')} />
        <TextField
          label="Password"
          type="password"
          autoComplete="new-password"
          hint="At least 8 characters, including a letter and a number."
          error={errors.password?.message}
          {...register('password')}
        />
        <TextField
          label="Confirm password"
          type="password"
          autoComplete="new-password"
          error={errors.confirmPassword?.message}
          {...register('confirmPassword')}
        />
        <Button type="submit" className="w-full" loading={isSubmitting}>
          Create account
        </Button>
      </form>
    </AuthLayout>
  );
}
