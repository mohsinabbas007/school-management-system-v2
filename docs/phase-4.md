# Phase 4 — Logo persistence, top-right profile, solid sidebar icons, premium dashboard, email edit, edit/delete everywhere, spec-gap audit

Date: 2026-12-09. Built on top of Phase 3.1 (commit `4e717c4`, never published
— this phase includes the 3.1 seed-asset logo fallback, so publish ONE archive
with everything). This pass answers Mohsin's feedback on the live Phase 3 app:
the logo still showed the fallback icon and his own logo upload did not stick;
the Super Admin chip sat at the bottom of the sidebar instead of the top
right; sidebar icons were thin outlines; the dashboard still did not look
modern enough; the admin email would not change from Edit; Edit/Delete
options seemed missing everywhere; and "boht kuch miss hai".

## 1. Logo — persists in the database (the real fix)

**Root cause (reproduced locally).** Render persists the Postgres database
across deploys but wipes the API disk on every restart. A custom-uploaded logo
lived only as a file under `uploads/branding/` while the database kept the
pointer — so after the next restart the pointer aimed at a file that no longer
existed, and the upload was "lost". The Phase 3.1 fallback only covered the
SEEDED logo (identified by its `-school-logo.png` name); a custom logo still
disappeared. The Settings page also previewed the logo from a raw,
unversioned URL, so a stale cached 404 could survive a successful upload.

**Fix — `SchoolSettings.logoData` + `logoMimeType` (migration
`20261209131034_phase4_logo_db_persistence`).**
- Upload stores the bytes in the database in the same transaction as the
  file record (JPG/PNG only, 2 MB limit, audit-logged, unchanged).
- `getLogo()` serves, in order: the database bytes when present, the stored
  file on disk, then the seeded-asset fallback (3.1) for the seeded logo.
  Custom logos still 404 when truly absent — there is nothing to fall back to.
- `deleteLogo()` clears the database bytes too. `getFull()`/`update()` strip
  `logoData` from JSON responses (new `stripLogoData()` helper) so the settings
  API never serialises a 2 MB Buffer.
- The seed stores the logo bytes at seed time and backfills the seeded logo's
  database copy on heal — only when the current logo IS the seeded logo (a
  custom logo's bytes are unknowable after a disk wipe).
- The Settings preview now uses the versioned `useSchoolLogo()` URL, so a
  fresh upload is never hidden behind a stale cached 404.
- `DownloadableFile` gained optional `bytes?: Buffer`; the settings controller
  sends `file.bytes` directly when present.

**Verification (end-to-end reproduction on the dev API).** Uploaded the seed
logo PNG (201), deleted the stored file from disk, `GET /settings/logo` still
200 with the same 356,579-byte PNG — the database copy served it. Fresh-disk
seed run logged "missing file restored from seed asset" and "database copy
backfilled from seed asset", `logoData` length 356579, `GET /settings/logo`
200. New e2e test in `test/settings.e2e-spec.ts` (upload → delete file → logo
still 200; the settings API never leaks `logoData`). New unit tests in
`settings.service.spec.ts` (16/16).

## 2. Top-right profile

**Fix (`apps/web/src/components/layout/topbar.tsx`, `sidebar.tsx`).** A proper
top header bar now shows the current user at the top right: initials avatar +
name + role, with a dropdown menu (Change password → `/change-password`,
Settings → `/settings` for admins, Log out). The dropdown closes on outside
click or Escape. The user card and Log out button were removed from the
sidebar bottom — only the collapse toggle stays. Logout behaviour is
unchanged; the mobile drawer is unchanged.

## 3. Sidebar icons — solid, full colour

**Fix (`sidebar.tsx`).** Every nav icon now sits on a solid full-colour chip,
one colour per group (teal Main, sky Academics, amber Finance, violet Admin),
with a white, bolder glyph (`strokeWidth={2.25}`). The active item is clearly
highlighted. Labels stay readable in light and dark mode.

## 4. Dashboard — premium redesign

**Fix (`apps/web/src/app/(app)/dashboard/page.tsx`).** Same endpoints, same
live numbers, new presentation: premium KPI cards (solid colour chip per
card, top accent bar, `text-3xl font-extrabold` value, hover lift), icon
chips on the chart and attendance cards, colour-coded attention dots by
notification kind (defaulters/fees-due/payroll rose, low-stock amber,
attendance/marking sky, leave/expense violet, default teal), and
hover-accent quick actions. Light + dark.

## 5. Email edit + edit/delete audit

**Root cause (email).** The Users `EditUserForm` schema had NO email field
(firstName/lastName/phone/role/password only), and `UsersService.update()`
ignored `dto.email` even though the DTO accepts it — so an admin's email
could never be changed from the UI.

**Fix (email).** The service now handles `dto.email` (trimmed,
case-insensitive uniqueness check via the citext column, 409 on clash, audit
before/after includes email). Editing your own email keeps the session —
access tokens carry the user id, not the email — and the form calls
`refreshUser()` after a self email change. The shared `updateUserSchema`
gained `email`, the web `UpdateUserPayload` gained `email?`, and the edit
form gained the email field with validation and a self-edit note. New unit
tests (users 10/10) and a new e2e test in `test/auth.e2e-spec.ts`
(duplicate → 409, change sticks, old email 401, new email logs in).

**Audit result.** The APIs already existed for almost everything — the gap
was the UI. Every list page now has a visible Actions column. Financial and
academic records are NEVER hard-deleted; where a true delete is unsafe the UI
shows the correct action (Deactivate / Void) clearly labelled. New shared
`ReasonDialog` + `useReason()` (`components/ui/reason-dialog.tsx`) collects a
required, audit-logged reason for voids/cancellations.

| Page | Actions now visible |
| --- | --- |
| Students | View / Edit / Deactivate-Reactivate |
| Teachers | View / Edit (`?edit=1`) / Remove (soft-delete, hidden when LEFT); detail page gains a profile edit form (designation, joining date, bank details, status) and a Remove button |
| Users | Edit (now with email) / Deactivate-Reactivate (self-deactivation blocked) |
| Fees | View / Void (audited reason, managers only, non-VOID only) |
| Expenses | View / Void (audited reason, recorders only, non-VOID only) |
| Inventory items | View / Edit (`?edit=1`) / Deactivate-Reactivate; detail page gains an edit form (name, type, category, description) |
| Purchases | View / Cancel when PENDING (audited reason) |
| Sales | View / Void when COMPLETED (audited reason) |
| Online tests | View / Reports / Edit + Delete when DRAFT only |
| Syllabus | View / Edit / Delete |
| Results (exams) | View / Delete when DRAFT only |
| Classes | Rename (inline name + level form) next to Delete; subject chips gain Edit; sections gain Edit + Delete; assigned subjects gain Edit (teacher, max/pass marks) |

`?edit=1` auto-open uses `window.location.search` in a client-only effect,
not `useSearchParams` (which would need a Suspense boundary at build time).

## 6. "Boht kuch miss hai" — spec-gap audit

Compared every page against the Phase 1 spec (`docs/module-*.md`) and the
Phase 2/3 docs. What was checked and found present: all routes, no
TODOs/placeholders anywhere, Print on payslips, report cards, fee and sale
invoices and student profiles, Edit/Delete on users, holidays, questions,
fee structures/discounts/late-fines, expenses categories/vendors, and the
Settings logo upload + Pakistan preset.

Three real gaps found — all the same shape (the API endpoint existed, the web
UI never exposed it) — and fixed in this phase:
- **Subjects** could be created and deleted but never edited. Added
  `updateSubjectSchema` to shared, `api.updateSubject`, a Pencil button per
  subject chip and an inline edit form (name, code, core flag).
- **Sections** could be added but never edited or removed (the sections table
  had no Actions column at all, though `updateSection`/`deleteSection`
  existed in the client). Added Edit (the section form now takes an optional
  section and PATCHes in edit mode) and Delete (confirm dialog; the API
  refuses when students are still in the section).
- **Class-subject assignments** could only change by Remove + re-assign.
  Added `api.updateClassSubject` and an inline Edit panel (teacher, max
  marks, pass marks) per assigned row.

**Still needs Mohsin (not invented, not fixed by code):** real PKR fee amounts
per class (new classes still carry Class-1 demo amounts marked DEMO); subjects
for Play-Group, Nursery, K-G and Class-7–10; real holidays to add (none
seeded); the admin password change (still unconfirmed — the default password
is in the public GitHub repo/README, and since Phase 3 the change finally
sticks, so change it right after this goes live). Older open follow-ups:
leave entitlement balances (needs a policy decision), bank-details at-rest
encryption, recurring expenses, per-account rate limiting, breached-password
check.

## Verification (2026-12-09, local)

- Root typecheck clean (API + web + shared). Web ESLint clean on all changed
  files; web `lint` workspace passes.
- Root build passes (`next build` + `nest build` + shared `tsc`).
- Unit tests: **347/347 passed** (30 suites) — was 342, +5 new (2 logo, 3 email).
- E2E tests: **190/190 passed** (16 suites) — was 188, +2 new (logo
  persistence across file deletion, email edit incl. uniqueness + self-edit).
- Boot smoke test on the dev API (watch mode, seeded DB): health live/ready
  200; public settings PKR / Asia/Karachi / DD/MM/YYYY / hasLogo true /
  "Qaid E Azam Model School"; `GET /settings/logo` 200, 356,579 bytes;
  dashboard without login 401; admin login 200; dashboard summary live
  numbers — 12 students, 3 teachers, Dec fees collected 122500 / pending
  97900, expenses 50000, 2 defaulters; today 2 present / 2 late / 8
  unmarked; Mid-Term avg 65.05, 10 passed / 2 failed; 12-month
  income-vs-expenses series (4 months in the seeded window), 10 activity
  items, 6 notifications, 6 quick actions; web `/login` 200.
  Note: teacher attendance today shows 3 unmarked, not 3 present as in the
  Dec 8 check — the seed creates student attendance only, never teacher
  attendance; the Dec 8 "3/3 present" came from attendance marked during
  that session's testing. Phase 4 touched no dashboard or attendance code.
  (One transient dev-server 500 on `/login` during the check — the next
  request returned 200; the production `next build` passes.)

**Known pre-existing debt, not a Phase 4 regression.** `npm run lint` at the
root still fails on the API workspace: 686 type-aware ESLint errors, all in
files Phase 4 never touched (identical to commit `4e717c4` — e.g.
`payroll.service.ts`, `students.service.spec.ts`, `users/dto/users.dto.ts`)
and with the ESLint configs untouched by this phase. Three errors that WERE
in Phase 4's touched files were fixed in commit `83e91ca` (the `_logoData`
rest-destructures, the nested `expect.objectContaining` in the email spec,
an unused `ext` lookup). Cleaning the whole backlog is out of scope here.

**Not verified (as before):** live browser click-through of the pages
(built/typechecked only), Docker Compose (no Docker in this workspace), the
live Render app (deploys only when Mohsin publishes).

## Commits (on top of `4e717c4`, none pushed)

- `b76e43f` Phase 4 (1/5): school logo persists in the database
- `678a2c6` Phase 4 (2/5): user email is editable
- `e06364e` Phase 4 (3/5): top-right profile, solid sidebar icons, premium dashboard
- `80266db` Phase 4 (4/5): edit/delete actions on every list page
- `5bf6dfc` Phase 4 (5/5): spec-gap audit fixes — subjects, sections, assignments
- `83e91ca` Phase 4: lint fixes in touched API files

## Publish (for Mohsin)

Publish ONE fresh archive via GitHub Desktop (Replace all in the
`school-management-system-v2` folder, commit, push) — it contains Phase 3.1
+ all of Phase 4. Do NOT publish the old v5 archive separately. Render
redeploys automatically (~10 min). After it goes live, check: the real shield
logo in the sidebar/login/print header, the user chip at the top right, solid
sidebar icons, the new dashboard, an email edit that sticks, and Edit/Delete
actions on the list pages. Then change the admin password in
Settings → Users — it sticks now.
