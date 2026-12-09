# Phase 2 — Step 1: Pakistan settings & branding

**Status: complete and verified, 2026-12-09.** First step of the approved
Phase 2 Pakistan customisation (see
`workspace/goals/school-management-system-build/files/school-management-system-phase-2-design.md`).

## What changed

### Currency, locale and timezone

- `packages/shared/src/index.ts` — `formatMoney()` now maps locale by
  currency (`PKR` → `en-PK`, `USD` → `en-US`, `GBP` → `en-GB`, `EUR` →
  `de-DE`, `SAR` → `en-SA`, `AED` → `en-AE`, `INR` → `en-IN`, fallback
  `en-US`) and **forces 2 fraction digits**. Node's ICU data renders PKR
  with 0 fraction digits, so without this Rs 125.50 displayed as "Rs 126"
  and 1 minor unit as "Rs 0". Verified: `formatMoney(1250000, 'PKR')` =
  "Rs 12,500.00" (the space after "Rs" is a non-breaking space U+00A0).
- Seed defaults are now `SCHOOL_NAME='Qaid E Azam Model School'`,
  `CURRENCY='PKR'`, `TIMEZONE='Asia/Karachi'`, date format stays
  `DD/MM/YYYY`. `.env` and `.env.example` updated to match
  (`SEED_SCHOOL_NAME`, `SEED_CURRENCY`, `SEED_TIMEZONE`) — the seed reads
  these env vars first, so the code defaults alone did not apply until the
  workspace `.env` was updated. On Render the env vars are not set, so the
  code defaults apply there.
- The seed's settings upsert is **placeholder-aware**: it only migrates
  values still holding Phase 1 placeholders (`[School Name]`, `USD`,
  `Asia/Riyadh`). An admin's own Settings edits survive redeploys, because
  Render runs the seed on every API start. Verified by re-running the seed
  after the migration: the row now reads `Qaid E Azam Model School | PKR |
  Asia/Karachi`.
- All 20 demo guardian/vendor phone numbers in the seed changed from `+966`
  to `+92`; seed receipt PDF says "Amount: Rs 450.00" and uses the school
  name in both seed PDFs; discount and late-fine comments say Rs.

### School contact details (new Settings fields)

- Migration `20261209100325_phase2_pakistan_settings` adds nullable
  `address`, `phone`, `email` (TEXT) to `school_settings`. These are the
  "ETC" of the design doc — shown on invoices, receipts and print headers
  in later steps.
- `PublicSettings` now includes `hasLogo`, `address`, `phone`, `email`;
  `UpdateSettingsInput` accepts the three contact fields.

### School logo

- The real logo (`workspace/user/media_library/image/Logo1.png`, green/gold
  shield, 500×473 PNG, 356 KB) is copied into `prisma/seed-assets/` so the
  seed is self-contained. The seed's new `seedSchoolLogo(adminId)` helper
  copies it to `uploads/branding/`, creates a `FileObject`, and sets
  `logoFileId` only when null (so an admin-uploaded logo is never
  overwritten). If the asset is missing the seed warns and continues.
  Verified: after seeding, `file_objects` holds the 356,579-byte PNG and
  `school_settings.logoFileId` is set.
- API (`apps/api/src/modules/settings/`):
  - `GET /settings/logo` — public, streams the logo (`Cache-Control:
    public, max-age=3600`), 404 when none.
  - `POST /settings/logo` — SUPER_ADMIN/ADMIN, JPG/PNG only, max 2 MB
    (`validateLogoFile`, exported for tests); stores under
    `uploads/branding/`, creates a `FileObject`, audit-logs `LOGO_UPLOADED`
    (the old logo is unlinked, its file kept — same pattern as
    expense-receipt removal).
  - `DELETE /settings/logo` — unlinks and audit-logs `LOGO_REMOVED`.
- Web:
  - `settings-context.tsx` — fallback is now Qaid E Azam / PKR /
    Asia/Karachi; new `refreshSettings()` and `useSchoolLogo()` (logo URL
    or null).
  - Logo appears in the sidebar header (replacing the GraduationCap icon
    when present), the login page branding panel and above "Welcome back"
    on the login card.
  - New Settings page (`apps/web/src/app/(app)/settings/page.tsx`,
    admin-only, linked from the sidebar): School section (name, logo
    upload with preview + remove, address, phone, email), Pakistan
    localisation section (currency, timezone, date format, plus an "Apply
    Pakistan preset" button — PKR / Asia/Karachi / DD/MM/YYYY), Invoicing
    section (receipt footer, invoice due days). Success/error use the
    `Notice` pattern from the Users page.
  - `api-client.ts` — `PublicSettings` extended, new
    `UpdateSettingsPayload`, `settingsLogoUrl()`, `getSettings()`,
    `updateSettings()`, `uploadLogo()`, `deleteLogo()`.

## Known limits (by design)

- **Render free tier:** uploads live on the API disk, so the logo (like any
  upload) disappears on redeploy; the seed re-seeds the bundled logo on
  every start, so the school logo itself survives. S3-backed storage is a
  later step if Mohsin wants uploads to be permanent.
- **Fee amounts:** unchanged demo amounts. Real PKR fee amounts per class
  still come from Mohsin (Step 3).
- **Holidays:** none seeded (Step 4).

## Tests

- Unit: `apps/api/src/common/format-money.spec.ts` (4 tests — PKR
  formatting, incl. the fraction-digit fix) and
  `apps/api/src/modules/settings/settings.service.spec.ts` (6 tests —
  `validateLogoFile` accept/reject cases, `getPublic` mapping incl.
  `hasLogo`).
- E2E: `apps/api/test/settings.e2e-spec.ts` (6 tests — public settings with
  Pakistan defaults + contact details, logo 404 before upload, PATCH
  validation + role 403, Pakistan preset PATCH, logo upload → download →
  removal round-trip, upload validation + role 403).
- Full API unit suite: **309 passed, 25 suites** (was 299 — the 10 new
  tests above).
- Typecheck clean (API + web); `nest build` and `next build` pass.

## Verification notes

- E2E suites are self-contained: each creates its own settings rows, so the
  seed default change does not break them. One gotcha found while writing
  this suite: the app reads `DATABASE_URL` from `process.env`, so the spec
  must set `process.env.DATABASE_URL = TEST_DATABASE_URL` before booting
  the app (as the other suites do) — without it the app silently reads the
  dev database.
- Existing unit specs referencing "Grade 1" (9 files, 37 occurrences) are
  untouched; they are updated in Step 3 with the class rename.
