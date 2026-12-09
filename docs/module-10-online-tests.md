# Module 10 — Online Tests

Question bank, timed tests with server-side timing, progressive answer
saving, automatic marking of objective questions, teacher marking of
short answers, and reports by student, class, subject and question.
Online tests are a separate system from exams (Module 5) — they are not
merged: exams are teacher-entered marks with rankings and promotion;
online tests are student-taken timed quizzes with auto-marking.

## Data model

Migration `20261208184330_module10_online_tests`:

| Table | Purpose |
| --- | --- |
| `online_questions` | One question per subject + class: `type` (MCQ / TRUE_FALSE / SHORT), `prompt`, `options` (JSON array), `correctAnswer` (JSON), `marks`, `difficulty` (EASY / MEDIUM / HARD), `topic`, soft-delete. |
| `online_tests` | Per class + subject + academic year (term optional): `title`, `instructions`, `durationMinutes` (1–480), `opensAt`, `closesAt`, `shuffleQuestions`, `status` (DRAFT / SCHEDULED / ACTIVE / CLOSED), `publishedAt`/`publishedBy`, `closedAt`/`closedBy`, soft-delete. Total marks are derived from the linked questions, never stored. |
| `online_test_questions` | Ordered link test ↔ question, composite PK (testId, questionId), unique (testId, sequence), 1-based contiguous sequence. No marks override — the architecture defines none, so a question's marks are the same everywhere it is used. |
| `online_test_attempts` | One attempt per student per test (unique testId + studentId — no re-attempts; the architecture defines none). `startedAt`, `expiresAt`, `submittedAt`, `status` (IN_PROGRESS / SUBMITTED / EXPIRED), `submitKind` (MANUAL / AUTO), `score` (cached derivation), `maxScore` (frozen at start), `questionOrder` (JSON — the frozen order the student saw, shuffled or sequential). |
| `online_test_answers` | One per attempt + question: `answer` (JSON, null clears), `isCorrect` / `marksAwarded` (nullable — null until marked), `markedBy`/`markedAt`. |

## Timing rules (enforced server-side)

- Deadline = `min(startedAt + durationMinutes, closesAt)`. The client
  countdown is display-only; the timer cannot be gamed.
- `startAttempt` refuses a test that is not effectively ACTIVE (before
  `opensAt`, after `closesAt`, or still DRAFT / already CLOSED) and
  refuses a second attempt for the same student + test (409).
- `saveAnswer` and `submitAttempt` first check the deadline: if the
  deadline has passed, the attempt is auto-submitted as EXPIRED with
  `submittedAt` = the deadline and `submitKind` = AUTO, and the save is
  rejected / the submit returns the expired attempt. Whatever answers
  were saved progressively are kept and marked.
- `close` auto-submits every in-progress attempt as EXPIRED (same
  marking path) before closing the test.

## Marking rules

- Objective questions (MCQ, TRUE_FALSE) are auto-marked at submit
  time: exact match with the question's `correctAnswer` earns full
  marks, anything else earns 0. There is no partial credit.
- SHORT answers are never auto-marked. They stay `isCorrect = null`,
  `marksAwarded = null` until a teacher marks them (`marksAwarded`
  0–question marks; `isCorrect` defaults to true only when full marks
  are awarded). Marking recomputes the attempt score and is
  audit-logged (`ONLINE_TEST_ANSWER_MARKED`).
- `score` is a cached derivation: it is recomputed from the answers on
  every marking event (submit, expiry, manual mark). `isCorrect` /
  `marksAwarded` are stored as the derivation result, but the source of
  truth for correctness is always the question's `correctAnswer` at
  marking time.
- Percentages are half-up to 2 decimal places. Score bands are
  0–39 / 40–59 / 60–79 / 80–100.
- Students see their score immediately after submit. Correct answers
  are hidden until the test closes (`showCorrectAnswers` = staff, or
  effectively CLOSED). Test questions are never sent to students before
  the test starts — the list endpoint returns DRAFT tests only to staff,
  and students see a test only once it is published.

## Lifecycle

- DRAFT → publish (requires ≥1 question and `closesAt` in the future)
  → SCHEDULED or ACTIVE depending on the window → CLOSED (after
  `closesAt`, or by explicit close). `effectiveStatus` is computed at
  read time and never mutates the stored row: SCHEDULED → ACTIVE inside
  the window, → CLOSED after it; ACTIVE → SCHEDULED before the window
  (only reachable if the window was edited while DRAFT), → CLOSED after.
- Questions and tests are frozen once published: editing a question
  used by a published test, editing an ACTIVE/CLOSED test, setting
  questions on a non-DRAFT test, and deleting a published test all
  return 409. Deleting a question removes it from DRAFT tests only
  (resequencing them) and is a soft-delete; deleting a test is a
  soft-delete and is admin-only, DRAFT-only, with no attempts.
- One syllabus-style scoping rule for teachers: a teacher may
  create/edit tests and questions only for their own class-subjects —
  assigned subject teacher, or class teacher of a section of the class
  (Module 5 precedent). Reports follow the same "own tests" rule.

## RBAC (service layer, 404-not-403 for out-of-scope)

| Role | Access |
| --- | --- |
| Super Admin / Admin | Full: question bank, tests, lifecycle, all reports, manual marking. |
| Teacher | Create/edit questions and tests only for own class-subjects; reports only for own tests; manual marking on own tests. |
| Accountant | No access (excluded from the controller's READERS). |
| Student | Start/answer only their own attempts, for tests assigned to their enrolled class, inside the window. Sees own attempts and own results. |
| Parent | Read-only summaries for their own children (attempt lists, student report). |

Every create/update/lifecycle event is audit-logged
(`ONLINE_QUESTION_CREATED/UPDATED/DELETED`,
`ONLINE_TEST_CREATED/UPDATED/QUESTIONS_SET/PUBLISHED/CLOSED/DELETED`,
`ONLINE_TEST_ATTEMPT_STARTED/SUBMITTED/EXPIRED`,
`ONLINE_TEST_ANSWER_MARKED`). Academic records are never hard-deleted.

## Endpoints (`/api/v1/online-tests`)

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/questions` | Create a bank question. |
| GET | `/questions` | Filters: classId, subjectId, type, difficulty, search, topic; sort `createdAt`/`prompt`, order asc/desc. |
| GET | `/questions/:id` | |
| PATCH | `/questions/:id` | Frozen (409) when used by a published test. |
| DELETE | `/questions/:id` | Soft-delete; removed from DRAFT tests only. |
| POST | `/tests` | Create a DRAFT test (year is derived from the class). |
| GET | `/tests` | Staff: scoped list; students: assigned tests with `myAttempt`. |
| GET | `/tests/:id` | Includes questions, `effectiveStatus`, `isOpenNow`, totals, `myAttempt`. |
| PATCH | `/tests/:id` | DRAFT only. |
| POST | `/tests/:id/questions` | Set the ordered question list (DRAFT only). |
| POST | `/tests/:id/publish` | DRAFT only, ≥1 question, closesAt in future. |
| POST | `/tests/:id/close` | Auto-submits in-progress attempts as EXPIRED. |
| DELETE | `/tests/:id` | Admin-only, DRAFT-only, no attempts. |
| POST | `/tests/:id/start` | Student only; returns the take view with `remainingSeconds`. |
| GET | `/attempts` | Scoped list (student: own; parent: children; staff: own tests). |
| GET | `/attempts/:id` | Result + per-question review; `showCorrectAnswers` per the rule above. |
| GET | `/attempts/:id/take` | Student only, IN_PROGRESS only; saved answers ride on each question (`answer`, null when unanswered). |
| POST | `/attempts/:id/answers` | Progressive save; `answer: null` clears. Validated per question type. |
| POST | `/attempts/:id/submit` | Auto-marks objective answers; double submit returns the finished attempt. |
| POST | `/attempts/:id/answers/:questionId/mark` | Teacher marks a SHORT answer. |
| GET | `/reports/class/:testId` | Participants, submitted/expired/in-progress, average, highest/lowest, distribution bands, per-student table. |
| GET | `/reports/question/:testId` | Per-question answered/correct/% correct/average marks; `mostMissed` = every attempted objective question sorted by % correct ascending (lowest first). |
| GET | `/reports/student/:studentId` | Attempts + scores for one student. |
| GET | `/reports/subject` | `?subjectId&academicYearId` — per-test summaries for a subject. |

## Web (`apps/web/src/app/(app)/tests/`)

- `/tests` — list with filters (class, subject, status, search). Staff see
  attempts and pending-manual counts; students see their attempt state
  (Not started / In progress / Submitted score / Expired) with Start /
  Continue / View result actions.
- `/tests/questions` — question bank: filters, create form (MCQ options
  with a correct-option radio, TRUE_FALSE fixed options, SHORT expected
  answer as the marking guide), edit, delete.
- `/tests/new` — create a draft test (class, subject, year → term,
  duration, window, shuffle). Questions are picked on the detail page.
- `/tests/[id]` — detail: status, window, totals, question list, staff
  actions (edit details, set questions from the bank, publish, close,
  delete) and the student start/continue/result actions.
- `/tests/attempts/[id]/take` — one question at a time with prev/next
  and a navigator grid, visible countdown (auto-submits at zero),
  debounced progressive saving with a Saved/Saving indicator, submit
  with confirmation (warns about unanswered questions).
- `/tests/attempts/[id]` — result: score, percentage, pending-manual
  count, per-question review (selected vs correct highlighting after
  close), teacher marking UI for SHORT answers.
- `/tests/[id]/reports` — class report (participants, average,
  highest/lowest, distribution bars, per-student table) and question
  analysis (% correct, most-missed list), with **Print** (shared
  PrintButton + print stylesheet).
- Sidebar entry "Online Tests" (Super Admin, Admin, Teacher, Student,
  Parent). Shared helpers in `apps/web/src/lib/online-tests.ts`
  (status/type badge classes, countdown formatter).

## Seed (idempotent)

`seedModule10` in `prisma/seed.ts`:

- **First student logins in the system** — no student login existed
  before Module 10 (Module 2 noted this as not built yet):
  `ayesha.khan@student.local` / `omar.ali@student.local`, password
  `Student@123456`, `mustChangePassword: true`, linked to Ayesha Khan
  (ADM-2026-0001) and Omar Ali (ADM-2026-0002), both in Grade 1-A.
- **Question bank**: 10 questions — 5 Grade 1 English, 5 Grade 1
  Maths (MCQ, TRUE_FALSE and SHORT mixed, EASY/MEDIUM).
- **One published test**: "Grade 1 English — Weekly Quiz", 4 questions
  (2 MCQ + 1 TRUE_FALSE + 1 SHORT, 7 marks total), 30 minutes. Its
  window is relative to the seed run (today → +7 days), refreshed on
  re-seed, so the demo test is always takable.
- **Two submitted sample attempts only** — in-progress attempts are
  not seedable as in-progress: Ayesha 5/7 = 71.43% (MCQ correct, MCQ
  wrong, TRUE_FALSE correct, SHORT marked 2/3 by the teacher) and Omar
  3/7 = 42.86% (MCQ correct, MCQ correct, TRUE_FALSE wrong, SHORT
  unanswered). The class report therefore shows 2 participants, average
  4/7, distribution 40–59: 1, 60–79: 1.

## Decisions

1. **Question types**: the architecture defines MCQ, TRUE_FALSE and
   SHORT ("short is manually marked") — all three are built, with
   difficulty EASY/MEDIUM/HARD (the architecture has a difficulty field
   without defined values).
2. **No re-attempts**: the architecture defines none, so a second
   attempt is rejected with 409.
3. **No marks override on TestQuestion**: the architecture defines
   none, so a question's marks are the same in every test that uses it.
4. **Results visibility**: the architecture is silent, so the score is
   shown immediately after submit but correct answers only after the
   test closes (staff always see them).
5. **One attempt per student per test, one test per class + subject +
   year/term**: enforced by unique constraints and service checks.
6. **Score is a cached derivation** recomputed from answers on every
   marking event; `maxScore` is frozen at attempt start so later
   question edits cannot change a finished attempt's denominator.
7. **Seed attempts are submitted only**: an in-progress attempt has a
   live deadline, so seeding one would be wrong data on the next day.
8. **Student logins**: created for this module because no student login
   existed; the same two accounts are the ones e2e tests use as the
   student actors (created directly in the test setup, like Module 2's
   guardian logins).

## Verification (2026-12-08, this sandbox)

- Root typecheck (all workspaces): clean.
- API unit tests: **281/281** (233 before + 48 new: `tests.marking.spec.ts`
  21 — scoring, percentages, bands/distribution, item analysis,
  deadline/remaining-seconds, shuffle — and
  `online-tests.service.spec.ts` 27 — scoping, freeze rules, attempt
  rules, manual marking, report maths, mocked Prisma).
- API e2e tests: **156/156** (140 before + 16 new in
  `online-tests.e2e-spec.ts`: bank scoping, draft invisibility, publish
  freeze, future-window/second-attempt rejection, progressive save +
  null-clear, auto-marking, manual marking, deadline expiry, close
  auto-submit, class/question/student/subject reports, forbidden
  access as teacher of another class / parent of another child /
  student of another student's attempt).
- `prisma migrate deploy` + `prisma:seed` run twice: idempotent
  (10 questions, 1 test, 2 attempts, 7 answers, scores 5/7 and 3/7).
- `nest build` and `next build` both succeed (all 7 test routes:
  `/tests`, `/tests/[id]`, `/tests/[id]/reports`, `/tests/attempts/[id]`,
  `/tests/attempts/[id]/take`, `/tests/new`, `/tests/questions`).
- Boot smoke test of the built API: `/api/v1/health/live` 200,
  `/api/v1/health/ready` 200, login as seed admin 200, Swagger 200,
  `GET /online-tests/tests` returns the seeded quiz (ACTIVE),
  class report (2 participants, average 4/7, distribution 40–59: 1,
  60–79: 1), question report (most-missed Q2 50%, Q3 50%, Q1 100%).
- Docker Compose still unverified (no Docker in this workspace).

## Bugs found and fixed

1. **Web: `Paginated` uses `.data`, not `.items`** — the new tests
   list, question bank and test detail pages read `result.items` and
   would have rendered nothing at runtime. Fixed to `.data` (caught by
   `next build` type-checking; the root `tsc --noEmit` pass did not
   flag it — see bug 5).
2. **Web: `PublicOnlineTestQuestion` carries no `options`** — the
   detail page tried to render them. Removed; options are only shown
   on the take page and in the attempt review (where the type carries
   them).
3. **Web: `TestClassReport` field names** — the reports page used
   `className`, `subjectName`, `maxScore`, `enrolled`,
   `pendingManualCount`, `band.label`, `attemptedCount`,
   `correctCount` and a per-row `attemptId` that do not exist on the
   real interfaces. Fixed to `totalMarks`, `submitted`/`expired`/
   `inProgress`, `band.band`, `answered`/`correct`, nullable
   `percentCorrect`/`averageMarks`, pending-manual summed from the
   question report, and the per-student table keyed by `studentId`
   without a per-attempt Review link.
4. **Web: `PublicOnlineTestAttemptSummary` has no
   `className`/`subjectName`** — the attempt review subtitle now shows
   student name + admission number. `PublicAttemptTake` has no
   `answers` record or `testDurationMinutes` — saved answers ride on
   each question (`q.answer`), and the duration field is
   `durationMinutes`; the take page now builds its answer state from
   the questions.
5. **Web: `createOnlineTest` takes no `academicYearId`** — the service
   derives the year from the class. Removed from the create payload
   (the year selector remains to filter the term list).
6. **Web: `ApiClientError` exposes `status`, not `statusCode`** —
   fixed the take page's 409/404 redirect check.
7. **Web: `window.setTimeout` returns `number`** — the debounce-timer
   ref was typed as `ReturnType<typeof setTimeout>` (Node's `Timeout`).
   Typed as `number`.
8. **Web: `noUncheckedIndexedAccess`** — `take.questions[index]` is
   possibly undefined; added an explicit guard rendering an error
   state.
9. **Web: list query types require `sort`/`order`** — the shared
   `z.infer` query types make the defaulted fields required (same
   trap as Module 9 bug 3). All three list calls now pass them.
10. **Web: unused `selectClass` constant** in the test detail page —
    ESLint `no-unused-vars` fails `next build` (same trap as Module 9
    bug 4).
11. **E2E (found earlier, recorded here for completeness)**:
    `@IsDefined()` on the save-answer DTO rejected the `null` that
    clears an answer — fixed with `@Allow()` (a bare property is
    rejected by the global whitelist pipe, and the service now rejects
    `undefined` explicitly); class/question reports were too broad for
    teachers — tightened to the "own tests" rule (`canWrite` or 404).
12. **Unit (found earlier)**: the service spec's fixed Dec 8 morning
    fixtures failed against the real clock — switched to time-relative
    helpers (`minutesFromNow`, `openWindow`, `futureWindow`).

## Open follow-ups (not built in this module)

- The online-tests pages have not had a live browser click-through
  yet (built and typechecked only — same standing note as the fees,
  teachers, expenses, inventory and syllabus pages).
- Recharts is still not installed; the dashboard (Module 11) will
  need it for charts. The class-report distribution is its input.
- No re-attempts, no per-question time limits, no question images,
  no negative marking — none of these are defined in the architecture.
- The two student logins share the seed password `Student@123456`
  with `mustChangePassword: true`; change before real use, as with the
  other seed accounts.
