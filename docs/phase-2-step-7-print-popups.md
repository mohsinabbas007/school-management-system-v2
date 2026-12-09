# Phase 2 — Step 7: Print + popups polish

The final Phase 2 step: one shared print design and one shared
dialog/toast style applied everywhere, so every page prints like a school
document and every destructive action confirms the same way.

## What was built

### Shared print design

- `apps/web/src/components/ui/print-header.tsx` — new shared `PrintHeader`
  (print-only): the school logo (or GraduationCap fallback) + school name +
  address/phone/email from Settings, a document title + subtitle, and a
  footer with the print date. Used by every printable surface below.
- `apps/web/src/app/globals.css` — print stylesheet extended: the print
  header (navy `#0F2A44` rule, logo 44px), a fixed dated footer at the
  bottom of every printed page, and `break-after: avoid` on headings so a
  heading is never stranded from its content. The existing rules stay:
  A4 `@page`, app chrome + `.no-print` hidden, `.print-only` shown, light
  colours forced, table headers repeated, rows kept whole.
- Applied to: **admission forms** (student detail), **result cards**
  (results student page), **fee slips/invoices** (fees detail + fee
  collection report), **salary slips** (payslip detail), **expense reports**
  (expenses reports), **inventory invoices** (sale detail — new Print
  button next to the PDF download), **attendance reports** (attendance
  reports), and the **teacher profile** page. The ad-hoc per-page
  print-only headers (school name + "Printed <date>" + `<hr>`) are gone;
  every page now prints the same branded header and dated footer.

### Shared dialog / toast / page header

- `PageHeader` (Step 2) rolled out to every top-level list page that still
  had a hand-built header: Students, Classes, Attendance, Fees, Results
  (both the staff view and the student/parent "My results" view), Teachers,
  Expenses, Inventory, Syllabus, Online Tests, Users. Same title +
  description + actions as before, one component.
- The last two-click destructive confirms now use the shared
  `ConfirmDialog` + toast: student delete and student/teacher photo
  removal. Success feedback for those actions is a toast; errors stay as
  inline Alerts (the Step 2 rule). Verified: no `window.confirm` /
  `window.alert` remains anywhere in `apps/web/src`.

### Test fix (pre-existing, found by the final full run)

- `test/dashboard.e2e-spec.ts` hardcoded `workingDays: 6` / `percentage:
  33.3` for the student's month-to-date attendance — correct on Dec 8,
  wrong from Dec 9 (7 weekdays). It is now computed from the calendar
  (`workingDaysMonthToDate`), so the suite stays green on any day. No
  production code changed for this; the dashboard summary itself was
  already correct.

### README

- `README.md`: school name is now **Qaid E Azam Model School** (was the
  `[School Name]` placeholder) and the status line records Phase 2
  complete (Steps 1–7) with a pointer to `docs/phase-2-step-*.md`.

## Verification (final, whole Phase 2)

- Unit: **332/332, 29 suites**.
- E2E (full suite): **186/186, 16 suites** — auth, students, attendance,
  fees, results, teachers, expenses, inventory, syllabus, online tests,
  dashboard, settings, holidays, photos, classes-rename, rate-limit.
- Typecheck clean (API + web), web `eslint` clean, `nest build` and
  `next build` pass.
- Boot smoke test (API from the repo root, the Render layout; web):
  health/live 200, dashboard summary 401 without login, admin login 200,
  dashboard summary 200 with live numbers (12 students, 3 teachers, fees
  collected 122500 / pending 97900, 2 defaulters; today 2 present / 2 late
  / 8 unmarked), public settings `Qaid E Azam Model School | PKR |
  Asia/Karachi | hasLogo true`, `GET /settings/logo` 200,
  `GET /holidays` `[]`, 13 classes, and every top-level web page
  (`/login`, `/dashboard`, `/students`, `/classes`, `/attendance`,
  `/fees`, `/results`, `/teachers`, `/expenses`, `/inventory`,
  `/syllabus`, `/tests`, `/users`, `/holidays`, `/settings`) returns 200.
- Still unverified (as in Phase 1): live browser click-through of the
  pages (built/typechecked only) and Docker Compose (no Docker in this
  workspace).
