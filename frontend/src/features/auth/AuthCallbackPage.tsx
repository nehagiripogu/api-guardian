import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/auth/auth-context';
import { Alert } from '@/components/ui/Alert';
import { Spinner } from '@/components/ui/Spinner';
import { AuthLayout } from './AuthLayout';

/** Landing page after GitHub OAuth: the backend has set the refresh cookie; turn it into a session. */
export function AuthCallbackPage() {
  const [params] = useSearchParams();
  const { restore } = useAuth();
  const navigate = useNavigate();
  const error = params.get('error');
  const [failed, setFailed] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (error || started.current) return;
    started.current = true;
    void restore().then((user) => (user ? navigate('/', { replace: true }) : setFailed(true)));
  }, [error, restore, navigate]);

  return (
    <AuthLayout title="Signing you in" subtitle="Finishing GitHub sign-in…">
      {error || failed ? (
        <div className="space-y-4">
          <Alert>{error ?? 'We could not complete sign-in. Please try again.'}</Alert>
          <Link to="/login" className="block text-center text-sm font-medium text-brand-600 hover:underline dark:text-brand-400">
            Back to sign in
          </Link>
        </div>
      ) : (
        <div className="flex justify-center py-4">
          <Spinner label="Completing sign-in" />
        </div>
      )}
    </AuthLayout>
  );
}
