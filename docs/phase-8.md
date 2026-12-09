# Phase 8 — Grading scale, term/final result cards, sidebar + logo, student report, WhatsApp links, Sunday holiday, favicon

Phase 8 implements Mohsin's ten items from 2026-12-09 on top of Phase 7
(local HEAD `68ce2b9`; this phase's commits `7e5a1be`, `ccc7854`,
`effd9ec`, `3d458ab`). The next archive contains Phase 7 + Phase 8
together — v9 must NOT be published separately. Every visual item was
checked in a real headless browser (Playwright) against the production
build, including print-media screenshots — the Phase 5 lesson (curl 200
is not browser evidence) applies throughout.

## 1. Grading scale — legend removed from the print card; scale already exact

- (a) The grading-scale legend is **removed from the printed result
  card only** — from the report-card PDF
  (`report-card-pdf.service.ts`) and from the web report-card page
  (`results/students/[studentId]/page.tsx`). The scale itself stays in
  the system and still drives every derived grade.
- (b) **No scale change was needed.** Mohsin's exact scale — A+ 90–100,
  A 80–89.99, B 70–79.99, C 60–69.99, D 50–59.99, E 40–49.99,
  F 0–39.99, pass at 40% — already matches the seed
  (`prisma/seed.ts`) and the live database (queried `grade_bands`
  before writing any code), including the E band. The bands with E date
  back to the initial commit; the "Phase 1 default F below 50, no E"
  in the request does not match the actual code. Nothing was
  "backfilled" because there was nothing to change; the boundary test
  in `results.engine.spec.ts` was extended (70→B, 69.99→C, 60→C,
  59.99→D, 49.99→E) so the exact scale is pinned.
- Seed backfill (Phase 6 pattern): stored report-card PDFs rendered
  WITH the legend are dropped on seed so the next download regenerates
  without it.

## 2. 1st Term details on the result card

`ReportCardData.previousTerm` (shared type) is computed by
`buildReportCardData` in `results.service.ts`: the previous term is the
term with `sequence − 1` in the same academic year; its latest result
(non-staff see only PUBLISHED) contributes `{ termName, examName,
totalObtained, totalMax, percent, grade }`, or `null` when there is no
earlier term/result. The PDF gains a "Previous term" section under the
totals and the web card a compact previous-term box. The report-card
PDF spec asserts the PDF contains "Previous term"/"Term 1"/"80%" and
does NOT contain "Grading scale".

## 3. Final Result card — both terms' %

New read-only derived view, no schema change, no new exam type:

- API: `getFinalResultCard(actor, studentId, academicYearId?)` in
  `results.service.ts`, `GET /results/students/:studentId/final-result`
  (same privacy scoping as the term cards — teachers only own classes,
  parents only own children, students only self; non-staff see only
  PUBLISHED results).
- Web: `apps/web/src/app/(app)/results/students/[studentId]/final/page.tsx`
  (table Term | Exams | Obtained | Max | % | Grade + a Final row, Print
  button, formula note) linked from the term card as "View final result".

**Formula (stated on the card and here).** Per term: the term's % is the
aggregate of that term's published marks —
`total obtained ÷ total max × 100`, graded on the scale in §1. The
**final % is the aggregate of ALL published marks in the academic
year** — `Σ obtained ÷ Σ max × 100` — **not** an average of the term
percentages, so a term with more marks weighs more. Exams without a
term count toward the overall only (they appear in no term row).
E2E pins it: Term 1 150/200 = 75% (B), Term 2 180/200 = 90% (A+),
plus a term-less exam 180/200, overall 510/600 = 85% (A).

## 4–6. Sidebar narrower + premium, stacked header, bigger logo

- Width `w-64` (256px) → `w-60` (240px) on desktop and the mobile
  drawer; content offset `lg:pl-64` → `lg:pl-60`; collapsed `w-16`
  unchanged. Phase 6 star pattern and Phase 4 solid icon chips kept.
- Header is now a stacked centred brand block: a big logo tile
  (`h-20 w-full`, white background, `object-contain`) with the school
  name centred below it; collapsed state keeps a small `size-9` mark.
  Verified in the browser: sidebar 240px wide, logo renders 207px wide
  (natural 500px, real shield PNG).

## 7. Student report — profile → full report with Print

New page `apps/web/src/app/(app)/students/[id]/report/page.tsx`,
reached from the profile header via a **Report** button (next to Fee
account). It shows profile + guardians, results (with a link to the
Final Result card), attendance and fees in one place, with a Print
button (`PrintHeader` + print discipline: only the report prints).

- Data reuses the existing scoped endpoints (`getStudent`,
  `getStudentResults`, `getStudentAttendance`, `listInvoices`), so
  privacy is unchanged (teachers/parents/students see only what they
  may). Attendance covers the current month — the same range the
  profile page shows — labelled with its exact from–to range, because
  there is no academic-years list endpoint in the web client and year
  start dates must not be guessed; results and fees cover the year.
- Bug found by the browser check and fixed in `3d458ab`: the page read
  `useParams().studentId`, but the route segment is `[id]` — the page
  called the API with `undefined` and showed "An unexpected error
  occurred". It now reads `params.id`.

## 8. WhatsApp — free wa.me links only (no WhatsApp Business API)

**There is no free WhatsApp Business API.** Automated sending needs a
paid provider (Meta WhatsApp Business API / Twilio / similar). The
honest free approach — already used in Phase 7 — is `wa.me` deep links
that open WhatsApp with a prefilled message; the guardian still taps
Send. Nothing here claims an API integration.

- New shared builders (`packages/shared/src/index.ts`):
  `reportWhatsAppMessage` (report summary: attendance % + outstanding
  fee) and `feeReminderWhatsAppMessage` (overdue amount + days overdue).
- Student report: **Send via WhatsApp** to the primary guardian
  (WhatsApp number, falling back to phone), hidden when no number is on
  file.
- Fee reminders: `DefaulterRow.guardianWhatsapp` (service fills it from
  the primary guardian's WhatsApp/phone via the `StudentGuardian` join)
  and a **WhatsApp** link per row on the defaulters table
  (`fees/reports`).
- Unit spec `apps/api/src/modules/results/whatsapp.spec.ts` pins the
  builders (incl. the `en-PK` non-breaking space in "Rs 1,250.00").

## 9. Sunday is the weekly holiday (school days Mon–Sat)

- `isWeekdayWorking` is now `day !== 0` (Sunday only) in all three
  definitions (`attendance.service.ts`, `results/attendance.util.ts`,
  `dashboard.math.ts`); seed calendar generation is
  `weekday >= 1 && weekday <= 6`; sample attendance skips Sundays only.
- Seed backfill (idempotent): Saturdays with no holiday note become
  working days; Saturdays carrying a named holiday stay non-working;
  Sundays stay holidays. Verified in the DB after re-seed: December
  2026 Saturdays (5, 12, 19, 26) working, Sundays (6, 13, 20, 27) not.
  December 2026 now has **27 working days** (was 23 Mon–Fri).
- Holidays page treats only Sunday as weekend (label "Sunday", legend
  "Grey days are Sundays — the weekly holiday").
- One real bug caught by the re-seed: the backfill's raw SQL bound the
  year id as text against a uuid column (`uuid = text` has no
  operator); fixed with an explicit `::uuid` cast.
- Tests: `dashboard.math.spec.ts` (Sat working, Sun not, Mon working;
  Saturday with no `SchoolDay` row is working); older e2e expectations
  updated to the Mon–Sat calendar (dashboard trend 5→6 days,
  month-to-date helper, December working days 23→27, holiday cases
  22→26, percentages 4.3→3.7 and 9.1→7.7).

## 10. Favicon = school logo

- Default icon `apps/web/public/favicon.svg` (teal tile + white
  GraduationCap mark), wired as `metadata.icons`.
- `DynamicFavicon` (client component inside `SettingsProvider`) swaps
  `link[rel="icon"]` to the school-logo URL whenever a logo is set and
  back to the default otherwise. The logo endpoint is CORP
  cross-origin-safe since Phase 5, so the browser may fetch it as a
  favicon.
- Browser check found a real gap: after a client-side navigation Next
  re-inserts the metadata link, reverting the tab icon to the default
  (the login page showed the logo URL; the dashboard showed
  `/favicon.svg`). Fixed in `3d458ab`: a `MutationObserver` on
  `document.head` re-applies the logo href whenever the head changes.
  Verified: the login page's `link[rel="icon"]` is the logo URL and the
  browser fetches it (200); the logo `<img>` loads with naturalWidth 500.

## Verification

- Root typecheck clean (API + web + shared); web ESLint clean.
- Unit tests **363/363** (was 356 at Phase 7; +4 WhatsApp builder
  tests, +boundary cases in the engine spec, +Sunday tests in the
  dashboard-math spec).
- E2E **198/198** `--runInBand` (was 197; +1 final-result/previous-term
  test in `results.e2e-spec.ts`).
- `nest build` + `next build` pass; the new `/students/[id]/report`
  route is in the Next manifest.
- Seed re-run clean after the `::uuid` fix; smoke numbers from the boot
  check: 12 students, 3 teachers, Dec fees collected Rs 1,225.00 /
  pending Rs 1,269.00, 2 defaulters; today (Wed 9 Dec) 2 present /
  2 late / 8 unmarked; logo 200 (356,579 bytes); public settings PKR /
  Asia/Karachi / hasLogo true.
- Playwright (headless Chromium, production build): login page favicon
  = logo URL, logo loads (naturalWidth 500); the favicon STAYS the logo
  after client-side navigation (MutationObserver fix); sidebar 240px,
  logo tile 207px wide, name below; term report card renders (Mid-Term
  91.83% A+, position 1 of 3) WITH the Previous term box (Term 1:
  First Term Examination 150/200, 75%, B) and NO grading-scale legend;
  Final Result card renders (Term 1 75% B, Term 2 91.83% A+, Final
  701/800 = 87.63% A, formula note); student report renders all four
  sections with Send via WhatsApp + Print (the `[id]` crash from the
  first browser run is fixed); fee-reports page shows 2 live wa.me
  reminder links with prefilled messages; holidays calendar shows
  Saturdays as working days and Sundays grey with "Sunday" labels;
  mobile 380px no horizontal overflow. Print-media screenshots taken
  for the report card (clean, logo header, previous-term box, no
  legend), Final Result card and student report. The Term 1 exam used
  for the visual check was created in the local smoke DB only (via the
  API, then published) — it is demo data, not part of the seed.
- Not verified: Docker Compose (no Docker in this workspace), live
  browser click-through of the Render app (needs Mohsin to publish
  first, then a live check).

## Still needed from Mohsin (unchanged)

Real PKR fee amounts per class (new classes carry Class-1 demo amounts
marked DEMO); subjects for Play-Group, Nursery, K-G, Class-7–10; real
holidays to add; the school's real Bank IBAN in Settings if he wants it
on receipts; **change the admin password** (the default is in the
public GitHub README — since Phase 3 a change finally sticks).
