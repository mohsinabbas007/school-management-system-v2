# Phase 6 — PDF currency, sidebar pattern, chart Net line, attendance overlap, page layouts

Phase 6 fixes the five items Mohsin raised on 2026-12-09 after publishing
Phase 5 (live screenshots showed the Phase 5 dashboard cards). Every visual
item was verified in a real headless browser (Playwright) against the
production build, not just by reading code — the Phase 5 lesson (curl 200
is not browser evidence) applies throughout.

## 1. Fee receipt PDF shows `$` instead of Rs — root cause + fix

**The bug, confirmed.** The receipt Mohsin sent (RCT-2026-0002, Ayesha Khan,
08 Dec 2026) shows `$120.00` tuition, `$20.00` exam fee, `-$28.00` discount,
`$37.00` inventory, `$149.00` total, `$50.00` paid, `$99.00` outstanding.

**Root cause.** `FeesService.receiptPdfData()` built the receipt with
`currency: payment.invoice.currency`. Invoices created when the school
currency was still the Phase 1 placeholder (USD) keep that stored value
forever — the seed only sets the currency at invoice creation, and the
live database's invoices were all created under USD. The web invoice pages
were unaffected (they format with the current settings currency), which is
why the same invoice showed Rs on screen and `$` in the downloaded PDF.

**Fix, two layers.**
- *Generation time* (`apps/api/src/modules/fees/fees.service.ts`):
  `receiptPdfData()` now uses `settings.currency` (already loaded in that
  function). Amounts are minor units of the school's single operating
  currency, so the current settings currency is always the correct one —
  this fixes receipts for every invoice, whatever its stored currency, and
  survives any future currency change.
- *Stored data* (seed backfill, `prisma/seed.ts` `seedModule4`): on seed,
  invoices whose stored currency differs from the settings currency are
  updated to it, and their stale stored receipt PDFs are dropped (file
  deleted best-effort, FileObject row deleted, `pdfFileId` cleared) so the
  next download regenerates in Rs. Idempotent — after the first run nothing
  differs. Payslip and inventory-sale-invoice PDFs already used
  `settings.currency` at generation; report cards carry no money, so the
  receipt was the only affected PDF. No amounts were changed anywhere.

**Verification.** Reproduced locally first (set INV-2026-0002 to USD, the
downloaded receipt showed `$` on all 8 amounts, matching Mohsin's PDF),
then re-seeded (backfill: 1 invoice → PKR, 1 stored receipt PDF dropped)
and re-downloaded: every amount reads `Rs` (`Rs 120.00`, `Rs 20.00`,
`-Rs 28.00`, `Rs 37.00`, `Rs 149.00`, `Rs 50.00`, `Rs 99.00`) and the
extracted PDF text contains zero `$`. New regression test in
`apps/api/test/fees.e2e-spec.ts` (inflates the Flate streams and decodes
pdf-lib's hex/literal strings — plain byte search never works on a
compressed PDF): it flips the school currency to PKR while the invoice
stays stored in USD, drops the stored PDF, downloads, and asserts the
text contains `Rs` and no `$`.

## 2. Sidebar pattern

Mohsin sent a reference: a pale-blue field of repeating eight-pointed star /
quatrefoil outlines, and asked for the sidebar to look like that.
`apps/web/src/app/globals.css` gained `.sidebar-pattern` — a pure CSS/SVG
data-URI tile (two overlapping squares, one rotated 45°, plus a centre
dot = an eight-pointed star outline) at 6% white opacity, layered over the
navy sidebar background. No external assets. Verified visually in light
and dark mode: the faint stars read as a texture without ever fighting the
labels or the Phase 4 solid icon chips. Phase 4 chips and the top-right
header are untouched.

## 3. Income vs. expenses — the black Net line

**Investigation (actual series values from the seeded DB).** The chart was
not mis-bucketed: `buildIncomeExpenseSeries` buckets POSTED payments by
`paidAt` month and reportable expenses by `expenseDate` month, zero-filled.
The real 2026 series was:

| month | income | expenses | net |
|-------|--------|----------|-----|
| Jan–Sep | 0 | 0 | 0 |
| Oct | 0 | Rs 1,000.00 | **−Rs 1,000.00** |
| Nov | Rs 1,587.00 | Rs 805.00 | +Rs 782.00 |
| Dec | Rs 1,225.00 | Rs 500.00 | +Rs 725.00 |

October genuinely had Rs 1,000 of PAID expenses (electricity, stationery,
bus fuel, fan repairs) and no collections, because the seed created
expenses from October but invoices only from November. Two things made it
read as a bug: the `monotone` curve smoothed between months, so the dip
visually spanned Sep–Oct and bottomed "around −Rs 800", and there were no
dots anchoring the line to its monthly points.

**Fix, two parts.**
- *Seed* (`prisma/seed.ts` `seedModule4`): October 2026 invoices now
  exist (same payment plan shape as November: full for most, Rs 60 partial
  for Maryam, none for Daniyal). New series: Oct income Rs 1,587.00 /
  expenses Rs 1,000.00 / net **+Rs 587.00**; Nov +Rs 782.00; Dec +Rs 725.00;
  year totals collected Rs 4,399.00 · spent Rs 2,305.00. No negative month
  remains. Invoice count 24 → 36; December figures are unchanged
  (collected Rs 1,225.00, pending now Rs 1,269.00 because October
  outstanding for the two defaulters is included; still 2 defaulters).
  Existing live invoices keep their numbers — October invoices are created
  with fresh numbers on the next seed.
- *Chart* (`apps/web/src/components/dashboard/dashboard-charts.tsx`):
  the Net line is now straight segments (`type="linear"`, never a smoothed
  curve implying values between months), with a dot on every month and a
  zero `<ReferenceLine>`, so any future genuinely-negative month reads as
  a point anchored at that month, directly above its expense bar.

**Verification.** Series values above were read from the API endpoint, not
just the screenshot; the browser screenshot shows the line flat at zero
through September, then rising through Oct/Nov/Dec with visible dots and
no dip below zero.

## 4. Text-over-text in "Today's student attendance"

**Root cause.** The shared `Alert` component
(`apps/web/src/components/ui/alert.tsx`) had `[&~*]:pl-7` — a selector
that targets *siblings of the alert itself*. The correct shadcn selector
is `[&>svg~*]:pl-7` (children following the icon get the left padding).
So the description started under the absolutely-positioned warning icon
and the icon covered the first characters: "6 class(es) still unmarked
today" rendered with "6 class(" hidden behind the triangle, reading as
"es) still unmarked…".

**Fix.** One selector change, `[&~*]:pl-7` → `[&>svg~*]:pl-7`, with a
comment recording why. This fixes every `Alert` in the app (login,
forgot-password, dashboard, fees, …), not just this card.

**Verification.** In the browser, the text's left edge (350px) now sits
clear of the icon's right edge (338px) at 1280px, and the same check
passes at 768px and 380px; the screenshot reads in full: "6 class(es)
still unmarked today: Class-1 B, Class-2 B, Class-3 A, Class-4 A,
Class-5 A, Class-6 A."

## 5. Page layouts — modern & stylish

- `PageHeader` (shared by every page): title `text-2xl font-semibold` →
  `text-[28px] font-bold leading-tight tracking-tight`.
- New shared `EmptyState` (`apps/web/src/components/ui/empty-state.tsx`):
  icon tile + title + description + optional action, on a dashed muted
  panel. Rolled out to the six list pages that had ad-hoc dashed boxes
  (fees, students, users, fee structures, discounts, late-fine rules).
  Verified in the browser by filtering Fees to zero results: "No invoices
  found" with the icon tile and guidance text.
- Everything else (spacing `space-y-6`, cards, filter forms, the
  `overflow-x-clip` containment, light + dark) was already consistent
  from Phases 2–5 and was left alone; no functionality or permission
  changed.

## Verification evidence

- Unit: **348/348** (30 suites). E2E: **192/192** (16 suites, was 191 —
  the new receipt-currency regression test). Root typecheck clean (API +
  web + shared); web ESLint clean; `next build` + `nest build` pass.
- Boot smoke test (production build, seeded DB): 12 students, 3 teachers,
  Dec fees collected 122500 / pending 126900, expenses 50000, 2 defaulters;
  today 2 present / 2 late / 8 unmarked; Mid-Term avg 65.05, 10 passed /
  2 failed; 12-month income-vs-expenses series (Oct +58700, Nov +78200,
  Dec +72500); 10 activity items, 6 notifications, 6 quick actions;
  public settings PKR / Asia/Karachi / hasLogo true; `GET /settings/logo`
  200 / 356,579 bytes; dashboard without login 401; web `/login` 200.
- Browser (Playwright, headless Chromium, production build): logo `<img>`
  loads (`naturalWidth: 500`); sidebar pattern present (SVG data URI on
  the sidebar, light + dark); attendance alert no-overlap at 380/768/1280
  px; chart has 12 dots + zero reference line, linear segments; empty
  state renders; dark-mode dashboard inspected; no horizontal overflow at
  any width. Screenshots were inspected in-session, not committed.
- One environment note: the dev API's login throttle (5 attempts / 15 min
  per IP, architecture §13) tripped during the repeated browser logins;
  the dark-mode and empty-state checks were re-run with the dev API
  started with `THROTTLE_ENABLED=false` (verification only, not
  committed). This is the documented test-env escape hatch, not a product
  change.

## Commits (on top of Phase 5 `1fec539`)

- `27ffaee` Phase 6 (1/3): receipt currency in Rs, October invoices, chart
  Net line, Alert overlap, sidebar pattern, shared empty states
- `3de8559` Phase 6 (1/3 fix): add missing EmptyState imports
- `706bccd` Phase 6 (1/3 fix): satisfy strict TS in the receipt regression
  test helper
- `docs/phase-6.md` (this file) — committed as Phase 6 (2/3)

## Not verified

Docker Compose (no Docker in this workspace) and live browser click-through
of the Render app — Playwright covered the local production build only.
The live app must be re-checked after the redeploy (logo in the browser,
receipt download in Rs, chart with no dip).

## Still needed from Mohsin

Real PKR fee amounts per class (new classes still carry Class-1 demo
amounts marked DEMO), subjects for Play-Group/Nursery/K-G/Class-7–10,
real holidays to add, and the admin password change (it now sticks since
Phase 3 — the default is in the public repo/README).
