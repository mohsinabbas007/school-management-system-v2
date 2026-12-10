'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, CheckCircle2, Loader2, Lock, ShieldCheck } from 'lucide-react';
import { loginSchema, type LoginInput } from '@sms/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth, isApiError } from '@/lib/auth-context';
import { useSchoolName } from '@/lib/settings-context';
import { SchoolLogo } from '@/components/ui/school-logo';

export default function LoginPage() {
  const { user, loading: authLoading, login } = useAuth();
  const router = useRouter();
  const schoolName = useSchoolName();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Phase 3: after changing your own password in Users you are logged out
  // cleanly and sent here — explain why instead of a bare login form.
  useEffect(() => {
    try {
      if (sessionStorage.getItem('sms-password-changed') === '1') {
        sessionStorage.removeItem('sms-password-changed');
        setNotice('Your password was changed. Please log in again with your new password.');
      }
    } catch {
      // Storage unavailable — plain login form.
    }
  }, []);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({ resolver: zodResolver(loginSchema) });

  useEffect(() => {
    if (!authLoading && user) router.replace('/dashboard');
  }, [user, authLoading, router]);

  async function onSubmit(values: LoginInput) {
    setError(null);
    try {
      const loggedIn = await login(values.email, values.password, values.rememberMe ?? true);
      router.push(loggedIn.mustChangePassword ? '/change-password' : '/dashboard');
    } catch (err) {
      if (isApiError(err) && err.status === 429) {
        setError('Too many login attempts. Please wait 15 minutes and try again.');
      } else if (isApiError(err)) {
        setError(err.message);
      } else {
        setError('Something went wrong. Please try again.');
      }
    }
  }

  if (authLoading) {
    return (
      <Card className="shadow-raised">
        <CardContent className="flex items-center justify-center py-16">
          <Loader2 className="size-6 animate-spin text-muted-foreground" role="status" aria-label="Loading" />
        </CardContent>
      </Card>
    );
  }

  return (
    <>
      {/* Phase 10 — the card carries the brand itself (logo + school name
          + panel label, like the reference), so no separate mobile brand
          row is needed. */}
      <Card className="rounded-2xl shadow-raised">
        <CardHeader className="space-y-1 pb-4 text-center">
          <div className="flex justify-center">
            <SchoolLogo
              imgClassName="mb-2 size-20 rounded-2xl border bg-white object-contain p-1.5 shadow-md"
              fallbackWrapperClassName="mb-2 flex size-20 items-center justify-center rounded-2xl border bg-accent text-accent-foreground shadow-md"
              iconClassName="size-10"
            />
          </div>
          <p className="text-xl font-bold tracking-tight">{schoolName}</p>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-accent">
            School Portal
          </p>
          <CardTitle className="pt-1 text-2xl font-bold tracking-tight">Welcome back</CardTitle>
          <CardDescription>
            Sign in with your school email and password.
          </CardDescription>
        </CardHeader>
        <CardContent>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          {notice && (
            <Alert variant="success">
              <CheckCircle2 className="size-4" />
              <AlertDescription>{notice}</AlertDescription>
            </Alert>
          )}
          {error && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" />
              <AlertTitle>Couldn’t sign you in</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              placeholder="you@school.local"
              className="h-11"
              aria-invalid={Boolean(errors.email)}
              aria-describedby={errors.email ? 'email-error' : undefined}
              {...register('email')}
            />
            {errors.email && (
              <p id="email-error" className="text-sm text-destructive" role="alert">
                {errors.email.message}
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              placeholder="••••••••••"
              className="h-11"
              aria-invalid={Boolean(errors.password)}
              aria-describedby={errors.password ? 'password-error' : undefined}
              {...register('password')}
            />
            {errors.password && (
              <p id="password-error" className="text-sm text-destructive" role="alert">
                {errors.password.message}
              </p>
            )}
          </div>
          {/* Phase 10 — Remember me (checked by default): a persistent
              30-day session. Unchecked, the session ends when the
              browser closes. */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="rememberMe"
                defaultChecked
                className="size-4 shrink-0 accent-primary"
                {...register('rememberMe')}
              />
              <Label htmlFor="rememberMe" className="cursor-pointer font-normal">
                Remember me
              </Label>
            </div>
            <Link href="/forgot-password" className="text-sm font-medium text-accent hover:underline">
              Forgot password?
            </Link>
          </div>
          <Button
            type="submit"
            className="h-11 w-full bg-gradient-to-r from-[#0F2A44] to-[#0E7C7B] text-base font-semibold text-white shadow-md hover:opacity-95"
            disabled={isSubmitting}
          >
            {isSubmitting ? (
              <>
                <Loader2 className="size-4 animate-spin" /> Signing in…
              </>
            ) : (
              <>
                <Lock className="size-4" /> Sign in
              </>
            )}
          </Button>
          <p className="flex items-center justify-center gap-1.5 pt-1 text-center text-xs text-muted-foreground">
            <ShieldCheck className="size-3.5" aria-hidden="true" />
            Secured with role-based access — your role decides what you can see.
          </p>
        </form>
      </CardContent>
    </Card>
    </>
  );
}
