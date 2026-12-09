# Phase 3 — Polish + fixes (logo, Super Admin edit, premium UI, layout glitch)

Date: 2026-12-09. Built on top of Phase 2 (live on Render). This pass answers
Mohsin's feedback on the live Phase 2 app: the logo looked broken, the app did
not look modern/professional enough, buttons needed a modern UI/UX, editing
the Super Admin account did not work, and one screenshot showed a broken
narrow-strip layout.

No business logic, permissions, or data changed. No schema change, so no new
migration. All changes are in `prisma/seed.ts`, the API users module, and the
web app.

## 1. Logo — the real bug (highest priority)

**Root cause.** Render persists the Postgres database across deploys but wipes
the API disk. `seedSchoolLogo` returned early whenever `SchoolSettings.logoFileId`
was already set, so after the next redeploy the settings would still point at
a logo file that no longer existed on disk and the logo would break for good
(and stay broken — every later seed would return early again). The same
"record exists, file gone" pattern applied to two other seeded files.

**Fix — heal on seed (`prisma/seed.ts`, new `apps/api/src/common/seed-files.ts`).**
- New helper `ensureSeedFileOnDisk(uploadsDir, storageKey, regenerate)`:
  returns `'present'` when the file is on disk (the regenerate callback is
  never called), otherwise re-writes the bytes under the **same** storageKey
  and returns `'restored'`.
- `seedSchoolLogo`: if `logoFileId` is set but the FileObject record is gone,
  the pointer is cleared and the create flow runs; if the record exists but
  the file is missing on disk and it is the seed asset, the file is restored
  from `prisma/seed-assets/qaid-e-azam-model-school-logo.png` under the same
  storageKey; if it is a custom-uploaded logo, the seed logs a warning to
  re-upload in Settings. The seed never throws for a missing file.
- Same heal for the other seeded files: the Module 7 October electricity-bill
  receipt PDF (extracted `buildExpenseReceiptPdf()`) and the Module 9 "Term 2
  English workbook" attachment PDF (extracted `buildSyllabusWorkbookPdf()`).

**Fix — graceful fallback on the web (new `apps/web/src/components/ui/school-logo.tsx`).**
- Shared `SchoolLogo` component: renders the logo `<img>`, and on `onError`
  (404) swaps to the GraduationCap mark instead of a broken-image box. It
  resets on URL change so a fresh upload retries the image. Used in the
  sidebar, the login branding panel, the login card, and the print header.
- `useSchoolLogo()` now appends a version query (`?v=N`) bumped on every
  `refreshSettings()` (logo upload/delete), so a freshly uploaded logo is
  never served from a stale cached 404.

**Verification (fresh-disk simulation, re-run after a VM reset rebuilt the
dev DB from scratch).** Deleted all of `apps/api/uploads/*`:
`GET /api/v1/settings/logo` went 200 → 404; re-ran the seed; the seed logged
"School logo: missing file restored from seed asset", "Module 7: receipt PDF
restored", "Module 9: attachment PDF restored"; the logo file came back at
the **same** storageKey (`branding/fd012970-…-school-logo.png`, the key the
fresh seed created), and `GET /settings/logo` returned 200 again.
- Unit test: `apps/api/src/common/seed-files.spec.ts` (2 tests).

## 2. Super Admin edit — reproduced and fixed

**Reproduction (local dev API).** PATCH-ing the Super Admin's own account
(name-only, and with a password) returned 200 — the API update itself worked.
The real bug was the seed: `prisma.user.upsert` for the admin (and the
teacher, parent, and student seed accounts) overwrote `passwordHash` (and the
admin's first/last name) on **every** seed run, and Render runs the seed on
every API start (and on every wake from sleep on the free tier). Verified:
edited firstName to 'Boss' + changed password via the API (200), re-ran the
seed, then login with the changed password → 401, login with the seed
default → 200, firstName back to 'Super'. So every edit Mohsin made to the
Super Admin was silently reverted on the next Render restart — that is why
"Super Admin edit does not work".

**Fix — seed (`prisma/seed.ts`).** All five seed user upserts (Super Admin;
teacher `teacher@school.local`; parent `ahmed.khan@example.com`;
`makeTeacherUser` in Module 6; student logins in Module 10) now have update
branches that only set `role`, `isActive: true`, `deletedAt: null` — never
`passwordHash` or names. Create branches are unchanged, so a fresh database
still gets the documented defaults.

**Fix — self role change (`apps/api/src/modules/users/users.service.ts`,
`assertCanManageTarget`).** The method's own comment said "nobody may change
their own role", but the check sat after the Super Admin early return and
compared the target's *current* role against the actor's role, so it could
never fire: a Super Admin could demote their own account to Admin and lock
the school out of Super Admin functions. The check now runs first and
compares the *requested* role (`targetRole`) against the actor's role.
Kept rules: Admins still cannot manage Super Admin accounts; the last Super
Admin still cannot be deactivated.

**Fix — web self-edit flow (`apps/web/src/app/(app)/users/page.tsx`,
`apps/web/src/app/(auth)/login/page.tsx`).** Changing your own password
revokes your own refresh tokens server-side, so the session died confusingly
within 15 minutes. Now, when a Super Admin saves their own account with a
new password, the form sets a one-time `sessionStorage` flag, logs out
cleanly, and the login page shows "Your password was changed. Please log in
again with your new password." The role select is disabled on your own row
("You cannot change your own role"), and the Deactivate button is disabled
on your own row (the server already forbade self-deactivation).

**Verification.** After re-seed: login with the changed password → 200 with
firstName 'Boss'; login with the seed default → 401. Account restored to the
seed default afterwards for the smoke test.
- E2E test: `apps/api/test/auth.e2e-spec.ts`, "lets a Super Admin edit their
  own account, and refuses a self role change (Phase 3)" — name+phone edit
  persists, self role change → 403, own password change works and the old
  password stops working, credentials restored for the rest of the suite.

## 3. Layout glitch — root cause and fix

**Symptom (from Mohsin's screenshot).** A page rendered as a narrow white
strip with a teal button, the dark sidebar overlapping/cut off. No live
browser is available in this workspace, so the exact screenshot could not be
reproduced pixel-for-pixel. The cause class was identified by audit: grid
and flex children in this app mostly lacked `min-w-0`, so a child with a
wide minimum content (notably a Recharts `ResponsiveContainer` inside a
dashboard chart Card) can force its grid track wider than the viewport.
The page then scrolls horizontally; the sidebar is `fixed`, so it stays put
while the content slides under it — exactly the photographed strip.

**Fix — containment at the shell (`apps/web/src/app/(app)/layout.tsx`).**
- The app root now has `overflow-x-clip`: a wide child can never push the
  whole page into horizontal scroll again. `clip` (unlike `hidden`) creates
  no scroll container, so the sticky topbar and the fixed mobile drawer
  keep working, and inner `overflow-x-auto` table wrappers still scroll
  normally.
- The content wrapper and `main` both got `min-w-0` (flex items default to
  `min-width: auto` and refuse to shrink below their content).

**Fix — the concrete instances (`min-w-0` / `break-words`).**
- Dashboard: every Card in the charts grid and the today's-attendance grid,
  the side `aside`, the StatCard (long `Rs …` values now wrap instead of
  widening the 5-column KPI grid), and the recent-activity rows.
- Student profile: the details `dl` (`flex-1` without `min-w-0`) and every
  `Detail` value (`break-words`, so a long email/address cannot blow out
  its grid cell).
- Invoice page (`fees/[id]`): the line-items Card and the side column.
- Classes page: `ClassCard` root.
- Sidebar: the school-name span (`truncate` without `min-w-0` — "Qaid E
  Azam Model School" is long enough to overflow the 256px sidebar header).

## 4. Premium polish (not a re-skin)

- **Buttons (`components/ui/button.tsx`).** All variants now have an
  `active:` press state (darker shade + a subtle `active:scale-[0.98]`
  press) in addition to the existing hover, `focus-visible` ring, and
  disabled states. No default-browser look anywhere: the raw `<button>`
  elements found in the audit are intentional controls (attendance status
  pills, test question navigator, search-result rows, dialog/toast/sidebar
  backdrops) and are all styled; the 119 raw `<select>`s get their focus
  ring from the existing global `:focus-visible` rule in `globals.css`.
- **Sidebar.** Unchanged in structure (grouped nav, active teal pill, user
  card, collapse) — it was already right; only the logo fallback (item 1)
  and the name-truncation fix (item 3) were needed.
- **Dashboard.** StatCards already had icon chips and subtext; the polish
  here is the overflow hardening above plus wrapping money values.
- **Login page.** Card now uses `shadow-raised` for lift; the logo renders
  the GraduationCap fallback immediately (SSR) and swaps to the real logo
  once settings load, so there is no broken-image flash.
- **Tables, forms, dialogs, toasts, empty/loading/error states.** Audited:
  every table is already wrapped in `overflow-x-auto`; the shared
  `PageHeader` / `ConfirmDialog` / toast from Phase 2 are used consistently
  on the list pages (detail/form pages keep their own bespoke headers by
  design). No changes were needed here.
- Light and dark mode: all changes use the existing theme tokens
  (`bg-card`, `text-muted-foreground`, `--accent`, `shadow-card` /
  `shadow-raised`); no hard-coded colours were added. Keyboard
  navigation/labels/contrast are unchanged (focus rings, `aria-current`,
  `aria-pressed`, `role="alertdialog"` all preserved).

## Verification

- Root typecheck: clean (shared, API, web).
- Web ESLint: clean.
- `next build` + `nest build`: pass (all routes listed, shared builds).
- API unit tests: 334/334 (30 suites) — was 332, +2 new `seed-files` tests.
- API e2e suite: 187/187 (16 suites) — was 186, +1 new Super Admin self-edit
  test (auth e2e 14/14).
- Boot smoke test (dev API + web, fresh seed): API login 200, dashboard
  summary 200 — 12 students, 3 teachers, Dec fees collected 122500 /
  pending 97900 (minor units), expenses 50000, 2 defaulters; today 2 present /
  2 late / 8 unmarked (12 total), teachers 3/3 unmarked today (seed covers
  Dec 1–8); income-vs-expenses 12-month series; 6 notifications, 6 quick
  actions, 7 activity items. Public settings: PKR, Asia/Karachi, DD/MM/YYYY,
  hasLogo true, "Qaid E Azam Model School". Logo: 200, 356,579 bytes,
  image/png. Dashboard without login: 401. Web /login and /dashboard: 200.
  Login page SSR HTML renders the GraduationCap fallback (no broken-image
  flash) and swaps to the real logo once settings load.
- Logo heal + Super Admin persistence: re-verified live against the rebuilt
  dev DB as described in items 1–2.
- Not verified: Docker Compose (no Docker in this workspace), live browser
  click-through (no browser in this workspace), the live Render app (the
  local build must not touch it — publish via GitHub Desktop first).

## Environment note (2026-12-09, during this pass)

The VM was replaced mid-task: Postgres was down and the `sms` role plus
both databases were gone. Rebuilt per the Module 1 doc — role `sms`
(CREATEDB), databases `school_management` + `school_management_test`,
`npx prisma migrate deploy` (all migrations applied), `npm run prisma:seed`.
The dev database is therefore a fresh seed; the old dev admin edits made
during verification were lost with the old database and re-verified from
scratch (items 1–2 above).
