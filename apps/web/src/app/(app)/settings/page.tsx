'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, CheckCircle2, ImagePlus, Loader2, Trash2 } from 'lucide-react';
import { z } from 'zod';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { useSchoolLogo, useSettings } from '@/lib/settings-context';
import { SchoolLogo } from '@/components/ui/school-logo';

type Notice = { kind: 'success' | 'error'; message: string } | null;

const settingsSchema = z.object({
  schoolName: z.string().trim().min(1, 'School name is required').max(200),
  currency: z
    .string()
    .trim()
    .regex(/^[A-Z]{3}$/, 'Currency must be a 3-letter code, e.g. PKR'),
  dateFormat: z.string().trim().min(1, 'Date format is required').max(20),
  timezone: z.string().trim().min(1, 'Timezone is required').max(60),
  address: z.string().trim().max(500).optional(),
  phone: z.string().trim().max(50).optional(),
  email: z.string().trim().max(200).optional(),
  receiptFooter: z.string().trim().max(500).optional(),
  invoiceDueDays: z.coerce.number().int().min(0, 'Due days cannot be negative'),
  /** Phase 7 — bank details printed on fee receipts. Empty by default. */
  bankName: z.string().trim().max(100).optional(),
  accountTitle: z.string().trim().max(100).optional(),
  bankIban: z.string().trim().max(34).optional(),
});

type SettingsForm = z.infer<typeof settingsSchema>;

const PAKISTAN_PRESET: Pick<SettingsForm, 'currency' | 'dateFormat' | 'timezone'> = {
  currency: 'PKR',
  timezone: 'Asia/Karachi',
  dateFormat: 'DD/MM/YYYY',
};

interface FullSettings {
  schoolName: string;
  currency: string;
  dateFormat: string;
  timezone: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  receiptFooter: string | null;
  invoiceDueDays: number;
  logoFileId: string | null;
  /** Phase 7 — bank details printed on fee receipts. */
  bankName: string | null;
  accountTitle: string | null;
  bankIban: string | null;
}

export default function SettingsPage() {
  const { user } = useAuth();
  const { settings: publicSettings, refreshSettings } = useSettings();
  // Phase 4 — the versioned URL busts a cached 404 after a fresh upload;
  // the old raw settingsLogoUrl() could keep showing the stale failure.
  const logoUrl = useSchoolLogo();
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const [logoBusy, setLogoBusy] = useState(false);
  /** Phase 5 — local preview of the file being uploaded (object URL), so
      the chosen logo shows instantly while the upload runs instead of
      the preview sitting on a stale or broken image. */
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<SettingsForm>({ resolver: zodResolver(settingsSchema) });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const row = (await api.getSettings()) as unknown as FullSettings;
      reset({
        schoolName: row.schoolName,
        currency: row.currency,
        dateFormat: row.dateFormat,
        timezone: row.timezone,
        address: row.address ?? '',
        phone: row.phone ?? '',
        email: row.email ?? '',
        receiptFooter: row.receiptFooter ?? '',
        invoiceDueDays: row.invoiceDueDays,
        bankName: row.bankName ?? '',
        accountTitle: row.accountTitle ?? '',
        bankIban: row.bankIban ?? '',
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load settings.',
      });
    } finally {
      setLoading(false);
    }
  }, [reset]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onSubmit(values: SettingsForm) {
    setNotice(null);
    try {
      await api.updateSettings({
        schoolName: values.schoolName,
        currency: values.currency,
        dateFormat: values.dateFormat,
        timezone: values.timezone,
        address: values.address?.trim() ? values.address.trim() : null,
        phone: values.phone?.trim() ? values.phone.trim() : null,
        email: values.email?.trim() ? values.email.trim() : null,
        receiptFooter: values.receiptFooter?.trim() ? values.receiptFooter.trim() : null,
        invoiceDueDays: values.invoiceDueDays,
        bankName: values.bankName?.trim() ? values.bankName.trim() : null,
        accountTitle: values.accountTitle?.trim() ? values.accountTitle.trim() : null,
        bankIban: values.bankIban?.trim() ? values.bankIban.trim() : null,
      });
      await refreshSettings();
      setNotice({ kind: 'success', message: 'Settings saved. The new school details show everywhere at once.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not save settings.',
      });
    }
  }

  function applyPakistanPreset() {
    setValue('currency', PAKISTAN_PRESET.currency);
    setValue('dateFormat', PAKISTAN_PRESET.dateFormat);
    setValue('timezone', PAKISTAN_PRESET.timezone);
    setNotice({ kind: 'success', message: 'Pakistan preset applied — PKR, Asia/Karachi, DD/MM/YYYY. Save to keep it.' });
  }

  async function handleLogoFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setNotice({ kind: 'error', message: 'Logo is too large (max 2 MB).' });
      return;
    }
    if (file.type !== 'image/jpeg' && file.type !== 'image/png') {
      setNotice({ kind: 'error', message: 'Logo must be a JPG or PNG image.' });
      return;
    }
    // Phase 5 — show the just-chosen file instantly (local object URL)
    // while the upload runs; the server logo takes over on success.
    // The upload itself is bounded by the api-client timeout, so the
    // spinner can never spin forever if the server is unreachable.
    const objectUrl = URL.createObjectURL(file);
    setPreviewUrl(objectUrl);
    setLogoBusy(true);
    setNotice(null);
    try {
      await api.uploadLogo(file);
      await refreshSettings();
      setNotice({ kind: 'success', message: 'Logo uploaded.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not upload the logo.',
      });
    } finally {
      setLogoBusy(false);
      URL.revokeObjectURL(objectUrl);
      setPreviewUrl(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function handleRemoveLogo() {
    setLogoBusy(true);
    setNotice(null);
    try {
      await api.deleteLogo();
      await refreshSettings();
      setNotice({ kind: 'success', message: 'Logo removed.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not remove the logo.',
      });
    } finally {
      setLogoBusy(false);
    }
  }

  if (!canManage) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Not allowed</AlertTitle>
        <AlertDescription>Only Super Admin and Admin can change school settings.</AlertDescription>
      </Alert>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Loading settings…
      </div>
    );
  }

  const hasLogo = publicSettings?.hasLogo ?? false;

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title="School settings"
        description="School name, logo and contact details show on the sidebar, login page, invoices, receipts and print headers. Currency and timezone drive money and dates everywhere."
      />

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'success'}>
          {notice.kind === 'error' ? <AlertTriangle className="size-4" /> : <CheckCircle2 className="size-4" />}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-6" noValidate>
        <Card>
          <CardHeader>
            <CardTitle>School</CardTitle>
            <CardDescription>Name, logo and contact details for the school.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="schoolName">School name</Label>
              <Input id="schoolName" {...register('schoolName')} />
              {errors.schoolName && (
                <p className="text-sm text-destructive" role="alert">{errors.schoolName.message}</p>
              )}
            </div>

            <div className="space-y-2">
              <Label>School logo</Label>
              <div className="flex items-center gap-4">
                {previewUrl ? (
                  <img
                    src={previewUrl}
                    alt="School logo preview"
                    className="size-20 rounded-xl border bg-white object-contain p-1"
                  />
                ) : hasLogo && logoUrl ? (
                  // Phase 5 — the shared SchoolLogo, never a raw <img>:
                  // a failed load shows the GraduationCap mark instead
                  // of a broken-image box (what Mohsin saw), and it
                  // retries whenever the versioned logo URL changes.
                  <SchoolLogo
                    imgClassName="size-20 rounded-xl border bg-white object-contain p-1"
                    fallbackWrapperClassName="flex size-20 items-center justify-center rounded-xl border bg-accent text-accent-foreground"
                    iconClassName="size-8"
                  />
                ) : (
                  <span className="flex size-20 items-center justify-center rounded-xl border bg-muted text-xs text-muted-foreground">
                    No logo yet
                  </span>
                )}
                <div className="space-y-2">
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/jpeg,image/png"
                    className="hidden"
                    aria-label="Choose a logo file"
                    onChange={(e) => void handleLogoFile(e.target.files?.[0])}
                  />
                  <Button type="button" variant="outline" disabled={logoBusy} onClick={() => fileRef.current?.click()}>
                    {logoBusy ? <Loader2 className="size-4 animate-spin" /> : <ImagePlus className="size-4" />}
                    {hasLogo ? 'Change logo' : 'Upload logo'}
                  </Button>
                  {hasLogo && (
                    <Button type="button" variant="ghost" disabled={logoBusy} onClick={() => void handleRemoveLogo()}>
                      <Trash2 className="size-4" /> Remove logo
                    </Button>
                  )}
                  <p className="text-xs text-muted-foreground">JPG or PNG, max 2 MB.</p>
                  {logoBusy && (
                    <p className="text-xs text-muted-foreground" role="status">
                      Uploading… if the server is waking up this can take up to a minute.
                    </p>
                  )}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="address">Address</Label>
              <Input id="address" placeholder="Main Campus Road, Lahore" {...register('address')} />
              {errors.address && (
                <p className="text-sm text-destructive" role="alert">{errors.address.message}</p>
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="phone">Phone</Label>
                <Input id="phone" placeholder="+92 300 000 0000" {...register('phone')} />
                {errors.phone && (
                  <p className="text-sm text-destructive" role="alert">{errors.phone.message}</p>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input id="email" type="email" placeholder="info@school.edu.pk" {...register('email')} />
                {errors.email && (
                  <p className="text-sm text-destructive" role="alert">{errors.email.message}</p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Pakistan localisation</CardTitle>
            <CardDescription>Currency, timezone and date format for the whole app.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-end gap-4">
              <div className="flex-1 space-y-2">
                <Label htmlFor="currency">Currency</Label>
                <Input id="currency" {...register('currency')} />
                {errors.currency && (
                  <p className="text-sm text-destructive" role="alert">{errors.currency.message}</p>
                )}
              </div>
              <div className="flex-1 space-y-2">
                <Label htmlFor="timezone">Timezone</Label>
                <Input id="timezone" {...register('timezone')} />
                {errors.timezone && (
                  <p className="text-sm text-destructive" role="alert">{errors.timezone.message}</p>
                )}
              </div>
              <div className="flex-1 space-y-2">
                <Label htmlFor="dateFormat">Date format</Label>
                <Input id="dateFormat" {...register('dateFormat')} />
                {errors.dateFormat && (
                  <p className="text-sm text-destructive" role="alert">{errors.dateFormat.message}</p>
                )}
              </div>
              <Button type="button" variant="outline" onClick={applyPakistanPreset}>
                Apply Pakistan preset
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Preset: PKR · Asia/Karachi · DD/MM/YYYY. Amounts already recorded are never
              converted — only how they are displayed changes.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Invoicing</CardTitle>
            <CardDescription>Footer text and payment terms on receipts and invoices.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="receiptFooter">Receipt / invoice footer</Label>
              <Input id="receiptFooter" {...register('receiptFooter')} />
              {errors.receiptFooter && (
                <p className="text-sm text-destructive" role="alert">{errors.receiptFooter.message}</p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="invoiceDueDays">Invoice due days</Label>
              <Input id="invoiceDueDays" type="number" min={0} {...register('invoiceDueDays')} />
              {errors.invoiceDueDays && (
                <p className="text-sm text-destructive" role="alert">{errors.invoiceDueDays.message}</p>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Bank details</CardTitle>
            <CardDescription>
              Printed on fee receipts (including the 3-copy receipt) when set. Leave empty
              to hide bank details from receipts.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="bankName">Bank name</Label>
                <Input id="bankName" placeholder="e.g. Standard Chartered Bank" {...register('bankName')} />
                {errors.bankName && (
                  <p className="text-sm text-destructive" role="alert">{errors.bankName.message}</p>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="accountTitle">Account title</Label>
                <Input id="accountTitle" placeholder="Qaid E Azam Model School" {...register('accountTitle')} />
                {errors.accountTitle && (
                  <p className="text-sm text-destructive" role="alert">{errors.accountTitle.message}</p>
                )}
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="bankIban">Bank IBAN</Label>
              <Input id="bankIban" placeholder="PK00XXXX0000000000000000" {...register('bankIban')} />
              {errors.bankIban && (
                <p className="text-sm text-destructive" role="alert">{errors.bankIban.message}</p>
              )}
              <p className="text-xs text-muted-foreground">
                Stored as plain settings for now (at-rest encryption is a planned
                follow-up). Only the school&apos;s own IBAN belongs here.
              </p>
            </div>
          </CardContent>
        </Card>

        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? <Loader2 className="size-4 animate-spin" /> : null} Save settings
        </Button>
      </form>
    </div>
  );
}
