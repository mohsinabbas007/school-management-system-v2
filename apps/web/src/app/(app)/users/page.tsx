'use client';

import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, CheckCircle2, Loader2, Pencil, Plus, Search, UserX, UserCheck } from 'lucide-react';
import { z } from 'zod';
import { ROLES, createUserSchema, type CreateUserInput, type PublicUser, type Role } from '@sms/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/ui/page-header';
import { api, ApiClientError } from '@/lib/api-client';
import { roleLabel, useAuth } from '@/lib/auth-context';
import { cn } from '@/lib/utils';

const PAGE_SIZE = 20;

type Notice = { kind: 'success' | 'error'; message: string } | null;

export default function UsersPage() {
  const { user } = useAuth();
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<Role | ''>('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<PublicUser | null>(null);
  const [confirmDeactivate, setConfirmDeactivate] = useState<string | null>(null);

  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.listUsers({
        page,
        pageSize: PAGE_SIZE,
        search: search.trim() || undefined,
        role: roleFilter || undefined,
        isActive: statusFilter === 'all' ? undefined : statusFilter === 'active',
      });
      setUsers(result.data);
      setTotal(result.meta.total);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load users.',
      });
    } finally {
      setLoading(false);
    }
  }, [page, search, roleFilter, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  function applyFilters(e: React.FormEvent) {
    e.preventDefault();
    setPage(1);
    void load();
  }

  async function handleDeactivate(target: PublicUser) {
    setNotice(null);
    try {
      await api.deactivateUser(target.id);
      setNotice({ kind: 'success', message: `${target.firstName} ${target.lastName} has been deactivated.` });
      setConfirmDeactivate(null);
      void load();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not deactivate the user.',
      });
    }
  }

  async function handleReactivate(target: PublicUser) {
    setNotice(null);
    try {
      await api.reactivateUser(target.id);
      setNotice({ kind: 'success', message: `${target.firstName} ${target.lastName} has been reactivated.` });
      void load();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not reactivate the user.',
      });
    }
  }

  if (!canManage) {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="size-4" />
        <AlertTitle>Not allowed</AlertTitle>
        <AlertDescription>Only Super Admin and Principal / Admin manage user accounts.</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Users"
        description={`${total} account${total === 1 ? '' : 's'} · create, edit and deactivate users by role.`}
        actions={
          <Button onClick={() => { setShowCreate((v) => !v); setEditing(null); }}>
            <Plus className="size-4" /> Add user
          </Button>
        }
      />

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'success'}>
          {notice.kind === 'error' ? <AlertTriangle className="size-4" /> : <CheckCircle2 className="size-4" />}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      {showCreate && (
        <CreateUserForm
          onDone={(message) => {
            setShowCreate(false);
            setNotice({ kind: 'success', message });
            void load();
          }}
          onCancel={() => setShowCreate(false)}
        />
      )}

      {editing && (
        <EditUserForm
          user={editing}
          onDone={(message) => {
            setEditing(null);
            setNotice({ kind: 'success', message });
            void load();
          }}
          onCancel={() => setEditing(null)}
        />
      )}

      <Card>
        <CardHeader>
          <CardTitle>All users</CardTitle>
          <CardDescription>Search by name or email, filter by role or status.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={applyFilters} className="flex flex-wrap items-end gap-3">
            <div className="min-w-52 flex-1 space-y-1">
              <Label htmlFor="user-search">Search</Label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="user-search"
                  className="pl-9"
                  placeholder="Name or email…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="role-filter">Role</Label>
              <select
                id="role-filter"
                className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={roleFilter}
                onChange={(e) => { setRoleFilter(e.target.value as Role | ''); setPage(1); }}
              >
                <option value="">All roles</option>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {roleLabel(r)}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="status-filter">Status</Label>
              <select
                id="status-filter"
                className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={statusFilter}
                onChange={(e) => { setStatusFilter(e.target.value as 'all' | 'active' | 'inactive'); setPage(1); }}
              >
                <option value="all">All</option>
                <option value="active">Active</option>
                <option value="inactive">Deactivated</option>
              </select>
            </div>
            <Button type="submit" variant="secondary">
              Search
            </Button>
          </form>

          {loading ? (
            <div className="flex items-center justify-center py-16" role="status">
              <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading users" />
            </div>
          ) : users.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-md border border-dashed py-16 text-center">
              <p className="font-medium">No users found</p>
              <p className="text-sm text-muted-foreground">Try a different search or filter, or add a user.</p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50 text-left">
                    <th className="px-4 py-3 font-medium">Name</th>
                    <th className="px-4 py-3 font-medium">Email</th>
                    <th className="px-4 py-3 font-medium">Role</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Last login</th>
                    <th className="px-4 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id} className="border-b last:border-0 hover:bg-muted/30">
                      <td className="px-4 py-3 font-medium">
                        {u.firstName} {u.lastName}
                      </td>
                      <td className="px-4 py-3">{u.email}</td>
                      <td className="px-4 py-3">{roleLabel(u.role)}</td>
                      <td className="px-4 py-3">
                        <span
                          className={cn(
                            'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium',
                            u.isActive ? 'bg-accent/15 text-accent' : 'bg-destructive/10 text-destructive',
                          )}
                        >
                          {u.isActive ? 'Active' : 'Deactivated'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : 'Never'}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1">
                          <Button variant="ghost" size="sm" onClick={() => { setEditing(u); setShowCreate(false); }}>
                            <Pencil className="size-4" /> Edit
                          </Button>
                          {u.isActive ? (
                            confirmDeactivate === u.id ? (
                              <>
                                <Button variant="destructive" size="sm" onClick={() => void handleDeactivate(u)}>
                                  Confirm
                                </Button>
                                <Button variant="ghost" size="sm" onClick={() => setConfirmDeactivate(null)}>
                                  Cancel
                                </Button>
                              </>
                            ) : (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setConfirmDeactivate(u.id)}
                                disabled={u.id === user?.id}
                                title={u.id === user?.id ? 'You cannot deactivate your own account' : undefined}
                              >
                                <UserX className="size-4" /> Deactivate
                              </Button>
                            )
                          ) : (
                            <Button variant="ghost" size="sm" onClick={() => void handleReactivate(u)}>
                              <UserCheck className="size-4" /> Reactivate
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>
              Page {page} of {totalPages} · {total} user{total === 1 ? '' : 's'}
            </span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                Previous
              </Button>
              <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                Next
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function CreateUserForm({ onDone, onCancel }: { onDone: (message: string) => void; onCancel: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<CreateUserInput>({ resolver: zodResolver(createUserSchema) });

  async function onSubmit(values: CreateUserInput) {
    setError(null);
    try {
      const created = await api.createUser(values);
      onDone(`Created ${created.firstName} ${created.lastName} (${created.email}).`);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not create the user.');
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Add user</CardTitle>
        <CardDescription>The new user signs in with this email and password.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit(onSubmit)} className="grid gap-4 sm:grid-cols-2" noValidate>
          {error && (
            <Alert variant="destructive" className="sm:col-span-2">
              <AlertTriangle className="size-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <Field label="First name" error={errors.firstName?.message}>
            <Input {...register('firstName')} placeholder="Ada" />
          </Field>
          <Field label="Last name" error={errors.lastName?.message}>
            <Input {...register('lastName')} placeholder="Teacher" />
          </Field>
          <Field label="Email" error={errors.email?.message}>
            <Input type="email" {...register('email')} placeholder="ada@school.local" />
          </Field>
          <Field label="Phone (optional)" error={errors.phone?.message}>
            <Input {...register('phone')} placeholder="+966 …" />
          </Field>
          <Field label="Role" error={errors.role?.message}>
            <select
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              {...register('role')}
              defaultValue=""
            >
              <option value="" disabled>
                Choose a role…
              </option>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {roleLabel(r)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Temporary password" error={errors.password?.message}>
            <Input type="password" {...register('password')} placeholder="At least 10 characters…" />
          </Field>
          <div className="flex gap-2 sm:col-span-2">
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting && <Loader2 className="size-4 animate-spin" />} Create user
            </Button>
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

const editUserFormSchema = z.object({
  // Phase 4 — the form had no email field, so an admin's email could
  // never be changed from the UI.
  email: z.string().trim().email('Enter a valid email address').max(255),
  firstName: z.string().trim().min(1, 'First name is required').max(100),
  lastName: z.string().trim().min(1, 'Last name is required').max(100),
  phone: z.string().trim().max(30),
  role: z.enum(ROLES),
  password: createUserSchema.shape.password.optional().or(z.literal('')),
});
type EditUserFormInput = z.infer<typeof editUserFormSchema>;

function EditUserForm({
  user,
  onDone,
  onCancel,
}: {
  user: PublicUser;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const { user: currentUser, logout, refreshUser } = useAuth();
  const isSelf = currentUser?.id === user.id;
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<EditUserFormInput>({
    resolver: zodResolver(editUserFormSchema),
    defaultValues: { email: user.email, firstName: user.firstName, lastName: user.lastName, phone: user.phone ?? '', role: user.role, password: '' },
  });

  async function onSubmit(values: EditUserFormInput) {
    setError(null);
    try {
      const updated = await api.updateUser(user.id, {
        email: values.email,
        firstName: values.firstName,
        lastName: values.lastName,
        phone: values.phone.trim() || null,
        role: values.role,
        ...(values.password ? { password: values.password } : {}),
      });
      // Phase 3: changing your own password revokes your own refresh
      // tokens (server-side), so the session ends on the next refresh
      // with a confusing "session expired" error. Log out cleanly now
      // instead, with a message on the login page.
      if (isSelf && values.password) {
        try {
          sessionStorage.setItem('sms-password-changed', '1');
        } catch {
          // Storage unavailable — the logout below still happens.
        }
        await logout();
        return;
      }
      // Phase 4 — changing your own email keeps the session (tokens
      // carry the user id, not the email), but refresh the cached
      // profile so the header shows the new address right away.
      if (isSelf && values.email.trim().toLowerCase() !== user.email.toLowerCase()) {
        await refreshUser();
        onDone(`Updated ${updated.firstName} ${updated.lastName}. Your sign-in email is now ${updated.email}.`);
        return;
      }
      onDone(`Updated ${updated.firstName} ${updated.lastName}.`);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not update the user.');
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          Edit {user.firstName} {user.lastName}
        </CardTitle>
        <CardDescription>
          Leave the password blank to keep it unchanged. Setting a new password forces the user to
          change it on next login.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit(onSubmit)} className="grid gap-4 sm:grid-cols-2" noValidate>
          {error && (
            <Alert variant="destructive" className="sm:col-span-2">
              <AlertTriangle className="size-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <Field label="First name" error={errors.firstName?.message}>
            <Input {...register('firstName')} />
          </Field>
          <Field label="Last name" error={errors.lastName?.message}>
            <Input {...register('lastName')} />
          </Field>
          <Field label="Email" error={errors.email?.message}>
            <Input type="email" {...register('email')} />
            {isSelf && (
              <p className="text-xs text-muted-foreground">This becomes your new sign-in email.</p>
            )}
          </Field>
          <Field label="Phone" error={errors.phone?.message}>
            <Input {...register('phone')} />
          </Field>
          <Field label="Role" error={errors.role?.message}>
            <select
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm disabled:cursor-not-allowed disabled:opacity-60"
              {...register('role')}
              disabled={isSelf}
              title={isSelf ? 'You cannot change your own role' : undefined}
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {roleLabel(r)}
                </option>
              ))}
            </select>
            {isSelf && (
              <p className="text-xs text-muted-foreground">You cannot change your own role.</p>
            )}
          </Field>
          <Field label="New password (optional)" error={errors.password?.message}>
            <Input type="password" {...register('password')} placeholder="Leave blank to keep current" />
          </Field>
          <div className="flex gap-2 sm:col-span-2">
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting && <Loader2 className="size-4 animate-spin" />} Save changes
            </Button>
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function Field({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      {children}
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
