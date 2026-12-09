'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiClient, ApiClientError, type ImportCommitResult, type ImportDryRunResult } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

export default function StudentImportPage() {
  const { user } = useAuth();
  const [file, setFile] = useState<File | null>(null);
  const [validating, setValidating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);
  const [dryRun, setDryRun] = useState<ImportDryRunResult | null>(null);
  const [commit, setCommit] = useState<ImportCommitResult | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';

  if (!canManage) {
    return (
      <Alert variant="destructive">
        <AlertDescription>Only Super Admin and Principal / Admin import students.</AlertDescription>
      </Alert>
    );
  }

  function pickFile(next: File | null) {
    setFile(next);
    setDryRun(null);
    setCommit(null);
    setNotice(null);
  }

  async function handleTemplate() {
    setDownloadingTemplate(true);
    try {
      ApiClient.saveFile(await api.downloadImportTemplate());
    } catch (err) {
      setNotice({ kind: 'error', message: err instanceof ApiClientError ? err.message : 'Could not download the template.' });
    } finally {
      setDownloadingTemplate(false);
    }
  }

  async function handleValidate() {
    if (!file) return;
    setValidating(true);
    setNotice(null);
    setCommit(null);
    try {
      const result = await api.dryRunImport(file);
      setDryRun(result);
      if (result.invalidRows > 0) {
        setNotice({
          kind: 'error',
          message: `${result.invalidRows} of ${result.totalRows} rows have errors — fix the file or import only the ${result.validRows} valid rows.`,
        });
      } else {
        setNotice({ kind: 'success', message: `All ${result.totalRows} rows are valid — ready to import.` });
      }
    } catch (err) {
      setNotice({ kind: 'error', message: err instanceof ApiClientError ? err.message : 'Could not validate the file.' });
    } finally {
      setValidating(false);
    }
  }

  async function handleCommit() {
    if (!file) return;
    setImporting(true);
    setNotice(null);
    try {
      const result = await api.commitImport(file);
      setCommit(result);
      setDryRun(null);
      setNotice({
        kind: result.failed === 0 ? 'success' : 'error',
        message:
          result.failed === 0
            ? `Imported ${result.created} student${result.created === 1 ? '' : 's'}.`
            : `Imported ${result.created} student${result.created === 1 ? '' : 's'}; ${result.failed} row${result.failed === 1 ? '' : 's'} failed — see the error report below.`,
      });
    } catch (err) {
      setNotice({ kind: 'error', message: err instanceof ApiClientError ? err.message : 'Could not import the file.' });
    } finally {
      setImporting(false);
    }
  }

  function downloadErrorReport() {
    if (!commit) return;
    const lines = ['Row,Field,Error', ...commit.errors.map((e) => `${e.row},"${e.field ?? ''}","${e.message.replace(/"/g, '""')}"`)];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    ApiClient.saveFile({ blob, filename: 'student-import-errors.csv' });
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight">Import students</h2>
        <p className="text-muted-foreground">
          Upload an Excel or CSV file. It is validated first (dry run) — only the valid rows are
          imported, and every failed row is reported.
        </p>
      </div>

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'success'}>
          {notice.kind === 'error' ? <AlertTriangle className="size-4" /> : <CheckCircle2 className="size-4" />}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>1 · Choose a file</CardTitle>
          <CardDescription>
            Columns: First Name, Last Name, Date of Birth, Gender, Class, Section — plus optional
            Admission No, Email, Phone, Roll No, Guardian Name / Relationship / Phone / Email, Address,
            Admission Date, Blood Group. Max 2000 rows, 10 MB.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-64 flex-1 space-y-2">
              <Label htmlFor="import-file">Spreadsheet (.xlsx or .csv)</Label>
              <Input
                id="import-file"
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
              />
            </div>
            <Button variant="outline" disabled={downloadingTemplate} onClick={() => void handleTemplate()}>
              {downloadingTemplate ? <Loader2 className="size-4 animate-spin" /> : <FileSpreadsheet className="size-4" />}
              Download template
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button disabled={!file || validating} onClick={() => void handleValidate()}>
              {validating ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
              Validate file
            </Button>
            {dryRun && dryRun.validRows > 0 && (
              <Button variant="secondary" disabled={importing} onClick={() => void handleCommit()}>
                {importing && <Loader2 className="size-4 animate-spin" />}
                Import {dryRun.validRows} valid row{dryRun.validRows === 1 ? '' : 's'}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {dryRun && (
        <Card>
          <CardHeader>
            <CardTitle>2 · Validation result</CardTitle>
            <CardDescription>
              {dryRun.totalRows} rows · {dryRun.validRows} valid · {dryRun.invalidRows} invalid. Nothing has
              been imported yet.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {dryRun.invalidRows > 0 && (
              <div className="space-y-2">
                <h3 className="text-sm font-semibold">Rows with errors</h3>
                <ul className="space-y-1 text-sm">
                  {dryRun.errors.slice(0, 50).map((e, i) => (
                    <li key={i} className="text-destructive">
                      Row {e.row}
                      {e.field ? ` (${e.field})` : ''}: {e.message}
                    </li>
                  ))}
                  {dryRun.errors.length > 50 && (
                    <li className="text-muted-foreground">…and {dryRun.errors.length - 50} more errors.</li>
                  )}
                </ul>
              </div>
            )}
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50 text-left">
                    <th className="px-4 py-3 font-medium">Row</th>
                    <th className="px-4 py-3 font-medium">Name</th>
                    <th className="px-4 py-3 font-medium">Date of birth</th>
                    <th className="px-4 py-3 font-medium">Class</th>
                    <th className="px-4 py-3 font-medium">Guardian</th>
                    <th className="px-4 py-3 font-medium">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {dryRun.preview.map((row) => (
                    <tr key={row.row} className={cn('border-b last:border-0', !row.valid && 'bg-destructive/5')}>
                      <td className="px-4 py-3">{row.row}</td>
                      <td className="px-4 py-3 font-medium">
                        {row.firstName} {row.lastName}
                      </td>
                      <td className="px-4 py-3">{row.dateOfBirth}</td>
                      <td className="px-4 py-3">
                        {row.className} {row.sectionName}
                      </td>
                      <td className="px-4 py-3">{row.guardianName ?? '—'}</td>
                      <td className="px-4 py-3">
                        {row.valid ? (
                          <span className="text-accent">Valid</span>
                        ) : (
                          <span className="text-destructive">{row.errors.join('; ')}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {commit && (
        <Card>
          <CardHeader>
            <CardTitle>Import complete</CardTitle>
            <CardDescription>
              Created {commit.created} · skipped {commit.skipped} invalid · failed {commit.failed}.
              {commit.failed > 0 && ' Download the error report to fix and re-import the failed rows.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {commit.errors.length > 0 && (
              <>
                <ul className="space-y-1 text-sm">
                  {commit.errors.slice(0, 50).map((e, i) => (
                    <li key={i} className="text-destructive">
                      Row {e.row}
                      {e.field ? ` (${e.field})` : ''}: {e.message}
                    </li>
                  ))}
                </ul>
                <Button variant="outline" onClick={downloadErrorReport}>
                  <Download className="size-4" /> Download error report (CSV)
                </Button>
              </>
            )}
            <div>
              <Link href="/students">
                <Button variant="secondary">View students</Button>
              </Link>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
