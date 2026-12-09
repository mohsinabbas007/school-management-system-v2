# Module 5 — Results & Promotion

Exams, mark entry, the results engine (totals, grades, rankings), report-card
PDFs, and promotion (rules, preview, override, confirm).

## What was built

### Data (migration `20261208161835_module5_results`)

| Model | Purpose |
|---|---|
| `Exam` | One exam per academic year + term (term optional, for annual exams). Type `CLASS_TEST` / `MIDTERM` / `FINAL` / `MOCK`. Status `DRAFT → OPEN → LOCKED → PUBLISHED`. **No weight field** — the architecture defines no exam weighting, so none was invented; every exam is graded on its own marks. |
| `ExamSubject` | Which subjects an exam covers, with the exam's max marks per subject. Defaults to the class scheme (`ClassSubject.maxMarks`) at setup and can be overridden per exam. |
| `Mark` | One per student per exam per subject. `marksObtained` (Decimal), `isAbsent`, `enteredById`. Unique on (exam, enrolment, class, subject). Never hard-deleted; corrections are updates, audit-logged. An absent student has 0 marks and the subject still counts towards the total. |
| `Result` | The engine's computed snapshot per enrolment per exam: `totalObtained`, `totalMax`, `percent`, `grade`, `positionInClass`, `positionInSection`, `status` (`DRAFT` / `PUBLISHED`), `reportCardFileId` (stored PDF). Recomputed whenever marks change while the exam is OPEN, finalised at publish. |
| `PromotionRule` | Pass criteria per class per year: `minPercent`, `minPerSubjectPercent`, `maxFailedSubjects`, `requireAttendancePercent` — any criterion can be disabled (null). Default rule: **minPercent 40, everything else off** (architecture §18: "pass at 40% overall"). |
| `PromotionRun` | `PREVIEW` → `CONFIRMED` / `CANCELLED`. Records from/to year and class, the deciding exam, and the creator. `toClassId` is null for a graduating (top-level) class. |
| `PromotionDecision` | One per student per run: `outcome` (`PROMOTE` / `REPEAT` / `MANUAL`), `toClassId`, `overallPercent`, `grade`, `failedSubjects`, `attendancePercent`, `isBorderline`, `reason`, `overrideReason`, `decidedById`. |

Promotion reuses the existing `Enrollment.previousEnrollmentId` chain (Module 2):
confirming a run creates **new** Enrolments in the target year linked to the
old ones, and only re-marks the old enrolment `PROMOTED` / `REPEATED`.
Previous years' enrolments and results are never touched.

### Grading and pass criteria (decisions)

- **Grades are derived, never stored as the source of truth.** A Mark stores
  obtained marks; the engine computes percent (2 decimals, half-up) and looks
  the grade up in the school's configured grading scale (settings row, else the
  "Default Percentage Scale"). The `Result` row caches the computed values so
  a published result never changes when the scale is edited later — the raw
  marks remain the source of truth and a recompute reproduces them.
- **Pass is overall 40% by default** (architecture §18). Per-subject failure
  is reported on every result (a subject is failed when its percent is below
  the rule's `minPerSubjectPercent`, else below the class's `passMarks`), and
  the rule can make it a promotion blocker via `maxFailedSubjects`.
- **Rankings use standard competition ranking (1, 2, 2, 4)** per class and per
  section. Ties on total are broken by core-subject total, then admission
  number (deterministic; a genuine tie on total *and* core shares a position).
- **Borderline** = overall percent within 5 points below the pass mark, or a
  failed-subject count exactly at the limit.
- **A student with no result for the deciding exam repeats** ("No result for
  the deciding exam") — promotion never happens on missing data.
- **Attendance percent** (report cards and the promotion rule) uses Module 3's
  semantics exactly: SchoolDay rows win, missing days fall back to Mon–Fri,
  and the percent counts PRESENT + LATE over working days.
- **ExamSubject.maxMarks vs ClassSubject.maxMarks.** The architecture's Mark
  row says marks are "validated against ClassSubject.maxMarks", while its
  ExamSubject row carries "max marks per subject". Resolution: the exam's
  scheme governs the exam (`ExamSubject.maxMarks`, defaulted from the class
  scheme at setup); `ClassSubject.maxMarks` stays the per-class default for
  future exams. Changing max marks or removing a subject is refused once that
  subject has marks.
- **Report-card positions are staff-only.** Students and parents get the same
  PDF without positions (the PDF generator takes an `includePositions` flag;
  the web page and the API strip positions for those roles).
- **Accountant has no access to results.** The architecture matrix (p.14) says
  "R — totals only" for the accountant, but the task brief says "Accountant no
  access to results" and the brief wins. A "totals only" view would need a
  dedicated aggregate endpoint; none is built here.

### Exam lifecycle

`DRAFT → OPEN → LOCKED → PUBLISHED`, with an audited unlock back to `OPEN`
from `LOCKED` or `PUBLISHED` (Admin only, reason required). Marks can be
entered or corrected only while `OPEN`. Publishing recomputes every result
and marks them `PUBLISHED`; unlocking returns results to `DRAFT` so students
and parents stop seeing them. Publishing requires at least one subject.
Only a `DRAFT` exam with no marks can be edited or deleted.

### API (base `/api/v1`, module `results`)

| Endpoint | Roles | Notes |
|---|---|---|
| `POST /results/exams` | Admin | Creates a DRAFT exam |
| `GET /results/exams`, `GET /results/exams/:id` | Staff | Filters: year, term, type, status |
| `PATCH /results/exams/:id` | Admin | DRAFT only |
| `DELETE /results/exams/:id` | Admin | DRAFT with no marks only |
| `POST /results/exams/:id/subjects` | Admin | Subject setup; guarded once marks exist |
| `POST /results/exams/:id/open` | Admin | DRAFT → OPEN, or unlock from LOCKED/PUBLISHED |
| `POST /results/exams/:id/lock` | Admin | OPEN → LOCKED |
| `POST /results/exams/:id/publish` | Admin | Recomputes all results, marks them PUBLISHED |
| `POST /results/exams/:id/unlock` | Admin | Reason required, audit-logged |
| `GET /results/exams/:id/marks` | Staff | Mark-entry grid (class + subject + optional section) |
| `POST /results/exams/:id/marks/bulk` | Admin, Teacher | Grid save; per-row errors don't block valid rows |
| `POST /results/exams/:id/marks` | Admin, Teacher | Single mark |
| `PATCH /results/marks/:id` | Admin, Teacher | Correction; reason required, audit-logged |
| `GET /results/exams/:id/results` | Staff | Class results with rankings, average, pass/fail |
| `GET /results/students/:studentId` | All | Own results only; students/parents see published only, without rankings |
| `GET /results/students/:studentId/report-card` | All | Report-card data for the print view |
| `GET /results/exams/:id/report-cards/:studentId` | All | Real PDF download (stored, regenerated on demand) |
| `GET /promotion/years` | Admin | Academic years with terms (exam + promotion pickers) |
| `GET /promotion/rules` | Admin | Rule for a class (default when none saved) |
| `POST /promotion/rules`, `PATCH /promotion/rules/:id` | Admin | Create/update a rule |
| `POST /promotion/runs/preview` | Admin | Computes decisions; creates no enrolments |
| `GET /promotion/runs`, `GET /promotion/runs/:id` | Admin | Run list / detail |
| `PATCH /promotion/runs/:id/decisions/:decisionId` | Admin | Manual override; reason required, audit-logged |
| `POST /promotion/runs/:id/confirm` | Admin | Creates next-year enrolments; idempotent |
| `POST /promotion/runs/:id/cancel` | Admin | Cancels a preview run |

Teacher scoping: a teacher may enter/correct marks for a subject they teach
(`ClassSubject.teacherId`) or for a section they are class teacher of, and
read results only for their own classes. Out-of-scope reads are **404, not
403**. Student/Parent reads are scoped to their own records (or children).

### Report-card PDFs

Rendered with **pdf-lib** (same as Module 4 receipts). A generated PDF is
stored under `UPLOADS_DIR/report-cards/<result-id>.pdf` as a `FileObject`
linked to the `Result`. A stored file is reused; a missing file is
regenerated on demand. When marks change, the link is cleared so the next
download regenerates. The card shows the school name, exam/term/year,
student, subject table (max / obtained / % / grade, absent flagged), totals,
overall % and grade, position (staff only), term attendance summary, and the
grading-scale legend.

### Promotion

1. **Preview** (`POST /promotion/runs/preview`): requires a PUBLISHED deciding
   exam and a target year different from the source year. The promote target
   is the class one level above the source class in the target year (or null
   for a graduating class); the repeat target is the same-level class, which
   must exist. The run and its decisions are saved with status `PREVIEW` —
   no enrolments are created.
2. **Override**: an admin may flip any decision to `MANUAL` with a chosen
   destination and a required reason (audit-logged as `PROMOTION_OVERRIDDEN`).
3. **Confirm** (`POST /promotion/runs/:id/confirm`): creates the next-year
   enrolments in one transaction. Section: same section name in the target
   class when it exists, else the first section. Roll number: kept when free
   in the target section, else the next free number. Graduating students get
   no enrolment and their student status becomes `GRADUATED`. Confirming an
   already-confirmed run is a no-op, and a student who already has a
   target-year enrolment is skipped — enrolments are never duplicated.

### Web

- `/results` — exams list (year/status filters) + create-exam form (staff);
  students/parents see "My results" with their children instead.
- `/results/exams/[id]` — exam detail: status actions (open/lock/publish/
  unlock with reason), subject setup with max marks, links to mark entry and
  class results.
- `/results/exams/[id]/marks` — mark-entry grid (class/section/subject
  pickers, per-student marks, absent flag, per-row validation, correction
  reason when an existing mark changes).
- `/results/exams/[id]/results` — class results with rankings, average,
  pass/fail counts, link to each student's report card.
- `/results/students/[studentId]` — report card (subject breakdown, totals,
  attendance, grading scale) with **Download PDF** and **Print** (shared
  `PrintButton` + print stylesheet).
- `/results/promotion` — promotion preview (pickers + rule editor), decisions
  table with borderline flags and per-row override controls, confirm/cancel,
  recent runs.
- Sidebar: "Results" entry (all roles except Accountant).

## Seed

`seedModule5` (idempotent — the exam, its subjects and marks are created
only when missing, so re-running never overwrites a teacher's marks):

- **Mid-Term Examination**, Term 2, 2026-12-08 → 2026-12-12, status
  `PUBLISHED`, all 6 subjects at max 100.
- Sample marks for all 12 students (72 marks): Ayesha Khan tops the school
  (91.83%, A+), **Daniyal Iqbal fails overall (31.83%, F)**, **Ali Nawaz is
  borderline (38.83%, F — within 5 points of the 40% pass mark)**, Hassan Raza
  is absent for PE (0 marks, `isAbsent`). Results and rankings are computed
  with the same rules as the engine. **Nobody is pre-promoted.**

## Tests

- Unit (`apps/api/src/modules/results/`): `results.engine.spec.ts` (13 tests:
  grade derivation at band boundaries, percentage, standard competition
  ranking with ties, promotion outcomes incl. borderline / failed-subject
  limit / attendance requirement) and `report-card-pdf.service.spec.ts`
  (4 tests: real PDF header/EOF/size, parent view without positions,
  store + read-back, missing file → null).
- E2E (`apps/api/test/results.e2e-spec.ts`, 18 tests): exam CRUD + date
  validation, subject setup + guards, mark entry blocked while DRAFT, open/
  list, mark grid scoping, bulk save with per-row errors (not enrolled,
  duplicate, over-max, absent-with-marks), subject-setup guards, correction
  with reason + audit, rankings + class summary, unpublished results hidden
  from students/parents, publish + parent/student visibility without
  rankings (404-not-403), report-card PDF (real %PDF bytes, stored + reused,
  parent own/other), lock/unlock lifecycle (reason required, audited),
  promotion rule changes driving outcomes, preview (counts, borderline, no
  enrolments created, validation), override with reason + audit, confirm
  (enrolments created with `previousEnrollmentId`, old enrolments re-marked,
  results untouched, idempotent re-confirm), cancel + refuse to confirm.

## Verification

- Root typecheck (all workspaces): **pass** (`npm run typecheck` — shared,
  api, web all clean).
- API unit tests (all suites): **pass — 106/106** (`npx jest` in
  `apps/api`; Module 5 adds 17: engine 13, report-card PDF 4).
- API e2e tests (all suites): **pass — 79/79** (auth 13, rate-limit 2,
  students 18, attendance 11, fees 17, results 18).
- `prisma migrate deploy` + `prisma:seed`: **pass** (no pending migrations;
  seed re-run idempotent; verified by SQL: 72 marks, 12 results, Ayesha
  91.83% A+, Ali 38.83% borderline, Daniyal 31.83% fail, 1 absent mark).
- `nest build` and `next build`: **pass** (all 6 results routes in the
  Next build output).
- Boot smoke test of the built API (`node apps/api/dist/main.js`):
  health/live **200**, login **200**, `GET /results/exams` **200**,
  `GET /results/students/:id` **200**, report-card PDF download **200**
  (`application/pdf`, `%PDF-1.7`, 2790 bytes), Swagger **200** in dev mode
  (disabled in production by design — `NODE_ENV=production` returns 404
  for `/api/docs`, as intended).
- Docker Compose was **not** tested (Docker is unavailable in this VM).

## Bugs fixed during verification

1. **E2E `beforeAll` never pointed the app at the test database.**
   The spec created its users in `school_management_test` (via its own
   `PrismaClient`) but the Nest app read `DATABASE_URL` from `.env`
   (`school_management`), so the first login returned 401 and every test
   failed. Fix: `process.env.DATABASE_URL = TEST_DATABASE_URL;` as the first
   line of `beforeAll`, exactly as the fees spec does. (The fees suite passed
   throughout, which isolated it to this spec.)
2. **Redacted placeholders copied into the spec.** The JWT-secret and
   `TEST_DATABASE_URL` lines were copied from a redacted display of the fees
   spec, so the file literally contained `<redacted>` and ts-jest refused to
   compile it. Fix: copy the lines file-to-file (verified identical by hash),
   never re-type a displayed secret.
3. **pdf-lib compresses content streams.** The PDF unit test searched the raw
   bytes for student names and failed. Fix: verify the PDF the way the receipt
   spec does — `%PDF-` header, `%%EOF`, non-trivial size — and rely on the
   e2e test for the download flow.
4. **Ranking test expectation vs standard competition ranking.** A test
   expected two students tied on total *and* core marks to get different
   positions (2 and 3); they correctly share position 2. Fix: corrected the
   test (the admission-number tie-break only makes the order deterministic).
5. **API typecheck: `noUncheckedIndexedAccess`.** Two spots (`marks[0]`,
   `errors[0]`) needed explicit guards. Fixed at the source.
6. **Web typecheck.** `Paginated` uses `data` (not `items`); the shared
   promotion-rule input type is `PromotionRuleInput` (not
   `CreatePromotionRuleInput`); two possibly-undefined array accesses needed
   guards. Fixed at the source.
