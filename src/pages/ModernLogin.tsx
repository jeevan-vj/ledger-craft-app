import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { AlertCircle, Lock, Mail } from 'lucide-react';
import { useAuth } from '@/context/StableAuthContext';
import { useToast } from '@/hooks/use-toast';
import { GoogleSignInSection } from '@/features/auth/GoogleSignInSection';
import ModernAuthLayout, { BRAND_NAME } from '../components/auth/modern/ModernAuthLayout';
import { ModernInput } from '../components/auth/modern/ModernInput';
import { ModernButton } from '../components/auth/modern/ModernButton';

// Sign-in only checks that something was entered. Password rules belong to
// sign-up; enforcing them here would lock out accounts made under older rules.
const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, 'Enter your email address.')
    .email('Enter a valid email address, like name@business.co.nz.'),
  password: z.string().min(1, 'Enter your password.'),
});

type LoginFormValues = z.infer<typeof loginSchema>;

const WRONG_CREDENTIALS = 'That email and password don’t match. Check them and try again.';

// A 401 from the shared API copy reads "Please sign in again.", which makes no
// sense on the sign-in form itself: here it means the credentials were wrong.
function signInFailureCopy(message: string | undefined): string {
  if (!message || message === 'Please sign in again.') return WRONG_CREDENTIALS;
  return message;
}

const ModernLogin = () => {
  const { signIn } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [isLoading, setIsLoading] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    mode: 'onSubmit',
    reValidateMode: 'onChange',
    defaultValues: { email: '', password: '' },
  });

  // Arriving from sign-up: confirm the account and pre-fill the email.
  useEffect(() => {
    const state = location.state as { message?: string; email?: string } | null;
    if (!state?.message) return;
    toast({ title: 'Account created', description: state.message });
    if (state.email) setValue('email', state.email);
    navigate(location.pathname, { replace: true, state: {} });
  }, [location.state, location.pathname, toast, navigate, setValue]);

  const onSubmit = async (values: LoginFormValues) => {
    setIsLoading(true);
    setFormError(null);
    try {
      const { error } = await signIn(values.email, values.password);
      if (error) {
        setFormError(signInFailureCopy(error.message));
        return;
      }
      const from = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname || '/';
      navigate(from, { replace: true });
    } catch {
      setFormError('We couldn’t reach EasyBizInvoice. Check your connection and try again.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <ModernAuthLayout title={`Sign in to ${BRAND_NAME}`} subtitle="Welcome back.">
      <GoogleSignInSection errorPath="/login" />

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
        <ModernInput
          {...register('email')}
          label="Email address"
          type="email"
          icon={Mail}
          placeholder="Enter your email"
          error={errors.email?.message}
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          inputMode="email"
          autoFocus
        />

        <ModernInput
          {...register('password')}
          label="Password"
          type="password"
          icon={Lock}
          placeholder="Enter your password"
          showPasswordToggle
          error={errors.password?.message}
          autoComplete="current-password"
          labelAddon={
            <Link
              to="/forgot-password"
              className="rounded text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Forgot password?
            </Link>
          }
        />

        {formError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl bg-destructive/10 px-3.5 py-3 text-sm text-destructive"
          >
            <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
            <p>{formError}</p>
          </div>
        )}

        <ModernButton type="submit" variant="primary" size="lg" fullWidth loading={isLoading} className="h-12">
          {isLoading ? 'Signing in…' : 'Sign in'}
        </ModernButton>
      </form>

      <p className="text-center text-sm text-muted-foreground">
        New to {BRAND_NAME}?{' '}
        <Link
          to="/signup"
          className="rounded font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Create an account
        </Link>
      </p>
    </ModernAuthLayout>
  );
};

export default ModernLogin;
