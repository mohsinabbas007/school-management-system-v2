# Phase 9 — Admission print cleanup, design refresh, Exam Date Sheet

Phase 9 implements Mohsin's three items from 2026-12-10 on top of Phase 8
(local HEAD `e87b7cd`; this phase's commits `9239c07`, `76f89c4`,
`ab92b39`, `7595d16`). The next archive (v11) contains Phase 7 + Phase 8
+ Phase 9 together. Every visual item was
checked in a real headless browser (Playwright) against the dev servers,
including real A4 PDFs of the print views — the Phase 5 lesson (curl 200
is not browser evidence) applies throughout.

## 1. Online research first (before any code changed)

### (a) What a professional school admission form print should contain

Sources checked (web search, 2026-12-10): SignNow school admission form
templates, and a Saudi school's admission form (altahtheeb.edu.sa). Both
group a form the same way, and the grouping — not the wording — is what
was adopted:

- **Student Identity** — full legal name, date of birth, gender, ID.
- **Contact / Address** — phone, email, home address.
- **Parent / Guardian** — name, relationship, phone, email, emergency contact.
- **Academic History** — previous school, last grade, records release.
- **Health / Immunizations.**
- **Consents & Permissions** — medical, photo/media, field trips, transport,
  fee responsibility.
- **Certification + signatures** — parent/guardian name, signature, date.

**Adopted:** the section grouping (Student Details / Parent & Contact /
Fee Details / Declaration + signatures), the rule that a printed form
shows only filled-in fields (blank lines only where a parent is meant to
write by hand), and the declaration + signature block. **Rejected:** a
Health/Immunizations section (the system does not collect health data —
inventing fields the office never asked for would be clutter, not
completeness), a full Consents section (no consent data is collected;
the single declaration line covers the paper form), and copying any
template's wording, branding or logos — the declaration text is generic
wording written for this school.

### (b) Modern school-management UI/UX trends for 2026

Sources checked (web search, 2026-12-10): The Finch "EdTech UX 2026",
EduPlexo "School ERP trends 2026", UXMagic "Dashboard UI Trends 2026",
TechColite, Lollypop Studio (Medium). The consistent findings:

- Dashboards are **decision systems**: summarise changes, prioritise
  exceptions, explain the evidence, keep monitoring actionable — not
  decoration.
- **Role-differentiated UX**: students need deadlines/tasks, teachers
  need bulk actions/undo, admins need bulk operations.
- **Mobile-first** layouts, **accessibility-by-design** (contrast,
  keyboard, screen readers), clear visual hierarchy, consistent layout
  patterns, minimal distractions, obvious calls to action.
- AI-native / predictive UX and AI-first ERP are the big 2026 shifts.

**Adopted:** hierarchy and consistency fixes the current app actually
fails (top-bar title, print discipline — §2/§3). **Rejected:** an
AI/predictive dashboard (out of scope — no data or service exists for
it, and inventing "insights" would be fake), a full re-skin (the navy /
teal brand, PKR, logo and sidebar star pattern are Mohsin-approved and
already modern), and role-specific dashboard redesigns (the per-role
dashboards from Module 11 already exist; the refresh fixes what is
broken rather than rebuilding what works).

## 2. Admission print cleanup — audit, removals, what is kept

Two separate admission prints existed, and both were audited field by
field (code read 2026-12-10).

### (a) New-student form print (`AdmissionPrintView`, Phase 7)

Printed 16 student rows, every empty field as "—":

| Printed item | Verdict |
|---|---|
| Student Name, Date of Birth, Gender, Place of Birth, Religion, Blood Group, Email, Phone, Home Address, Admission Date, Class | **Kept** (only when filled in — no "—" rows) |
| Admission No. "Auto-generated" when blank | **Removed** — useless text; the number is printed only once it exists |
| Monthly Fee (only fee item printed) | **Kept, extended** — now the full Fee Details section (§2c) |
| Transport Route, Previous School, Reference/Remarks | **Kept** (only when filled in) |
| Guardian table (Name/Relationship/CNIC/WhatsApp/Email, every empty cell "—") | **Kept, cleaned** — a column prints only if at least one guardian fills it |
| Signature lines (Parent/Guardian + School Office) | **Kept**, plus a Date line |
| Photo | **Added** — photo box (real photo when uploaded, else a dashed "Paste photo here" box) |
| Declaration text | **Added** (generic wording, §1a) |
| Section name, roll no. | **Added** to the Class line when known |

### (b) Student profile "Print admission form"

The Print button printed the **entire profile page** — every card
carried `print-card`:

| Printed item | Verdict |
|---|---|
| Profile card (16 details incl. "—" values) | **Removed from print** — replaced by the shared admission view |
| Attendance — this month | **Removed** — an admission form must not include this month's attendance |
| Guardians card ("Has login" badges, "Allowed to pick up", admin buttons) | **Removed** — internal/admin-only notes; guardian details now live in the admission view only |
| Documents card (file sizes, verification status, "No documents yet") | **Removed** — an admission form must not list documents |
| Enrolment history card | **Removed** — an admission form must not include enrolment history |

**What is kept on paper now (both prints, one shared component
`apps/web/src/components/students/admission-print-view.tsx`):**
Student Details (non-empty fields only), Parent & Contact (only
filled-in columns; blank handwriting lines when no guardian is entered
yet), Fee Details (monthly fee, discount, one-time charges, total
payable on admission), Declaration, signature lines, photo box. The
fee arithmetic is a pure shared helper `computeAdmissionFeeSummary`
(`packages/shared/src/index.ts`) — unit-tested, so the paper total
cannot drift from the form's numbers.

**Profile print fee source:** the profile page loads the student's
class fee structure (best-effort) and prints its monthly total; the
new-student form prints the fees entered on the form (monthly fee,
discount amount/%, admission/books/uniform/sports/other charges).
One-time charges that were never recorded for an existing student are
simply not shown — nothing is invented.

### (c) A real bug found by the browser check

The date sheet page (and only it) used the class `print-hidden` for its
screen-only blocks. **That class does not exist in the print CSS**
(only `.no-print` and `.print-hidden-col` do), so the back link, status
badge, Unpublish button, Add-a-row form and footer note all printed.
Fixed by switching every occurrence to `no-print` and re-verifying with
a real A4 PDF. The admission prints already used `no-print` and were
correct.

## 3. Design refresh (from the research in §1b)

Tasteful and targeted — no re-skin, no business-logic or permission
changes, brand unchanged (navy/teal, PKR, logo, sidebar star pattern),
light + dark mode verified in the browser:

1. **Top-bar title was wrong on most pages (fixed).** The layout mapped
   only 9 exact routes and fell back to "Dashboard" for everything else,
   so the student profile, results, fees, teachers, attendance, expenses
   and inventory pages all said "Dashboard" in the top bar. Titles are
   now matched by longest prefix (`titleFor` in
   `apps/web/src/app/(app)/layout.tsx`) and cover every section
   (Students, Attendance, Results, Syllabus, Online Tests, Classes,
   Fees, Teachers, Staff Attendance, Leave, Payroll, Expenses,
   Inventory, Users, Settings, Change password, plus the exact
   "Admit student" / "Import students" titles). Verified in the dark
   date-sheet screenshot: the top bar now reads "Results".
2. **Date sheet table cells no longer wrap mid-value on paper**
   (`whitespace-nowrap` on Date/Time/Class/Room) — on A4 "Class-1"
   wrapped as "Class- / 1" and "09:00 – 11:00" split across lines.
3. **Checked and deliberately left alone:** the dashboard KPI grid is
   already `sm:2 lg:3 2xl:5` (the 3+2 layout in a 1440px screenshot is
   the responsive design working, not a gap); the sidebar, login page,
   cards, tables and forms already follow the researched patterns
   (hierarchy, grouped navigation, solid icon chips, empty states).

## 4. Exam Date Sheet system (new feature)

Designed against the existing Module 5 model — no invented concepts.

### Model (migration `20261210065639_phase9_date_sheet`)

- `DateSheet` — one per exam (`examId` unique), `status` DRAFT/PUBLISHED,
  `rows`. Deleted with the exam (Cascade).
- `DateSheetRow` — `dateSheetId`, `classId`, `subjectId`, `date` (DATE),
  `startTime`/`endTime` (HH:mm strings), `room` (nullable),
  `invigilatorId` (nullable → StaffProfile, SetNull). Unique
  `(dateSheetId, classId, subjectId)`; index on
  `(dateSheetId, classId, date)`.
- `DateSheetStatus` enum: DRAFT / PUBLISHED.
- Relations added to `Exam` (`dateSheet`), `Class` / `Subject`
  (`dateSheetRows`), `StaffProfile` (`invigilatedRows`).

### API (`apps/api/src/modules/results/`)

`DateSheetService` + routes on `ResultsController`
(`GET/POST/DELETE /results/exams/:id/date-sheet`,
`POST .../publish`, `POST .../unpublish`,
`POST/PATCH/DELETE .../rows[/:rowId]`), DTOs in
`dto/date-sheet.dto.ts`, types in `@sms/shared`
(`PublicDateSheet`, `PublicDateSheetRow`, `CreateDateSheetRowInput`,
`UpdateDateSheetRowInput`, `DateSheetStatus`).

**Permissions (Module 5 scoping patterns, nothing widened):**

- Super Admin / Admin: everything (create, edit, publish, delete).
- Teacher: read rows for their own classes (sections they are class
  teacher of, or subjects they teach) and rows they invigilate.
- Student / Parent: only a PUBLISHED sheet, only their own class's
  rows. A DRAFT sheet is 404, not 403.
- Accountant: no access (403, same as results).

**Validation (all enforced server-side, with plain-language errors):**

- subject must be one of the exam's subjects (400);
- class must belong to the exam's academic year (400);
- date must fall inside the exam's start–end dates (400);
- endTime must be after startTime (400);
- one row per exam + class + subject (409);
- no overlapping times for the same class on the same day (400, naming
  the clashing subject and its times); back-to-back papers
  (end == start) are allowed;
- publish requires at least one row (400); a PUBLISHED sheet must be
  unpublished before it can be deleted (400).
- Every create/publish/unpublish/delete/row change is audit-logged
  (`DATE_SHEET_*`).

### Web (`apps/web/src/app/(app)/results/exams/[id]/date-sheet/page.tsx`)

- Create/publish/unpublish/delete, add/edit/delete rows (class,
  subject, date constrained to the exam window, times, room,
  invigilator dropdown of active teachers), per-class filter (options
  come from the rows, so it works for every role), Print button.
- Print view: school header, exam name, term, academic year, class
  filter, table of subject/date/time/room/invigilator — no nav,
  buttons, form or Actions column on paper.
- Exam detail page links to it ("Date Sheet" button in the header).
- Read-only for teachers/students/parents (no form, no publish
  buttons); students/parents see the "not published yet" empty state
  while the sheet is DRAFT.

### Seed

One PUBLISHED sample sheet for the seeded Mid-Term Examination
(Class-1 & Class-2, all 6 subjects, 2026-12-08 → 2026-12-12,
09:00–11:00, PE in an afternoon session 12:00–13:00 on Dec 12,
Room 1/2, invigilators Fatima EMP-0001 / Ahmed Raza EMP-0002).
Idempotent upsert — re-running the seed never duplicates it.

## Verification

- **Unit:** 374/374 pass (was 363; +11 new — `timesOverlap` 5 tests,
  `computeAdmissionFeeSummary` 6 tests).
- **E2E:** 207/207 pass across all 16 suites (was 198; results suite
  28/28 incl. 9 new date-sheet tests: 404 before creation, 403 for
  teacher/accountant creation, create + 409 duplicate, publish-empty
  400, row validation — date window, times, non-exam subject,
  other-year class, duplicate 409, overlap 400, back-to-back allowed
  — invigilator + edit + delete, DRAFT hidden from student/parent
  (404) and accountant (403), publish + per-role scoping with audit
  entry, delete-PUBLISHED 400 → unpublish → delete → 404).
  E2E runs `--runInBand` (shared test DB).
- **Typecheck:** clean (API + web + shared). **Web ESLint:** clean.
- **Builds:** `next build` and `nest build` both pass (the date-sheet
  route is in the Next route table).
- **Boot smoke test:** dev servers booted; API health 200; web login
  200; dashboard summary live numbers (12 students, 3 teachers,
  Dec fees collected Rs 1,225.00 / pending Rs 1,269.00, expenses
  Rs 500.00, 2 defaulters; today 4 present / 8 unmarked); date sheet
  PUBLISHED with 12 rows; public settings PKR / Asia/Karachi /
  hasLogo true.
- **Browser (Playwright, headless Chromium, local dev servers):**
  dashboard (light + dark), student profile (screen + real A4 PDF),
  new-student form print (real A4 PDF), date sheet (screen light +
  dark + real A4 PDF) — all inspected. The A4 admission PDF shows
  only the admission form (Ayesha Khan, ADM-2026-0001, Class-1 ·
  Section A · Roll No. 1, monthly fee Rs 170.00, declaration,
  signatures); the A4 date-sheet PDF shows only the timetable
  (12 rows). The `print-hidden` bug in §2c was found and fixed this
  way. Dark mode is correct on both pages checked.
- **Seed:** re-run after the migration — date sheet created
  (PUBLISHED, 12 rows, verified by a direct Prisma query).

## Deliberately not built

- Health/immunization and full consent sections on the admission form
  (no such data is collected — §1a).
- WhatsApp Business API or any date-sheet notifications (wa.me links
  only, per Phase 7/8 policy; the date sheet has no messaging).
- AI/predictive dashboard features (§1b).
- A date-sheet PDF download (browser print covers the paper workflow,
  per the standing Print requirement; server PDFs stay where the
  original spec requires them).
- Per-section date sheets (rows are per class; sections share a
  class's timetable, matching how exams are organised).
- A full re-skin (§3).

## Still needed from Mohsin (unchanged)

- **Change the admin password** (most urgent; the default is in the
  public GitHub repo; since Phase 3 a change sticks).
- Real PKR fee amounts per class (new classes carry Class-1 demo
  amounts marked DEMO).
- Subjects for Play-Group, Nursery, K-G, Class-7–10.
- Real holidays to add (none seeded; Sunday is the weekly holiday).
- School's real Bank IBAN in Settings → Bank details if he wants it
  on receipts (never invent one).
- School phone/address/email in Settings (still null on the live
  public settings).
- Older open items: leave entitlement balances (needs a policy
  decision), bank-details at-rest encryption, recurring expenses,
  per-account rate limiting, breached-password check, Docker Compose
  verification, live browser click-through of the Render app.

## Environment note (2026-12-10)

This VM was replaced since Phase 5, so its compiled-Postgres setup was
gone. PostgreSQL 16 was installed from apt instead
(`sudo apt-get install postgresql-16`, cluster `16/main` on :5432 —
the apt lock cleared after the OS-intent replay finished), role `sms`
+ databases `school_management` / `school_management_test` recreated
from `.env`, migrations applied, seed re-run. `~/workspace/pg-env.sh`
is stale (it points at the old `/opt/pg16` build) but its Prisma-engine
exports are still the ones to use. The login endpoint throttles to
5 attempts / 15 min per IP — repeated Playwright logins tripped it
once during verification; the window cleared on its own.
