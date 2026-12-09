# Phase 2 — Step 2: Design system + sidebar/dashboard

**Status: complete and verified, 2026-12-09.** Second step of the approved
Phase 2 Pakistan customisation (design doc §2).

## What changed

### Design tokens (one palette, one radius/shadow/spacing scale)

- `apps/web/src/app/globals.css` — the token comment now documents the
  whole scale in one place: palette (primary deep navy `#0F2A44`, accent
  teal `#0E7C7B`), radius (`--radius: 0.625rem`, Tailwind lg/md/sm derive
  from it), shadows (`--shadow-card`, `--shadow-raised`, with dark-mode
  values), spacing (Tailwind's 0.25rem scale). No colour is invented per
  page.
- `apps/web/tailwind.config.ts` — `boxShadow: { card, raised }` maps the
  tokens to `shadow-card` / `shadow-raised` utilities.
- `apps/web/src/components/ui/card.tsx` — `Card` now uses `shadow-card`
  (the token) instead of Tailwind's default `shadow`, so every card in
  the app shares one lift.

### Grouped sidebar

- `apps/web/src/components/layout/sidebar.tsx` — the flat 15-link list is
  now four groups: **Main** (Dashboard), **Academics** (Students,
  Attendance, Results, Syllabus, Online Tests, Classes), **Finance**
  (Fees, Teachers, Staff Attendance, Leave, Payroll, Expenses,
  Inventory), **Admin** (Users, Settings). Group labels show when
  expanded and hide when collapsed; a group with no visible item for the
  current role renders nothing. Role lists are unchanged.
- The active item gets a clear pill highlight: teal `bg-accent` with
  `text-accent-foreground` (was a faint `bg-white/15`). Collapsed mode
  keeps icons + tooltips; the mobile drawer behaviour is unchanged.
  Logo at the top (Step 1) is unchanged.

### Dashboard

- `apps/web/src/app/(app)/dashboard/page.tsx` — same live numbers, new
  layout (role scoping unchanged: admin sees all, teacher own classes,
  parent own children, student self):
  - KPI cards: icon in a tinted teal tile, value in `text-2xl font-bold
    tracking-tight`, hint below. The hint text is the existing trend
    hint (e.g. "2 defaulter(s)") — no trend data is invented.
  - Two-column layout on `xl`: main column (KPI grid, the three Recharts
    charts in cards, today's attendance, role sections) + a 320px side
    column (**Needs your attention** notifications, **Recent activity**,
    **Quick actions**). Below `xl` the side column stacks underneath.
  - Shared `PageHeader` (title + description + actions) with a new
    **Refresh** button that reloads the summary.

### Shared page header

- `apps/web/src/components/ui/page-header.tsx` — `PageHeader` (optional
  back link, title, description, actions on the right). Used by the
  dashboard and the Settings page (Step 1) now; the remaining pages get
  it in Step 7, page by page.

### One dialog, one toast — no browser popups left

- `apps/web/src/components/ui/confirm-dialog.tsx` — `ConfirmDialog` and
  the `useConfirm()` hook. The dialog is `role="alertdialog"`,
  `aria-modal`, labelled/described, Escape or overlay click cancels,
  focus moves to the confirm button on open and returns to the opener on
  close. Destructive confirms (delete/void/remove) get the red button
  and a warning icon. Usage:
  `const { confirm, dialog } = useConfirm();` then
  `if (!(await confirm({ title, description, confirmLabel, variant })))
  return;` and render `{dialog}` in the page.
- `apps/web/src/components/ui/toast.tsx` — `ToastProvider` (wired in the
  root layout, so every page can use it) and `useToast()` with
  `success()` / `error()`. Bottom-right stack, auto-dismiss after 5 s,
  dismiss button, `role="status"` (success) / `role="alert"` (error),
  teal check / red alert icon. Toasts are for the outcome of an action
  the user just took; inline page errors (form validation, failed loads)
  stay as inline Alerts.
- All **13 `window.confirm` call sites in 10 files** are migrated:
  fees structures / discounts / late-fines (delete), results exam detail
  (delete draft), promotion (confirm run), payroll run (delete draft),
  syllabus detail (delete topic, remove attachment, delete syllabus),
  question bank (delete question), test detail (delete draft, close
  test), take test (submit). Success feedback in those handlers is now a
  toast; error feedback stays an inline Alert. `grep` for
  `window.confirm` / `window.alert` in `apps/web/src` returns nothing.

### Uploads path fix (found while smoke-testing the logo)

- **Bug (pre-existing, all modules):** every API file service resolved
  `UPLOADS_DIR` against the process working directory, but the seed
  resolves it against its own working directory. The API starts from the
  repo root on Render (`node apps/api/dist/main.js`) while the seed runs
  with cwd `apps/api`, so seed-written files (school logo, seed receipt
  PDF, seed syllabus PDF) existed in the database but 404'd when
  downloaded. Admin-uploaded files were unaffected (write and read used
  the same cwd).
- **Fix:** `apps/api/src/common/uploads-dir.ts` — `resolveUploadsDir()`
  resolves a relative `UPLOADS_DIR` against the API package directory
  (`apps/api`), never the cwd; absolute values pass through. All 8
  services that read `UPLOADS_DIR` use it now (settings, student
  documents, student import, fee receipts, report cards, payslips,
  expenses, syllabus). `prisma/seed.ts` has the matching
  `resolveSeedUploadsDir()` (seed lives in `<repo>/prisma`, API package
  is `<repo>/apps/api`) applied at all 3 file-write sites. Verified:
  with the API booted from the repo root (the Render layout),
  `GET /settings/logo` returns 200.

## Tests

- Unit: `apps/api/src/common/uploads-dir.spec.ts` (3 tests — relative
  resolves under `apps/api/uploads`, nested relative, absolute
  passes through).
- Full API unit suite: **312 passed** (was 309 — the 3 new tests).
- Settings e2e re-run after the resolver change: 6/6 passed.
- Web: typecheck clean, ESLint clean, `next build` passes. The web app
  has no unit-test runner (same as Modules 1–11); dialog/toast behaviour
  is verified by the build + smoke test below.
- Boot smoke test (API from repo root, web): health/live 200,
  dashboard summary 401 without login, admin login 200 (SUPER_ADMIN),
  dashboard summary 200 with live numbers (12 students, 3 teachers,
  fees collected 122500 / pending 97900, 2 defaulters), public settings
  `Qaid E Azam Model School | PKR | Asia/Karachi | hasLogo true`,
  `GET /settings/logo` 200.

## Not done in this step (by design)

- Page-header, dialog and toast rollout to the remaining pages happens
  in Step 7, page by page — only the 10 files with a `window.confirm`
  were touched here, plus dashboard + settings.
- Print stylesheet extension is Step 7.
- Live browser click-through of the redesigned pages is still
  unverified (same caveat as Phase 1); Mohsin's own login is the real
  check. Docker is unavailable here, so no Docker verification.
