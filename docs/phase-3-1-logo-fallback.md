# Phase 3.1 — School Logo Fallback (Serve the Seed Asset When the Stored File Is Missing)

## Status

Implemented and verified locally 2026-12-09. **Not yet published** — the v5 archive
(`school-management-system-v5.tgz`) must be published via GitHub Desktop the same way as
v3/v4 so Render redeploys. Live Render verification is still pending after that deploy.

## Live evidence (the bug)

2026-12-09 ~15:45 +03, after Phase 3 was published and live:

- `GET https://sms-mohsin-school-api.onrender.com/api/v1/settings/logo` →
  `404 {"statusCode":404,"code":"NOT_FOUND","message":"The stored logo file is missing"}`
- `GET https://sms-mohsin-school-api.onrender.com/api/v1/settings/public` → 200 with
  `schoolName: "Qaid E Azam Model School"`, `currency: "PKR"`, `timezone: "Asia/Karachi"`,
  `hasLogo: true`.
- The web therefore shows the GraduationCap fallback icon instead of the real shield logo.

So the database says a logo exists, but the file is not on the API disk.

## Root cause — honestly unproven from outside

Phase 3 added a seed heal (`seedSchoolLogo` in `prisma/seed.ts`): on every seed run, a
missing logo file is restored from the repo asset `prisma/seed-assets/qaid-e-azam-model-school-logo.png`
under the same storageKey. **That heal works locally** — this pass deleted `apps/api/uploads/*`,
re-ran the seed, and it printed `School logo : missing file restored from seed asset` and restored
the file. So the heal logic itself is sound in this environment.

Why it did not take effect on Render is **not proven from outside** — there is no access to
Render logs, the Render deploy output, or the running container. Hypotheses only (not facts):

- the seed step failed or was skipped on that deploy;
- the API started serving before the seed finished, and the logo stayed broken afterwards;
- the asset path resolved differently in the Render build;
- the heal condition missed the record (it only matched `originalName === asset name`).

Phase 3.1 is designed so the logo works **regardless of which of these it was**: the API no
longer depends on the heal having run. The heal is also broadened (below) as a second layer.

## The fix

### 1. Service-level fallback — `SettingsService.getLogo()` (`apps/api/src/modules/settings/settings.service.ts`)

When the stored logo file is missing on disk:

- If the FileObject is the **seeded** logo, serve the seed asset from the repo instead of
  404ing. The asset ships with the deploy, so it survives the ephemeral-disk wipe.
- If it is a **custom-uploaded** logo, keep the 404 (the web already falls back to the
  GraduationCap icon) — a custom logo must never be silently replaced by the school shield.
- If the asset itself is missing, keep the 404. `readSeedLogoAsset()` never throws.

The seeded logo is identified by `isSeededLogoFile()` (`apps/api/src/common/seed-files.ts`):
`file.originalName === 'qaid-e-azam-model-school-logo.png'` **OR**
`file.storageKey` ends with `'-school-logo.png'` (the suffix the seed generates:
`branding/<uuid>-school-logo.png`). Both signals matter: the name can be changed by a
later re-seed, and the storageKey is what the seed actually generates.

`readSeedLogoAsset()` resolves the asset robustly from the compiled API, mirroring how
`prisma/seed.ts` `readLogoAsset()` does it. Candidates, in order:

1. `path.resolve(__dirname, '..', '..', '..', '..', 'prisma', 'seed-assets', <asset>)` —
   works from both `apps/api/dist/modules/settings/` (compiled) and
   `apps/api/src/modules/settings/` (source), both four levels below the repo root;
2. `<cwd>/prisma/seed-assets/<asset>` — process started from the repo root (Render);
3. `<cwd>/../prisma/seed-assets/<asset>` — process started from `apps/api` (local dev/tests);
4. `<cwd>/../../prisma/seed-assets/<asset>` — defensive extra level.

The fallback returns the asset's real path (the controller streams `file.filePath`), with
`mimeType: 'image/png'` and `sizeBytes` from the asset bytes. It does **not** write the
asset back to disk — the seed heal owns restoring files; the fallback only serves.

### 2. Broadened seed heal — `seedSchoolLogo()` (`prisma/seed.ts`)

The heal condition changed from `file.originalName === assetName` to
`isSeededLogoFile(file)` (originalName OR the `-school-logo.png` storageKey suffix), so a
heal is no longer missed when the name was changed. The custom-logo warning branch is
unchanged: a missing custom logo is logged and left for re-upload.

### 3. Tests

`apps/api/src/modules/settings/settings.service.spec.ts` (unit, mocked Prisma, real temp
uploads dir, real seed asset):

- (a) stored logo file present → served from disk;
- (b) seeded logo file missing, asset present → asset bytes served (PNG magic bytes,
  356,579 bytes);
- (c) custom logo file missing → 404 `The stored logo file is missing`;
- (d) storageKey ends with `-school-logo.png` but `originalName` differs → asset served;
- `isSeededLogoFile` predicate tests (name match, suffix match, custom no-match);
- `readSeedLogoAsset` finds the repo asset from the source tree.

`apps/api/test/settings.e2e-spec.ts` (new test, last in the suite): a FileObject row
pointing at a seeded-style storageKey with **no file on disk** → `GET /settings/logo`
returns 200, `image/png`, 356,579 bytes, PNG magic bytes; logo removed afterwards.

## Verification (local, 2026-12-09)

| Check | Result |
| --- | --- |
| API typecheck (`tsc --noEmit`) | Clean |
| Web typecheck (`tsc --noEmit`) | Clean |
| Unit tests | **342/342 passed** (Phase 3: 334; +8 new) |
| E2E tests | **188/188 passed**, 16 suites (Phase 3: 187; +1 new) |
| API build (`nest build`) | Pass |
| Web build (`next build`) | Pass |
| Lint on the changed src files | Clean. Note: the repo-wide `npm run lint --workspace=apps/api` fails on a **pre-existing** config/script mismatch (the eslint config ignores `test/**`, so the `{src,test}` glob errors), and a whole-`src` lint reports 683 errors in untouched files too. Both pre-date this change; no file touched here adds a lint error. |

Boot smoke test (compiled API, `node apps/api/dist/main.js` from the repo root, dev DB):

- **Fresh-disk check 1 — seed heal:** deleted `apps/api/uploads/*`, re-ran the seed.
  Seed printed `School logo : missing file restored from seed asset`; the file was back on
  disk. `GET /settings/logo` → **200, image/png, 356,579 bytes**,
  md5 `7b5489e9f607cdce72c68159223bed75` (identical to the seed asset).
  `GET /settings/public` → `hasLogo: true`. `GET /dashboard/summary` without login → **401**.
- **Fresh-disk check 2 — the new fallback (key behaviour):** stopped the API, deleted the
  logo file again **without** re-running the seed, restarted only the API.
  `GET /settings/logo` → **200, image/png, 356,579 bytes**, md5 identical to the asset —
  while `apps/api/uploads/branding/` was still **empty (0 files)**, proving the response
  came from the fallback, not a restored file. `GET /settings/public` → `hasLogo: true`.
  `GET /dashboard/summary` without login → **401**. Admin login → 200.
- After the smoke test the seed was re-run once more to leave local dev uploads healthy.

Environment note: the dev/test databases had no tables (fresh VM). Migrations were applied
with the documented Prisma engine workaround (`docs/module-1-authentication.md`: cached
engines in `~/.cache/prisma`, `PRISMA_GENERATE_SKIP_AUTOINSTALL=true`,
`PRISMA_SCHEMA_ENGINE_BINARY` / `PRISMA_QUERY_ENGINE_LIBRARY` /
`PRISMA_QUERY_ENGINE_BINARY`, `CHECKPOINT_DISABLE=1`); 16/16 migrations applied to both
`school_management` and `school_management_test`. Two stale dev servers from earlier
sessions (a `nest start --watch` and a compiled API on port 3001) were stopped for a clean
smoke test; the `next dev` server on port 3000 was left running.

## Not verified

- **Live Render** — the fix is local only. After publishing v5, re-check
  `GET https://sms-mohsin-school-api.onrender.com/api/v1/settings/logo` (expect 200,
  356,579 bytes) and the login page/sidebar logo.
- Live browser click-through, Docker Compose (no Docker in this workspace).

## Deploy

Publish `school-management-system-v5.tgz` exactly like v3/v4: extract over the local
`school-management-system-v2` folder (Replace all), commit in GitHub Desktop, push;
Render auto-redeploys (~10 min). Then verify the live logo endpoint as above.
