# Phase 5 — Logo reliability, dark scrollbars, layout, premium dashboard, print, sidebar, login

Built on top of Phase 4 (`f8a059e`). Mohsin's feedback after Phase 4 went
live: the sidebar scrollbar must not be white; the logo still did not show
after uploading; the narrow-strip layout glitch appeared again; dashboard
cards, print output, sidebar and login page all need to look more modern
and professional. He also said, plainly, "apna kaam dehan se karo" — do
the work carefully. This phase was verified in a real headless browser
(Playwright) against the production build, not just by reading code — and
that browser check caught two real bugs the code review had missed (see
§2 and §4).

## 1. Sidebar scrollbar is no longer white

`apps/web/src/app/globals.css` gained `.sidebar-scroll` (used by the
sidebar nav): Firefox `scrollbar-width: thin` + `scrollbar-color:
rgb(255 255 255 / 0.35) transparent`; WebKit 8 px, transparent track,
translucent-white thumb, brighter on hover. The global scrollbar is also
theme-aware now (thin, border-coloured thumb) in light and dark mode, so
the main content area looks intentional too. Verified visually: the
scrolled-sidebar screenshot shows the navy sidebar with no white strip.

## 2. The logo — the real root cause (found in the browser, not in code review)

**What Mohsin saw:** the Settings preview showed a broken image
("School logo" alt text) and "Change logo" stuck on a spinner, even
though `GET /api/v1/settings/logo` returned 200 with the real 356,579-byte
PNG from curl. Phase 4's DB persistence worked; the file was fine.

**The actual root cause:** Helmet sends
`Cross-Origin-Resource-Policy: same-origin` on every API response, and
the web runs on a *different origin* than the API (localhost:3000 vs
:3001 locally; two `onrender.com` subdomains live). The browser therefore
blocked the cross-origin `<img>` with
`net::ERR_BLOCKED_BY_RESPONSE.NotSameOrigin` — while curl, which does not
enforce CORP, happily returned 200. That is why the logo never displayed
in a browser in any phase, while every curl check said it worked. The
"cached 404" theory from Phase 3 was wrong.

**Fix:** `apps/api/src/modules/settings/settings.controller.ts`
`getLogo()` now sets `Cross-Origin-Resource-Policy: cross-origin` on the
logo route (the logo is public branding by design, so cross-origin
embedding is correct here). Helmet's default stays in place for
everything else. Profile photos were checked and are unaffected — they
load as blob URLs fetched with the API client, not as cross-origin
`<img>` tags.

**Verified in the browser:** after the fix the logo `<img>` loads with
`naturalWidth: 500`, zero failed requests, and the real shield logo
appears in the sidebar header, the Settings preview, and the login page.
An e2e assertion pins the header
(`apps/api/test/settings.e2e-spec.ts`).

### The rest of the logo hardening (Phase 5 1/6)

- `PublicSettings` gained `logoVersion` (settings `updatedAt` ms).
  The web no longer invents a version counter that resets to 0 on every
  page load (the Phase 3 flaw that let a cached 404 survive reloads);
  it uses the server version.
- `hasLogo` is now `logoFileId !== null || logoData !== null` (was
  FileObject-only, so a DB-only logo could read as "no logo").
- The logo controller sets `Cache-Control: no-store` *before* the
  service call, so 404s are never cached; success carries
  `public, max-age=86400, immutable` (safe because the URL carries the
  server version).
- `request` / `requestForm` / `requestBlob` in `api-client.ts` now use
  `AbortSignal.timeout(120_000)` with a friendly "timed out, server may
  be waking up" `ApiClientError` (code `TIMEOUT`, status 408), so no
  spinner can hang forever when the free-tier API is asleep.
- The Settings preview uses the shared `SchoolLogo` component (never a
  raw `<img>`), shows an instant local object-URL preview of the chosen
  file while uploading, and shows an "Uploading… if the server is waking
  up this can take up to a minute" hint while busy.

**Upload flow verified in the browser:** uploading a distinct test logo
via Settings updated the preview immediately (new `logoVersion`), the
spinner never stuck, the preview survived a page reload, and the logo
still served 200 after an API restart (DB persistence). The real seed
logo was then restored (byte-identical to the seed asset, 356,579 bytes).

## 3. Layout glitch — re-verified, no reproduction

Playwright width sweep over all 17 main routes at 380 / 768 / 1280 /
1600 px: **0 overflowing page/width combos** (`scrollWidth` never
exceeds `innerWidth`). The mobile drawer at 380 px opens as a proper
overlay with the logo and grouped nav — the "narrow strip" from his
screenshot does not reproduce on any page at any width. The screenshots
also settle what the strip most likely was: his first screenshot was
taken while the sidebar scrollbar was the white strip (complaint 1) on a
narrow viewport. Phase 3's `overflow-x-clip` + `min-w-0` containment
holds, and Phase 5 changed nothing that reintroduces overflow.

Two test-harness traps found while sweeping (not app bugs, but worth
recording so the next sweep does not repeat them):
- Starting the API with `NODE_ENV=production` over plain HTTP makes the
  refresh cookie `Secure`, so it is never sent and the session dies on
  reload. Local smoke servers must run the API without
  `NODE_ENV=production`.
- The refresh endpoint is rate-limited to 10 attempts / 15 min per IP,
  so a 68-navigation sweep trips 429s. Local smoke servers run with
  `THROTTLE_ENABLED=false` (the documented escape hatch).

## 4. Dashboard cards — premium pass, plus a real layout bug found

`apps/web/src/app/(app)/dashboard/page.tsx`:
- `StatCard` restructured (per-tone chip/bar/tint/dot): gradient tint
  wash, hover lift, icon chip scale on hover, hint under a divider with
  a tone-coloured dot; `PanelCard` wrapper (accent bar + tint wash) for
  the chart, attendance, attention, activity and quick-action panels;
  `NotificationRow` gained a kind pill; quick actions are a 2-column
  grid of icon-mapped buttons.
- **Bug found by screenshot:** the five KPI cards squeezed into the
  narrow main column, so money values wrapped mid-number
  ("Rs 1 / ,225 / .00") and hints truncated ("Active …"). Fixed by
  moving the stat grid to span the *full* content width above the
  main/side split (five columns only from `2xl`), with values
  `whitespace-nowrap` and breakpoint-sized (`text-xl sm:text-2xl
  2xl:text-[28px]`) so "Rs 1,225.00" fits at every width, and hints
  allowed to wrap instead of truncating. Same endpoints and numbers.
- Verified visually in light and dark mode at 1280 px: values read
  "Rs 1,225.00", "Rs 979.00", "Rs 500.00" with full hints.

## 5. Print — modern and clean

- `PrintHeader` restructured: meta block ("Printed on" date,
  right-aligned), 52 px logo, 20 px extrabold school name, doc panel
  with teal left border on `#f8fafc`.
- Print CSS: tinted uppercase table headers, hairline row separators,
  zebra rows, compact cell padding, `print-color-adjust: exact` on body,
  `.print-card` rounded borders, A4 margins.
- **Found by a print-media screenshot:** list pages printed their
  navigation buttons, filter forms and generate-invoices card. Fixed:
  `PageHeader`'s actions slot is now `no-print` everywhere (all 12
  usages pass buttons/links; the Print button itself lives in each
  printable page's own no-print row, so nothing printable was lost),
  and the fees page's generate-invoices card, filter form and transient
  notice are `no-print`. The fees list now prints as just the title and
  the clean invoice table.
- Known minor gap (not fixed): the Actions column ("View / Void" links)
  still prints inside list tables. Hiding it needs per-table classes
  across many pages; the table itself prints cleanly, so this is left
  for a later pass.

## 6. Sidebar — modern look

- Dark thin scrollbars (see §1); header sheen (`bg-white/[0.03]`),
  active item with a white left indicator bar + stronger shadow, group
  labels `tracking-[0.12em] text-white/45`, roomier nav spacing,
  desktop aside `border-r border-white/10 shadow-xl`, bottom toggle area
  with a "School Management System" caption. Phase 4's solid
  full-colour icon chips are unchanged. The top-right header (profile
  chip + theme toggle) is untouched and works with the sidebar.

## 7. Login page — premium redesign

- `AuthBranding` rewritten: soft teal/sky blurred glows over navy,
  larger logo tile (real logo now that §2 is fixed, GraduationCap
  fallback otherwise — never a broken image), feature list (Admissions,
  Attendance, Fees, Results, Payroll with icons), security footer.
- Login card: mobile brand row (`lg:hidden`), `rounded-2xl` card,
  `h-11` inputs, gradient navy→teal sign-in button, security note under
  the button. Responsive layout and dark mode verified by screenshot.

## Verification

- Unit tests: **348/348** (30 suites). E2E: **191/191** (16 suites).
- Root typecheck clean (API + web + shared). Web ESLint clean.
  (`npm run lint` at root still fails on the pre-existing API lint debt
  — 686 type-aware errors in files Phase 5 never touched; out of scope.)
- `nest build` and `next build` pass.
- Boot smoke test (production build, seeded DB): 12 students,
  3 teachers, Dec fees collected 122500 / pending 97900, expenses
  50000, 2 defaulters; today 2 present / 2 late / 8 unmarked; teachers
  3/3 unmarked (seed creates student attendance only — known);
  Mid-Term results distribution present; 10 activity items,
  6 notifications, 6 quick actions; income-vs-expenses chart 200 with
  a 12-month series; public settings PKR / Asia/Karachi / hasLogo true.
- Browser verification (Playwright, headless Chromium, production
  build): width sweep 17 routes × 4 widths = 0 overflows; logo
  `<img>` loads (`naturalWidth: 500`); logo upload flow (instant
  preview, reload, API restart); dark-mode dashboard; print-media fees
  list; mobile drawer at 380 px. Screenshots are in the session's
  working notes, not committed.

## Commits (on top of Phase 4 `f8a059e`)

- `fa25d58` Phase 5 (1/6) — logo reliability: server logoVersion,
  DB-only hasLogo, cache headers, 120 s request timeout, instant
  preview, SchoolLogo in Settings.
- `a631e3f` Phase 5 (2/6) — dark thin scrollbars + sidebar polish.
- `4557ce4` Phase 5 (3/6) — premium dashboard cards.
- `9644da3` Phase 5 (4/6) — modern print styles + premium login.
- `6797f5b` Phase 5 (5/6) — THE logo root cause (CORP
  `cross-origin` on the logo route) + KPI cards full-width, values
  never break mid-number.
- Phase 5 (6/6) — print: PageHeader actions + fees list controls are
  no-print; docs/phase-5.md.

## Environment note (for the next session)

This VM has no system PostgreSQL and apt is blocked by the egress
proxy. PostgreSQL 16.4 was compiled from source into `/opt/pg16`
(`./configure --prefix=/opt/pg16 --without-readline --without-icu
--without-llvm --without-perl --without-python --without-tcl`,
plus `contrib/citext` which the migrations need). The cluster lives in
`/home/pguser/pgdata` (user `pguser`, port 5432) and is started with
`/opt/pg16/bin/pg_ctl -D /home/pguser/pgdata -o '-p 5432 -k /tmp' -l
/home/pguser/pg.log start`. Prisma engines are pre-downloaded; source
`~/workspace/pg-env.sh` before Prisma/Jest commands. Never print or
record `.env` credential values.

## Still not verified

Docker Compose (no Docker in this workspace) and live browser
click-through of the live Render app — Playwright covered the local
production build only. The live logo fix (CORP header) deploys with
this phase; it must be confirmed on Render after the redeploy by
opening the live app in a real browser (curl returning 200 is *not*
sufficient evidence — that is exactly the mistake this phase
corrected).
