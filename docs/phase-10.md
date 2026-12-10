# Phase 10 — refresh/session fix, login redesign, dashboard redesign

Date: 2026-12-10. Builds on Phase 9 (`8eb20cd`). Four commits: refresh fix,
login redesign, dashboard redesign, this doc. Supersedes the v11 archive:
Mohsin must **not** publish v11 separately — Phase 10 ships in the next
archive (expected v12) together with Phases 7+8+9+10.

## 1. Refresh bug — root cause and fix (done first)

### Symptom

After logging in, refreshing the page sent Mohsin back to the Login Page.
Refresh must not log him out.

### Root cause

The refresh-token cookie was `SameSite=Lax`
(`apps/api/src/modules/auth/auth.controller.ts`, `refreshCookieOptions()`).
The web app and the API run on **different origins** — on Render they are
different sites (`sms-mohsin-school-web.onrender.com` vs
`sms-mohsin-school-api.onrender.com`; `onrender.com` is on the Public Suffix
List) — so a Lax cookie was never sent with the cross-site fetch to
`POST /auth/refresh`, and the browser did not even store it in that context.
Every page reload therefore looked logged-out and the user landed back on
the login page. Locally the bug never showed: `localhost:3000` →
`localhost:3001` is same-site, so Lax worked there.

### Reproduction (Playwright, headless Chromium, production builds)

Web on `http://127.0.0.1:3000`, API on `http://localhost:3001`
(cross-site, like Render). **Before the fix:** login OK → dashboard, but
**zero refresh cookies stored**, reload on `/dashboard` → `/login`, reload on
`/students` → `/login`. Same-site control (web on `http://localhost:3000`):
cookie WAS stored (`sms_refresh_token@localhost`, `SameSite=Lax`) — confirming
the diagnosis. The login response's Set-Cookie was verified by curl:
`sms_refresh_token`, `Max-Age=2592000; Path=/api/v1/auth; HttpOnly;
SameSite=Lax`.

### Fix (commit `2708f59`)

- `auth.controller.ts`: production defaults to `SameSite=None; Secure` (a
  None cookie is only accepted with Secure, and Render is HTTPS);
  development default stays Lax + non-secure (correct for same-site
  localhost). Both knobs are env-overridable
  (`REFRESH_COOKIE_SAMESITE=none|lax`, `REFRESH_COOKIE_SECURE=true|false`).
  No `render.yaml` change needed — `NODE_ENV=production` already selects the
  cross-site behaviour on Render.
- **Remember me implemented properly** (the reference login has it; it did
  not exist before): persistent 30-day cookie when checked (default),
  browser-session cookie (no Max-Age) when unchecked, encoded in the cookie
  NAME (`sms_refresh_token` vs `sms_refresh_token_session`) so a refresh
  re-sets the same kind it read — no schema change; logging in with the
  other choice clears the stale cookie; logout clears both names.
- `api-client.ts`: the 401 retry now also fires without an in-memory access
  token, so a protected fetch racing the AuthProvider mount refresh silently
  refreshes instead of failing. The refresh call itself runs with
  `retry=false`, so this cannot loop.
- Shared `loginSchema` + API `LoginDto` gained optional `rememberMe?:
  boolean`; web `api.login(email, password, rememberMe)` and
  `AuthContext.login` pass it through; the login page has a Remember me
  checkbox (default checked) on a row with Forgot password?.
- Security unchanged: httpOnly refresh tokens, rotating tokens with reuse
  detection, 15-minute access token. Nothing was weakened to fix this.

### Regression tests

- New `apps/api/src/modules/auth/auth.controller.spec.ts` (7 tests); auth
  unit tests 19/19 (3 suites).
- Auth e2e **20/20** incl. 5 new Phase 10 tests: reload regression — refresh
  with only the cookie issues an access token that `/auth/me` accepts;
  persistent cookie has `Max-Age=2592000`; session cookie has no Max-Age;
  session refreshes as session; logout clears both. (Express `clearCookie`
  emits `Expires=Thu, 01 Jan 1970`, not `Max-Age=0` — the e2e assertions
  check the Expires header.)

### Browser proof (after rebuild + restart)

Login OK, refresh cookie IS now stored (`sms_refresh_token@localhost`),
reload on `/dashboard` → stays on `/dashboard`, reload on `/students` →
stays on `/students`, browser close + relaunch with the same Playwright
profile → still on `/dashboard`. Re-proven on the final servers after the
dashboard rebuild: `refresh-proof.mjs` → `PASS: session survives reload`.
Screenshot `/tmp/pwtest/refresh-proof.png` shows the Students page fully
rendered after reload (12 students, logo in sidebar, Super Admin chip
top-right).

## 2. Login page redesign (commit `1bb285e`)

Reference: `workspace/user/media_library/image/image-ab33f8c3.png` (split
layout, illustration left, form right, logo + "UNIVERSITY NAME" + "STUDENT
PANEL", Enrollment number + Password, Remember me, Forgot Password, blue
Sign in button). Adapted, not copied:

- New `apps/web/src/components/layout/auth-illustration.tsx`: original
  inline-SVG education illustration in brand colours (navy `#0F2A44`, teal
  `#0E7C7B`, sky, amber) — graduation cap over a monitor showing a small bar
  chart, open book, diploma scroll, two small figures — drawn from scratch,
  no copied art, no external image.
- `auth-branding.tsx` rewritten: light split-layout panel (soft sky/teal
  gradient; deep navy gradient in dark mode) with the illustration, school
  name + logo at top, headline "Admissions, attendance, fees, results and
  payroll — in one secure place.", subline, trust row (Role-based access ·
  Audited changes). The old navy panel with feature list was removed.
- Login page header: centred logo (size-20), "Qaid E Azam Model School",
  "SCHOOL PORTAL" accent label, "Welcome back", "Sign in with your school
  email and password." The old mobile brand row was removed (the card now
  carries logo + name). Sign in button got explicit `text-white` (dark-mode
  contrast fix found in screenshots).
- **Kept exactly:** email + password (our auth is email-based — NOT switched
  to enrollment number), Remember me, Forgot Password flow, error states,
  Sign in action. Responsive (stacks on mobile), correct in dark mode.

Verified in Playwright at 380/1280/1600, light + dark
(`/tmp/pwtest/login-{380,1280,1600}-{light,dark}.png`): split layout with
illustration left and form right, real logo, school name, SCHOOL PORTAL
label, Email/Password, Remember me (checked) + Forgot password?, Sign in
button; mobile stacks cleanly. Dark mode correct.

## 3. Dashboard redesign (commit `6d590ef`, this doc is the 4th commit)

Reference: `workspace/user/media_library/image/image-fa7cf480.png`
("Bright Future Academy" admin dashboard). The LAYOUT STYLE was adapted;
their branding ("Bright Future Academy", "Mr. Ali"), their numbers and
their typos were not copied.

### New API data (same endpoint, same role scoping)

`GET /api/v1/dashboard/summary` gained, all nullable per role (see
`packages/shared/src/index.ts`):

- `totals.classes`, `totals.subjects`, `totals.feesOverdueMinor`
  (admin only; overdue from the existing finance figures).
- `topClasses` — top 5 classes by average % in the latest published exam
  (same exam/scope as the results distribution), admin + teacher only.
  Formula per class: average of the class's published marks, with pass
  count / student count. Teacher sees own classes only.
- `upcomingDateSheet` — next 5 PUBLISHED date-sheet rows with date ≥ today,
  chronological; admin/accountant whole school, teacher own classes + rows
  they invigilate, student/parent own class only. DRAFT sheets never appear.
- `recentPayments` — latest 5 POSTED payments with student/class names,
  finance staff only.

No access was widened: the same summary endpoint, the same role checks,
the same scoping helpers. Dashboard unit tests 22/22 (incl. admin Phase 10
assertions and a teacher date-sheet OR-filter test); dashboard e2e 10/10
(admin/accountant/teacher/student/parent assertions incl. a teacher with no
classes getting empty arrays).

### Widget mapping (reference → ours → data source)

| Reference widget | Our widget | Data source |
|---|---|---|
| 6 stat cards: Students, Teachers, Classes, Subjects, Enrolments, Due Homework | 6 gradient stat cards (admin): Students, Teachers, Classes, Subjects, Defaulters, Expenses (month) | `totals.*` — students 12, teachers 3, classes 13, subjects 6, defaulterCount 2, expensesMonthMinor |
| 3 wide gradient cards: fees collected this month, attendance %, due fees | 3 wide gradient banners (finance staff): Fees collected this month (+ 12-month income sparkline), Attendance % (30-day average), Due fees (overdue + defaulters subline) | `totals.feesCollectedMonthMinor`, mean of `attendanceTrend[].percentage`, `totals.feesPendingMinor` / `feesOverdueMinor` |
| Monthly Attendance line chart | Attendance trend (kept, same component) | `attendanceTrend` (30 working days) |
| Donut chart (homework) | Fee status donut (finance): Collected / Outstanding / Overdue, centre = collected share; teacher/parent: Today's attendance donut (Present/Late/Absent/Unmarked); student: this month's attendance donut (Present vs Missed days) | `totals.fees*` / `todayStudentAttendance` / `myOverview.attendance` |
| Top Performing Classes | Top performing classes (ranked, progress bars, pass counts) | `topClasses` |
| Upcoming Classes table | Upcoming exams (next published date-sheet sittings, date badge, time, room, invigilator) | `upcomingDateSheet` |
| Notice Board | **Omitted** (no such module) — slot holds Needs your attention (existing role notifications) | `notifications` |
| Recent Submissions (homework) | Fee collection (latest posted payments, method + date) | `recentPayments` |
| Fee Collection table | Kept as the Fee collection panel above; Income vs. expenses + Results distribution panels kept below | `incomeVsExpenses`, `resultsDistribution` |

Role cards: accountant keeps its 5 finance cards, teacher its 5
(my classes / registers / marks / today's attendance / short answers),
student its 5 (attendance / fees due / latest result / upcoming tests /
my class), parent its 5 (children / fees due / upcoming tests / today's
attendance / children marked) — all restyled as gradient cards. Existing
role sections (My classes, My overview, My children), Today's attendance
panels, Recent activity and Quick actions are kept. The old
`StatCard`/`PanelCard` components were removed; new shared pieces live in
`dashboard-charts.tsx` (`DonutChart`, `MiniBars`) and the page itself
(`GradientStatCard`, `WideBanner`, `Panel`, `TopClassesPanel`,
`UpcomingExamsPanel`, `FeeCollectionPanel`).

### Deliberately not built

- **No "Due Homework" card, no homework donut, no homework submissions.**
  There is no Homework module; inventing homework numbers would be fake
  data. The slots hold Defaulters, the fee-status donut and Fee collection
  instead.
- **No live classes / "Join Live" buttons.** There is no live-class system.
  The "Upcoming" slot holds the next published exam sittings (Phase 9
  date sheets), which are real.
- **No Notice Board.** There is no notice module. The slot holds the real
  role notifications ("Needs your attention").
- **No invented numbers anywhere.** Every figure on the page comes from
  `/dashboard/summary`; empty states say so honestly ("No published exam
  results yet.", "No upcoming exams scheduled.", "No payments recorded
  yet.", "No data yet." on an empty donut).
- No other school's name, logo, person or numbers were copied.

### Browser verification (Playwright, production builds)

- Admin 1280px light + dark, 380px light; parent 1280px light
  (`/tmp/pwtest/dash-admin-1280-{light,dark}.png`,
  `dash-admin-380-light.png`, `dash-parent-1280-light.png`):
  six gradient cards (12 / 3 / 13 / 6 / 2 / Rs 500.00), three banners
  (Rs 1,225.00 collected, 10.9% attendance, Rs 1,269.00 due with Rs 580.00
  overdue), fee donut 49% collected (Rs 1,225.00 / Rs 689.00 outstanding /
  Rs 580.00 overdue), Top performing classes (Class-1 76.5% top), Upcoming
  exams (5 sittings, 10–12 Dec, rooms + invigilators), Fee collection
  (5 payments), Income vs. expenses, Results distribution, Today's
  attendance, Recent activity, Quick actions. Parent view is correctly
  scoped (1 child, Rs 99.00 fees due, own-class exams only, no finance
  panels, no whole-school numbers).
- **Stale-API catch:** the first dashboard screenshot showed Classes 0,
  Subjects 0 and empty Top classes / Upcoming exams / Fee collection — not
  a data bug (the DB has 13 classes, 6 subjects, a published date sheet
  and 31 posted payments) but a stale API server: the long-running process
  predated the dashboard service rebuild. The web's `?? 0` / `?? []`
  fallbacks had masked the missing fields. Fixed by rebuilding the API
  and restarting the server; the summary endpoint then returned the real
  numbers (see smoke test). Lesson: after any API change, rebuild +
  restart the dev server before trusting a browser check.
- Banner hint truncation and two row truncations ("Physical Education ·
  C…", "Class-2 · CASH · 8 D…") were found in screenshots and fixed
  (hints now wrap; exam rows show subject on its own line with class in
  the meta line; payment rows show the method under the amount).
  Re-screenshot confirmed (`dash-admin-1280-light-v2.png`).
- The parent trend panel looked blank in one full-page screenshot, but a
  viewport screenshot + DOM probe showed the chart renders correctly
  (0% plateau, 100% from 1 Dec, dip on 7 Dec) — a full-page capture
  artefact of Recharts' ResponsiveContainer, not a bug.
- Dark mode: all panels, cards and charts readable. (Pre-existing nit,
  untouched: the "E" bar in Results distribution looks light in dark mode.)

## Verification (final)

- Root typecheck clean; web ESLint clean (`eslint "src/**/*.{ts,tsx}"`).
- `nest build` and `next build` pass.
- Unit tests **383/383** (35 suites), up from 374 in Phase 9.
- E2E tests **212/212** (`--runInBand`, 16 suites), up from 207 in Phase 9.
- Boot smoke test (live numbers, 2026-12-10): API health live/ready 200;
  logo 200, 356,579 bytes; web `/login` 200; dashboard summary — 12
  students, 3 teachers, 13 classes, 6 subjects, Dec fees collected
  Rs 1,225.00 / pending Rs 1,269.00 / overdue Rs 580.00, expenses
  Rs 500.00, 2 defaulters; topClasses 5, upcoming 5, payments 5; today
  4 present / 8 unmarked.
- Playwright: refresh-survival proof re-run on the final servers (PASS);
  login page 380/1280/1600 light + dark; dashboard admin light + dark +
  mobile, parent light.

## Not verified

- Docker Compose (no Docker in this workspace).
- Live browser click-through of the Render app (only local production
  builds were browser-checked; the live app still needs a post-publish
  check after Mohsin publishes).

## Files changed

- `apps/api/src/modules/auth/auth.controller.ts` (+ spec, + e2e) — cookie
  SameSite/Secure, Remember me.
- `apps/web/src/lib/api-client.ts`, `apps/web/src/lib/auth-context.tsx`,
  `apps/web/src/app/(auth)/login/page.tsx` — rememberMe pass-through.
- `packages/shared/src/index.ts` — `rememberMe`, dashboard summary fields.
- `apps/api/src/modules/dashboard/dashboard.service.ts` (+ spec, + e2e) —
  top classes, upcoming date sheet, recent payments, totals.
- `apps/web/src/components/layout/auth-illustration.tsx` (new),
  `apps/web/src/components/layout/auth-branding.tsx` — login redesign.
- `apps/web/src/components/dashboard/dashboard-charts.tsx` — `DonutChart`,
  `MiniBars`.
- `apps/web/src/app/(app)/dashboard/page.tsx` — dashboard redesign.
- No migration was needed (no model change).
