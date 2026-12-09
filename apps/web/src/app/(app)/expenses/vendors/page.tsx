'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, Loader2, Plus, Trash2 } from 'lucide-react';
import { formatMoney, type PublicVendor } from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiClientError } from '@/lib/api-client';
import { useSettings } from '@/lib/settings-context';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

export default function VendorsPage() {
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';

  const [vendors, setVendors] = useState<PublicVendor[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const [name, setName] = useState('');
  const [contact, setContact] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setVendors(await api.listVendors());
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load vendors.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate() {
    if (!name.trim()) {
      setNotice({ kind: 'error', message: 'Enter a vendor name.' });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const created = await api.createVendor({
        name: name.trim(),
        contact: contact.trim() || undefined,
        phone: phone.trim() || undefined,
        email: email.trim() || undefined,
      });
      setVendors((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
      setName('');
      setContact('');
      setPhone('');
      setEmail('');
      setNotice({ kind: 'success', message: `Vendor "${created.name}" created.` });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not create the vendor.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleDeactivate(id: string, vendorName: string) {
    setNotice(null);
    try {
      const updated = await api.deleteVendor(id);
      setVendors((prev) => prev.map((v) => (v.id === id ? updated : v)));
      setNotice({ kind: 'success', message: `Vendor "${vendorName}" deactivated.` });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not deactivate the vendor.',
      });
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <Link href="/expenses" className="text-sm text-accent hover:underline">
          ← Expenses
        </Link>
        <h2 className="text-2xl font-semibold tracking-tight">Vendors</h2>
        <p className="text-muted-foreground">
          Expenses pick a vendor — free-text vendors are not allowed, so create the vendor first.
        </p>
      </div>

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'}>
          {notice.kind === 'error' ? <AlertTriangle className="size-4" /> : <CheckCircle2 className="size-4" />}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>New vendor</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <div className="min-w-48 flex-1 space-y-1">
            <Label htmlFor="vendor-name">Name</Label>
            <Input
              id="vendor-name"
              placeholder="e.g. City Power & Water Co."
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="min-w-40 flex-1 space-y-1">
            <Label htmlFor="vendor-contact">Contact person (optional)</Label>
            <Input
              id="vendor-contact"
              placeholder="e.g. Billing desk"
              value={contact}
              onChange={(e) => setContact(e.target.value)}
            />
          </div>
          <div className="min-w-40 flex-1 space-y-1">
            <Label htmlFor="vendor-phone">Phone (optional)</Label>
            <Input
              id="vendor-phone"
              placeholder="+966 …"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>
          <div className="min-w-40 flex-1 space-y-1">
            <Label htmlFor="vendor-email">Email (optional)</Label>
            <Input
              id="vendor-email"
              type="email"
              placeholder="vendor@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <Button disabled={saving} onClick={() => void handleCreate()}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
            Add vendor
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-6">
          {loading ? (
            <div className="flex items-center justify-center py-16" role="status">
              <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading vendors" />
            </div>
          ) : vendors.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No vendors yet.</p>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50 text-left">
                    <th className="px-4 py-3 font-medium">Vendor</th>
                    <th className="px-4 py-3 font-medium">Contact</th>
                    <th className="px-4 py-3 font-medium">Phone</th>
                    <th className="px-4 py-3 font-medium">Email</th>
                    <th className="px-4 py-3 font-medium text-right">Expenses</th>
                    <th className="px-4 py-3 font-medium text-right">Total spent</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium text-right print-hidden-col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {vendors.map((v) => (
                    <tr key={v.id} className="border-b last:border-0">
                      <td className="px-4 py-3 font-medium">{v.name}</td>
                      <td className="px-4 py-3">{v.contact ?? '—'}</td>
                      <td className="px-4 py-3">{v.phone ?? '—'}</td>
                      <td className="px-4 py-3">{v.email ?? '—'}</td>
                      <td className="px-4 py-3 text-right">{v.expenseCount}</td>
                      <td className="px-4 py-3 text-right">{formatMoney(v.totalMinor, currency)}</td>
                      <td className="px-4 py-3">
                        <span
                          className={cn(
                            'rounded-full px-2 py-0.5 text-xs font-medium',
                            v.isActive
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                              : 'bg-muted text-muted-foreground',
                          )}
                        >
                          {v.isActive ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="print-hidden-col px-4 py-3 text-right">
                        {v.isActive && (
                          <Button
                            variant="ghost"
                            size="sm"
                            title="Deactivate (blocked while expenses reference this vendor)"
                            onClick={() => void handleDeactivate(v.id, v.name)}
                          >
                            <Trash2 className="size-4" /> Deactivate
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <CardDescription className="pt-4">
            Totals count approved and paid expenses only. A vendor with expenses cannot be deactivated.
          </CardDescription>
        </CardContent>
      </Card>
    </div>
  );
}
