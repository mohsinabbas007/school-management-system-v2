'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import { changePasswordSchema, type ChangePasswordInput } from '@sms/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';

export default function ChangePasswordPage() {
  const { user, refreshUser } = useAuth();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ChangePasswordInput>({ resolver: zodResolver(changePasswordSchema) });

  async function onSubmit(values: ChangePasswordInput) {
    setError(null);
    try {
      await api.changePassword(values.currentPassword, values.newPassword);
      setDone(true);
      await refreshUser();
      setTimeout(() => router.push('/dashboard'), 1500);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not change your password.');
    }
  }

  return (
    <div className="mx-auto max-w-lg">
      <Card>
        <CardHeader>
          <CardTitle>Change password</CardTitle>
          <CardDescription>
            {user?.mustChangePassword
              ? 'Your account requires a password change before you continue.'
              : 'Choose a new password. You will stay signed in on this device; all other devices will be signed out.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {done ? (
            <Alert variant="success">
              <CheckCircle2 className="size-4" />
              <AlertTitle>Password changed</AlertTitle>
              <AlertDescription>Taking you to the dashboard…</AlertDescription>
            </Alert>
          ) : (
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
              {error && (
                <Alert variant="destructive">
                  <AlertTriangle className="size-4" />
                  <AlertTitle>Couldn’t change your password</AlertTitle>
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              <div className="space-y-2">
                <Label htmlFor="currentPassword">Current password</Label>
                <Input id="currentPassword" type="password" autoComplete="current-password" {...register('currentPassword')} />
                {errors.currentPassword && (
                  <p className="text-sm text-destructive" role="alert">{errors.currentPassword.message}</p>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="newPassword">New password</Label>
                <Input id="newPassword" type="password" autoComplete="new-password" {...register('newPassword')} />
                {errors.newPassword && (
                  <p className="text-sm text-destructive" role="alert">{errors.newPassword.message}</p>
                )}
                <p className="text-xs text-muted-foreground">
                  At least 10 characters, with upper- and lowercase letters, a number and a special character.
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirmPassword">Confirm new password</Label>
                <Input id="confirmPassword" type="password" autoComplete="new-password" {...register('confirmPassword')} />
                {errors.confirmPassword && (
                  <p className="text-sm text-destructive" role="alert">{errors.confirmPassword.message}</p>
                )}
              </div>
              <Button type="submit" className="w-full" disabled={isSubmitting}>
                {isSubmitting && <Loader2 className="size-4 animate-spin" />} Change password
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
