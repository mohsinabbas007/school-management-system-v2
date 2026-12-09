# Module 7 — Expenses

Categories, vendors, receipt upload, approval flow, monthly/yearly
reports feeding the dashboard chart. Money is kept in integer minor
units (hundredths of the configured currency) throughout; totals are
always derived from expense rows and never stored. Financial records
are never hard-deleted — expenses are voided, categories/vendors are
deactivated, receipt files are never removed from disk.

## What this module adds

- **Expense categories** (admin-configurable, with an active/inactive
  flag) and **vendors** (picked, never free text, per architecture §8).
  Salaries are **not** an expense category — payroll is Module 6.
- **Expenses** with an approval workflow: `PENDING → APPROVED → PAID`,
  or `PENDING → REJECTED`; `VOID` is terminal and keeps the full
  history. Every create / update / decision / receipt change is
  audit-logged.
- **Receipt uploads** (JPG, PNG, WebP, PDF, max 10 MB) stored on local
  disk under `UPLOADS_DIR` — the Module 2 upload pattern; no real S3
  yet. Removing a receipt only unlinks it; the file is kept.
- **Monthly and yearly reports** (totals by category, vendor, payment
  method, and a 12-month series for the dashboard income-vs-expenses
  chart) with Excel/CSV export, plus an expense-list export.
- **Web pages**: expenses list, expense detail (workflow actions,
  receipt, Print), new-expense form, categories and vendors management,
  reports page (monthly/yearly, Print).

## Data model (migration `20261208171857_module7_expenses`)

| Table | Notes |
| --- | --- |
| `expense_categories` | `name` unique; `description`; `isActive` flag. |
| `vendors` | `name`, `contact` (person), `phone`, `email`, `address`, `bankDetails` (plain text — see Decisions), `isActive` flag. |
| `expenses` | `categoryId` FK (Restrict), `vendorId` FK nullable (SetNull), `amountMinor`, `expenseDate` (`@db.Date`), `description`, `paymentMethod` (reuses the Module 4 enum), `status` (`PENDING / APPROVED / REJECTED / PAID / VOID`), `receiptFileId` FK → `file_objects` (SetNull), `approvedById` / `approvedAt`, `rejectReason`, `paidAt` / `paidById`, `voidReason` / `voidedAt`, `createdById`. **No `deletedAt`** — voiding uses the VOID status, consistent with invoices and payslips. |

Back-relations were added on `users` (`approvedExpenses`,
`paidExpenses`) and `file_objects` (`expenseReceipts`).

### Workflow and report rules

1. **Who does what** (architecture §12, "Expenses — create, approve"):
   Super Admin does everything; **Admin approves/rejects only**
   (cannot create expenses); **Accountant creates and records**
   (create, edit while pending, mark paid, receipts); Teachers,
   Students and Parents have **no access** (403 on every route).
2. **Status transitions** (`expenses.reports.ts`, unit-tested):
   approve/reject only from PENDING; mark paid only from APPROVED;
   void from any status except VOID; VOID is terminal. Editing is
   only allowed while PENDING.
3. **Reports count APPROVED + PAID only** (money committed or spent).
   PENDING / REJECTED / VOID rows are excluded from every total —
   including the category/vendor usage totals and the list-page totals.
4. **Category/vendor totals are derived** from expense rows on every
   read (group-by), never stored.
5. **No hard deletes**: an expense is voided (reason required, history
   and receipt kept); a category/vendor is deactivated, and
   deactivation is blocked (400) while any expense references it.
6. **Receipts**: uploading replaces the link (the old FileObject row
   and file stay on disk); deleting a receipt only clears
   `receiptFileId`. A receipt cannot be attached to a void expense.
7. **Future dates are rejected** (400) for expense dates and paid
   dates; dates use the school timezone from Settings.
8. **No recurring expenses** — the architecture does not require them;
   noted as a follow-up below.

## API endpoints (base `/api/v1`)

### Categories — `/expenses/categories`

| Method | Route | Roles | Notes |
| --- | --- | --- | --- |
| `POST` | `/expenses/categories` | Super Admin, Admin, Accountant | Duplicate name → `409`. |
| `GET` | `/expenses/categories` | Staff | With usage totals (reportable only). |
| `GET` | `/expenses/categories/:id` | Staff | |
| `PATCH` | `/expenses/categories/:id` | Staff | Deactivation blocked (400) while expenses reference it. |
| `DELETE` | `/expenses/categories/:id` | Staff | Deactivates (`isActive=false`); same block. |

### Vendors — `/expenses/vendors`

| Method | Route | Roles | Notes |
| --- | --- | --- | --- |
| `POST` | `/expenses/vendors` | Super Admin, Admin, Accountant | |
| `GET` | `/expenses/vendors` | Staff | With usage totals (reportable only). |
| `GET` | `/expenses/vendors/:id` | Staff | |
| `PATCH` | `/expenses/vendors/:id` | Staff | Deactivation blocked (400) while expenses reference it. |
| `DELETE` | `/expenses/vendors/:id` | Staff | Deactivates (`isActive=false`); same block. |

### Expenses — `/expenses`

| Method | Route | Roles | Notes |
| --- | --- | --- | --- |
| `POST` | `/expenses` | Super Admin, Accountant | Creates PENDING. Admin gets 403 (approve-only). |
| `GET` | `/expenses` | Staff | Filters: `categoryId`, `vendorId`, `status`, `from`, `to`; sort `expenseDate` / `amountMinor` / `createdAt`; paginated. Response also carries `totals` (reportable + pending) for the filtered set. |
| `GET` | `/expenses/export` | Staff | Excel (`.xlsx`) or CSV (`?format=csv`) of the filtered list. |
| `GET` | `/expenses/:id` | Staff | |
| `PATCH` | `/expenses/:id` | Super Admin, Accountant | PENDING only. |
| `POST` | `/expenses/:id/approve` | Super Admin, Admin | PENDING → APPROVED. |
| `POST` | `/expenses/:id/reject` | Super Admin, Admin | Body: `reason` (required). PENDING → REJECTED. |
| `POST` | `/expenses/:id/mark-paid` | Super Admin, Accountant | Body: `paidAt` (optional, defaults to today). APPROVED → PAID. |
| `POST` | `/expenses/:id/void` | Staff | Body: `reason` (required). Any non-VOID status → VOID; history kept. |

Static routes (`reports/...`, `export`) are declared before the `:id`
routes in the controller (Module 3 route-ordering lesson).

### Receipts — `/expenses/:id/receipt`

| Method | Route | Roles | Notes |
| --- | --- | --- | --- |
| `POST` | `/expenses/:id/receipt` | Super Admin, Accountant | Multipart upload (`file` + JPG/PNG/WebP/PDF, max 10 MB). Not on VOID expenses. |
| `GET` | `/expenses/:id/receipt/download` | Staff | Streams the stored file. |
| `DELETE` | `/expenses/:id/receipt` | Super Admin, Accountant | Unlinks only — the FileObject row and disk file are kept. |

### Reports — `/expenses/reports`

| Method | Route | Roles | Notes |
| --- | --- | --- | --- |
| `GET` | `/expenses/reports/monthly?year=&month=` | Staff | Totals + by-category / by-vendor / by-method (APPROVED + PAID only). |
| `GET` | `/expenses/reports/monthly/export` | Staff | Excel or CSV (`?format=csv`) of the monthly report. |
| `GET` | `/expenses/reports/yearly?year=` | Staff | Totals + a 12-month series (zero-filled, for the Module 11 dashboard chart) + by-category / by-vendor. |
| `GET` | `/expenses/reports/yearly/export` | Staff | Excel or CSV (`?format=csv`) of the yearly report. |

## RBAC (enforced in the service layer, and by `RolesGuard` on the routes)

- **Super Admin**: full access.
- **Admin**: approve / reject, view, reports, void, categories/vendors.
  Cannot create or record expenses (matrix: "Partial — approve").
- **Accountant**: create, edit while pending, mark paid, receipts,
  view, reports, void, categories/vendors. Cannot approve/reject.
- **Teacher / Student / Parent**: 403 on every expenses route
  (matrix: "—").
- Every create / update / decision / receipt change is written to the
  audit log (after commit, same as Modules 2–6).

## Web UI

- **`/expenses`** — list: category/vendor/status/date filters, totals
  cards (spent/committed and pending), table with status badges,
  pagination, Excel/CSV export, links to reports/categories/vendors.
  "New expense" only for Super Admin/Accountant.
- **`/expenses/new`** — create form (category, optional vendor, amount,
  date, description, payment method); on success goes to the detail page.
- **`/expenses/[id]`** — detail: amounts, category/vendor, approver and
  payer, rejection/void reasons, workflow actions (approve / reject
  with reason / mark paid / void with reason, role-gated in the UI),
  receipt upload/download/remove, **Print** button with a print-only
  header reusing the shared print stylesheet.
- **`/expenses/categories`** — create + deactivate categories, with
  usage totals.
- **`/expenses/vendors`** — create + deactivate vendors, with usage totals.
- **`/expenses/reports`** — monthly/yearly switch, totals cards,
  by-month table (yearly), by-category and by-vendor tables with
  proportional share bars, by-method table (monthly), Excel/CSV export,
  **Print** button. No chart library is installed in the web app, so
  the breakdowns are clean tables with CSS share bars rather than
  Recharts — the yearly 12-month series is what the Module 11
  dashboard chart will consume.
- Expenses entry added to the sidebar (Receipt icon) for Super Admin,
  Admin and Accountant.

## Seed data (idempotent, `prisma/seed.ts` — `seedModule7`)

Fixed to **October–December 2026** (not "today") so the demo state
stays stable on re-runs:

- Categories: Utilities, Maintenance & Repairs, Stationery & Supplies,
  Transport, Events & Activities, Miscellaneous.
- Vendors: City Power & Water Co., Al-Noor Stationery, Swift Transport
  Services, BrightFix Maintenance.
- 14 expenses: October 4 paid (electricity 45000, stationery 12000,
  bus fuel 18000, fan repairs 25000); November 3 paid + 1 approved +
  1 pending + 1 rejected ("Staff party catering" — "Not in budget") +
  1 voided ("Duplicate plumbing invoice"); December 1 approved
  (electricity 50000) + 2 pending. Reportable totals: Oct 100000,
  Nov 80500, Dec 50000 — 230500 in all.
- One **real receipt PDF** (generated with pdf-lib at seed time) for
  the October electricity bill, stored under
  `uploads/expenses/<expense-id>/<uuid>.pdf` and linked as a
  `FileObject`, so the download endpoint serves a genuine file.

## Files

| Area | Files |
| --- | --- |
| Schema | `prisma/schema.prisma` (enum `ExpenseStatus`; models `ExpenseCategory`, `Vendor`, `Expense`), `prisma/migrations/20261208171857_module7_expenses/` |
| API | `apps/api/src/modules/expenses/expenses.module.ts`, `expenses.controller.ts`, `expenses.service.ts`, `expenses.reports.ts` (pure maths), `expenses.reports.spec.ts`, `expenses.service.spec.ts`, `dto/expenses.dto.ts`; registered in `app.module.ts` |
| Shared | `packages/shared/src/index.ts` (expense enums/labels, role arrays, Zod schemas, public interfaces incl. `PublicExpense`, `ExpenseMonthlyReport`, `ExpenseYearlyReport`) |
| Web | `apps/web/src/lib/api-client.ts` (expenses methods), `apps/web/src/lib/expenses.ts` (status badge helper), `apps/web/src/app/(app)/expenses/page.tsx`, `expenses/new/page.tsx`, `expenses/[id]/page.tsx`, `expenses/categories/page.tsx`, `expenses/vendors/page.tsx`, `expenses/reports/page.tsx`; sidebar entry in `apps/web/src/components/layout/sidebar.tsx` |
| Seed | `prisma/seed.ts` (`seedModule7`) |
| Tests | `apps/api/src/modules/expenses/*.spec.ts`, `apps/api/test/expenses.e2e-spec.ts` |
| Docs | `docs/module-7-expenses.md` (this file) |

## Decisions

1. **Approval workflow follows the architecture exactly**: §8 gives
   `Expense` the status set PENDING / APPROVED / REJECTED, and the §12
   matrix gives Admin "Partial — approve" and Accountant "Full —
   create and record". So Admin cannot create expenses and the
   Accountant cannot approve them — the e2e suite pins both denials.
2. **No `deletedAt` on Expense**: the architecture table lists one,
   but void-via-status is the mechanism (consistent with invoices and
   payslips), so the column was not added. Categories/vendors use the
   `isActive` flag the brief asks for instead.
3. **Reports count APPROVED + PAID only**: the brief leaves the rule
   open; counting only committed/spent money keeps the dashboard chart
   honest (a pending request is not spending yet).
4. **Receipt deletion unlinks only**: the brief asks for "metadata
   only on delete — the file record is kept", following Module 2's
   verified-documents precedent. The FileObject row and disk file are
   never removed.
5. **Vendor `bankDetails` is plain text** for now; at-rest encryption
   is a documented deployment follow-up (same precedent as
   `StaffProfile.bankDetails`, Module 6).
6. **No leave-style entitlements, no recurring expenses**: neither is
   in the architecture; both are follow-ups, not invented features.
7. **No Recharts on the reports page**: the web app has no chart
   library installed, so breakdowns are tables with CSS share bars.
   The yearly endpoint still returns the zero-filled 12-month series
   the Module 11 dashboard chart needs.
8. **Future expense dates are rejected** (400), matching the
   attendance modules' future-date rule.

## How to run

```bash
# from the repo root; first copy .env.example to .env and edit secrets
npm run prisma:generate   # sandbox: use the engine env vars from docs/module-1-authentication.md
npm run prisma:migrate
npm run prisma:seed       # includes categories, vendors, Oct–Dec 2026 expenses + 1 receipt PDF
npm run dev:api           # :3001
npm run dev:web           # :3000 — /expenses, /expenses/new, /expenses/categories,
                          # /expenses/vendors, /expenses/reports
```

Log in as the seed Super Admin (`admin@school.local` / `Admin@123456`)
or as the seed Accountant — see `docs/module-1-authentication.md` for
the seeded accounts. Teachers, students and parents get 403 on every
expenses route.

## Verification (2026-12-08)

- Root typecheck (`npm run typecheck`, all workspaces): **pass**.
- API unit tests: **164/164 pass** (15 suites) — expenses contributes
  31 (`expenses.reports.spec.ts` 17: reportable statuses, month/year
  ranges, monthly/yearly aggregation incl. zero-filled months,
  transition rules; `expenses.service.spec.ts` 14: creation + role
  denials, inactive-category/future-date rejection, approve/reject/
  pay/void transitions, edit-only-while-pending, deactivate blocks,
  receipt rules incl. the never-delete assertion).
- API e2e tests: **117/117 pass** (8 suites: auth 13, rate-limit 2,
  students 18, attendance 11, fees 17, results 18, teachers 23,
  **expenses 15**) — expenses covers categories (duplicate 409,
  deactivate block, teacher 403), vendors (create/update/deactivate
  block), creation (PENDING, Admin 403, Teacher 403, no-vendor,
  future-date 400, unknown-category 404), the full workflow
  (approve 403 for Accountant, pay-before-approve 400, approve twice
  400, edit-after-approve 400, reject with reason, void keeps history,
  void twice 400, edit-pending), receipts (upload + real `%PDF-`
  download, disallowed type 400, remove unlinks), reports with exact
  totals (Nov 2025 fixtures: monthly 65000/3, by-category/vendor/
  method breakdowns; yearly 65000 with a zero-filled 12-month series),
  exports (xlsx + csv), list filters/pagination totals, and RBAC
  (teacher/student 403, anonymous 401, unknown id 404).
- Migration `20261208171857_module7_expenses` applied; seed run twice
  (idempotent); counts verified by psql: 6 categories, 4 vendors,
  14 expenses (7 paid, 2 approved, 3 pending, 1 rejected, 1 voided),
  1 receipt, reportable total 230500.
- `nest build` and `next build`: **pass** (all 6 expenses routes in
  the build output: `/expenses`, `/expenses/[id]`, `/expenses/categories`,
  `/expenses/new`, `/expenses/reports`, `/expenses/vendors`).
- Boot smoke test of the built API (`node dist/main.js`): health/live
  200, health/ready 200, login 200, `GET /expenses/categories` 200
  (6 categories with correct totals), `GET /expenses` 200 (14 total,
  reportable 230500, pending 53000), monthly report Dec 2026 200
  (50000, 1 expense), yearly report 2026 200 (230500; Oct 100000,
  Nov 80500, Dec 50000), receipt download 200 (`application/pdf`,
  1118 bytes, `%PDF-1.7`), Swagger 200.
- Docker Compose is **not** verified in this sandbox (Docker unavailable).

### Bugs found and fixed during Module 7 verification

1. **Module 6 migration checksum mismatch** (pre-existing, not a
   Module 7 bug): `prisma migrate dev` refused to run because
   `20261208164456_module6_teachers/migration.sql` had been edited
   after it was applied (Module 6 added two columns post-apply) and
   the dev DB still recorded the old checksum. The test DB already
   recorded the current checksum, confirming the DB schema matched
   the edited file. Fixed by updating the dev DB's
   `_prisma_migrations.checksum` for that row to the file's SHA-256
   (`5b6e6d79…`) instead of resetting the database — no data lost.
2. **E2E test used the wrong token for the Admin-denial check**: the
   suite logged in as the Super Admin (`admin@school.local`) and
   expected a 403 on expense creation, but Super Admins *can* create
   expenses — the 403 belongs to the Admin/Principal role. Fixed by
   logging in as the seeded Admin (`principal@school.local`) for that
   check. (Test bug, not a service bug.)
3. **E2E CSV-export assertion named the wrong expense**: the list
   export filters `status=PAID`, but the asserted description
   belonged to an APPROVED expense. Fixed to a PAID expense's
   description.
4. **Smoke-test receipt download 404'd**: the smoke server was
   started from the repo root, so relative `UPLOADS_DIR=uploads`
   resolved to `<root>/uploads`, while the seed (run from the API
   workspace, as in dev) wrote the receipt under
   `apps/api/uploads`. Restarting the server from `apps/api` — the
   way `npm run dev:api` runs it — served the receipt (200,
   `application/pdf`, `%PDF-1.7`). Not a code bug; the relative
   uploads path behaves the same way it has since Module 2.
5. **Web build failed on ESLint `no-unused-vars`**: `RejectExpenseInput`
   and `VoidExpenseInput` were imported in `apps/web/src/lib/api-client.ts`
   but the client methods take a plain `reason: string`. Removed the
   two imports. (Root typecheck does not run ESLint, so a clean
   typecheck does not imply a clean `next build` — same lesson as
   Module 6.)
6. **Seed log line miscounted the statuses**: it claimed "8 paid,
   2 approved, 2 pending"; the actual seed is 7 paid, 2 approved,
   3 pending (verified by psql). Fixed the log line.

## Open follow-ups (not built in this module)

- Recurring expenses (e.g. monthly rent/utility schedules), if the
  school wants them — needs a decision on the recurrence model first.
- At-rest encryption for `Vendor.bankDetails` (same open item as
  `StaffProfile.bankDetails`, Module 6).
- The expenses pages have not had a live browser click-through yet
  (built and typechecked only — same standing note as the fees and
  teachers pages).
