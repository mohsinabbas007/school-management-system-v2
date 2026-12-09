# Module 9 — Syllabus

Syllabus by class, subject and term, with ordered topics, completion
tracking and file attachments. Completion is **derived from the topics,
never stored** as a mutable percentage that can drift. Syllabi are
soft-deleted, never hard-deleted, and every create / update / delete /
completion change / attachment change is audit-logged.

## What this module adds

- **Syllabi**: one per class + subject + term (`@@unique([classId,
  subjectId, termId])` — a second one for the same combination is
  rejected with 409). Title, description and objectives; the subject
  must be assigned to the class (a `ClassSubject` row must exist) before
  a syllabus can be created for that combination.
- **Topics**: ordered chapters/units inside a syllabus, with title,
  description, planned start/end dates and a 1-based `sequence` that is
  kept contiguous. Adding a topic appends at the end unless a sequence
  is given (inserting in the middle shifts the rest up); deleting one
  resequences the rest; a reorder endpoint takes the full new order.
- **Completion tracking**: each topic carries a status
  (`NOT_STARTED / IN_PROGRESS / DONE`) plus `completedAt` and
  `completedById`. Marking DONE records who and when; moving off DONE
  clears both. The syllabus progress (`totalTopics`, `completedTopics`,
  `inProgressTopics`, `percent`) is derived on every read.
- **Attachments**: syllabus-level files (JPG, PNG, WebP, PDF, DOC,
  DOCX, TXT; max 10 MB) stored on local disk under `UPLOADS_DIR` — the
  Module 2 upload pattern; no real S3 yet. Removing an attachment
  deletes only the attachment row; the `FileObject` row and the file on
  disk are kept (Module 7 receipt precedent).
- **Progress overview**: one row per class-subject-term in scope, with
  the syllabus (if any) and its derived completion. Class-subjects with
  no syllabus yet are shown with `syllabusId: null` and 0 topics, so
  the overview doubles as a "what is missing" list.
- **Web pages**: syllabus list (filters by class, subject, term and
  search, progress bar per row), create/edit forms, syllabus detail
  (topics with status controls and reorder buttons, attachments,
  progress summary, **Print** reusing the shared PrintButton + print
  stylesheet), and the class/subject progress overview page.

## Data model (migration `20261208181842_module9_syllabus`)

| Table | Notes |
| --- | --- |
| `syllabi` | `classId`, `subjectId`, `termId` (all Restrict), `title`, `description`, `objectives`, `deletedAt` / `deletedById` (soft-delete), `createdById`. Unique `(classId, subjectId, termId)`. |
| `syllabus_topics` | `syllabusId` FK (Cascade), `title`, `description`, `sequence` (unique per syllabus), `status` (`NOT_STARTED / IN_PROGRESS / DONE`), `plannedStartDate` / `plannedEndDate` (`@db.Date`), `completedAt`, `completedById` → `users` (SetNull), `createdById`. |
| `syllabus_attachments` | `syllabusId` FK (Cascade), `title`, `description`, `fileId` → `file_objects` (SetNull, nullable so a row can exist before its file arrives — same convention as `StudentDocument.fileId`), `createdById`. |

Back-relations were added on `classes`, `subjects` and `terms`
(`syllabi`), `file_objects` (`syllabusAttachments`) and `users`
(`completedSyllabusTopics`).

### Completion and ordering rules

1. **Completion is derived** (`syllabus.progress.ts`, unit-tested):
   `percent = DONE / total`, rounded to one decimal; an empty syllabus
   (no topics) is 0%, not undefined. `progressFromTopics` also counts
   `IN_PROGRESS` topics.
2. **Sequence is kept contiguous** (1-based, no gaps): inserting in
   the middle shifts later topics up; deleting one shifts later topics
   down (ascending order, so the freed slot is reused safely); reorder
   requires the full new order — every topic exactly once, no missing,
   no extras, no duplicates (`validateReorder`, unit-tested).
3. **The shift uses two passes via a +1000 offset** — a single
   `increment: 1` `updateMany` trips the unique `(syllabusId,
   sequence)` constraint mid-update (1→2 collides with the existing 2
   before that row moves to 3). Reorder uses the same two-pass offset
   (see bug 1 below).
4. **Planned dates** must be real YYYY-MM-DD dates with start on or
   before end (`validatePlannedDates`, unit-tested).
5. **No hard deletes**: a syllabus is soft-deleted (admin-only); a
   topic delete is an editorial change, audit-logged with its
   before-state, and resequences the rest; an attachment removal keeps
   the file.

## API endpoints (base `/api/v1/syllabus`)

Static routes (`progress`) are declared before the `:id` routes in the
controller (Module 3 route-ordering lesson).

### Syllabi

| Method | Route | Roles | Notes |
| --- | --- | --- | --- |
| `POST` | `/syllabus` | Super Admin, Admin, Teacher | Class/subject/term must exist; subject must be assigned to the class (400 otherwise); duplicate combination → 409. |
| `GET` | `/syllabus` | Staff + Student/Parent (scoped) | Filters `classId`, `subjectId`, `termId`, `search`; `sort` (`title` / `createdAt`), `order`, `page`, `pageSize` (max 100). Each row carries its derived progress, topics and attachments. |
| `GET` | `/syllabus/progress` | Staff + Student/Parent (scoped) | Query `classId`, `termId`, `academicYearId` (defaults to the current year). One row per class-subject-term in scope. |
| `GET` | `/syllabus/:id` | Scoped (see RBAC) | Full detail with topics (sequence order), attachments and progress. |
| `PATCH` | `/syllabus/:id` | Super Admin, Admin, Teacher | Title / description / objectives. Class/subject/term never change. |
| `DELETE` | `/syllabus/:id` | Super Admin, Admin | Soft-delete only. Teachers cannot delete a syllabus (403). |

### Topics

| Method | Route | Roles | Notes |
| --- | --- | --- | --- |
| `POST` | `/syllabus/:id/topics` | Super Admin, Admin, Teacher | Appends at the end; an explicit `sequence` inserts in the middle (shifts the rest). Planned dates validated. |
| `POST` | `/syllabus/:id/topics/reorder` | Super Admin, Admin, Teacher | Body: `topicIds` in the new order — every topic exactly once, or 400. |
| `PATCH` | `/syllabus/:id/topics/:topicId` | Super Admin, Admin, Teacher | Title / description / planned dates. |
| `DELETE` | `/syllabus/:id/topics/:topicId` | Super Admin, Admin, Teacher | Deletes the topic and resequences the rest. Audit-logged. |
| `POST` | `/syllabus/:id/topics/:topicId/status` | Super Admin, Admin, Teacher | Body: `status` (`NOT_STARTED / IN_PROGRESS / DONE`). DONE records `completedById` + `completedAt`; moving off DONE clears both. Audit-logged. |

### Attachments

| Method | Route | Roles | Notes |
| --- | --- | --- | --- |
| `POST` | `/syllabus/:id/attachments` | Super Admin, Admin, Teacher | Multipart upload (`file` + `title`, optional `description`). JPG/PNG/WebP/PDF/DOC/DOCX/TXT, max 10 MB. |
| `GET` | `/syllabus/:id/attachments/:attachmentId/download` | Scoped | Streams the stored file. |
| `DELETE` | `/syllabus/:id/attachments/:attachmentId` | Super Admin, Admin, Teacher | Deletes the attachment row only — the `FileObject` row and disk file are kept. |

## RBAC (enforced in the service layer, and by `RolesGuard` on the routes)

Architecture §12 matrix, "Syllabus — upload, track completion": Super
Admin / Admin **Full**; Teacher **Partial — own class-subjects**;
Student / Parent **R — own class / children's classes**; Accountant
**— (no access, 403 on every route)**.

- **Super Admin / Admin**: full access; only they may delete a syllabus.
- **Teacher**: reads syllabi of their own classes (sections they are
  class teacher of + subjects they teach). Writes (create, edit,
  topics, completion, attachments) only for class-subjects they teach
  or classes they are class teacher of — the same rule Module 5 uses
  for mark entry (`canMarkSubject`). A teacher of another subject in
  the same class gets 403 on writes; a teacher with no role in the
  class gets 404 on reads (out-of-scope, so existence is never leaked).
- **Student / Parent**: read-only, only syllabi of their own
  (children's) current-year classes. Out-of-scope reads are 404, not 403.
- **Accountant**: 403 on every syllabus route.
- A `classId` filter outside the caller's scope returns an empty list
  (list) or no rows (progress overview) — never the caller's own
  classes. The filter is intersected with the scope, not overridden
  by it.
- Every create / update / delete / reorder / status change /
  attachment change is written to the audit log (after commit, same as
  Modules 2–8).

## Web UI

- **`/syllabus`** — list: class/subject/term/search filters, progress
  bar per syllabus, pagination, links to the progress overview and
  (for managers) the create form.
- **`/syllabus/new`** — create form (class, subject, term selects;
  title, description, objectives). On success goes to the detail page.
- **`/syllabus/[id]`** — detail: overview card with the derived
  progress, topics in order with status select + up/down reorder +
  edit/delete (managers only), add-topic form, attachments
  (upload/download/remove), edit + delete actions, **Print** button
  with a print-only header reusing the shared print stylesheet.
- **`/syllabus/[id]/edit`** — edit form (class/subject/term fixed and
  shown read-only; title, description, objectives editable).
- **`/syllabus/progress`** — overview: class + term filters (defaults
  to the current term), one row per class-subject with a progress bar;
  rows without a syllabus say "No syllabus yet".
- Sidebar entry (BookOpen icon) for Super Admin, Admin, Teacher,
  Student and Parent.
- Shared pieces: `lib/syllabus.ts` (topic-status badge classes),
  `components/syllabus/progress-bar.tsx` (accessible progress bar with
  text, used by the list, detail and overview pages),
  `components/syllabus/syllabus-form.tsx` (create/edit form).

## Seed data (idempotent, `prisma/seed.ts` — `seedModule9`)

Fixed to **Term 2** (Dec 2026 – Mar 2027) so the demo state stays
stable on re-runs:

- **Grade 1 English** — "English — Term 2", 6 topics, 3 DONE (marked
  complete by the seeded teacher), 1 IN_PROGRESS, 2 NOT_STARTED; one
  real attachment PDF ("Term 2 English workbook", generated with
  pdf-lib) stored under `uploads/syllabus/<syllabus-id>/` and linked
  as a `FileObject`, so the download endpoint serves a genuine file.
- **Grade 1 Maths** — "Mathematics — Term 2", 5 topics, 1 DONE, 1 IN
  PROGRESS, 3 NOT_STARTED.
- **Grade 2 Science** — "Science — Term 2", 4 topics, 0 DONE, 1 IN
  PROGRESS, 3 NOT_STARTED.
- Counts after seeding: 3 syllabi, 15 topics, 1 attachment.

## Files

| Area | Files |
| --- | --- |
| Schema | `prisma/schema.prisma` (enum `SyllabusTopicStatus`; models `Syllabus`, `SyllabusTopic`, `SyllabusAttachment`), `prisma/migrations/20261208181842_module9_syllabus/` |
| API | `apps/api/src/modules/syllabus/syllabus.module.ts`, `syllabus.controller.ts`, `syllabus.service.ts`, `syllabus.progress.ts` (pure maths), `dto/syllabus.dto.ts`, `syllabus.progress.spec.ts`, `syllabus.service.spec.ts`; registered in `app.module.ts` |
| Shared | `packages/shared/src/index.ts` (topic statuses/labels, `SYLLABUS_MANAGERS` / `SYLLABUS_READERS`, Zod schemas + `z.infer` input types, public interfaces incl. `PublicSyllabus`, `PublicSyllabusTopic`, `PublicSyllabusAttachment`, `SyllabusProgress`, `ClassSubjectProgress`) |
| Web | `apps/web/src/lib/api-client.ts` (syllabus methods), `apps/web/src/lib/syllabus.ts` (status badge helper), `apps/web/src/components/syllabus/progress-bar.tsx`, `apps/web/src/components/syllabus/syllabus-form.tsx`, `apps/web/src/app/(app)/syllabus/page.tsx`, `syllabus/new/page.tsx`, `syllabus/[id]/page.tsx`, `syllabus/[id]/edit/page.tsx`, `syllabus/progress/page.tsx`; sidebar entry in `apps/web/src/components/layout/sidebar.tsx` |
| Seed | `prisma/seed.ts` (`seedModule9`) |
| Tests | `apps/api/src/modules/syllabus/*.spec.ts`, `apps/api/test/syllabus.e2e-spec.ts` |
| Docs | `docs/module-9-syllabus.md` (this file) |

## Decisions

1. **One syllabus per class + subject + term, no versioning**: the
   architecture (§9) says "one syllabus document per
   class-subject-term" and the brief offered reject-or-version; the
   unique constraint enforces reject (409).
2. **Completion state lives on the topic** (architecture §9:
   `status`, `completedAt`, `completedById`) — no separate
   `SyllabusTopicProgress` table. The percentage is derived on read.
3. **Attachments are syllabus-level only**, not per-topic: the
   architecture gives `Syllabus` a single `fileId`, and the brief's
   attachment model is implemented as multiple syllabus-level
   attachments. Per-topic files would duplicate the same storage for
   no requirement.
4. **Attachment removal keeps the file** (Module 7 receipt precedent):
   only the attachment row is deleted; the `FileObject` row and disk
   file stay.
5. **Teacher write scope = assigned subject teacher OR class teacher**
   (Module 5 `canMarkSubject` precedent). Read scope is class-level
   (their classes), matching results ("R — own classes").
6. **Delete is admin-only**: teachers manage content but cannot
   delete a syllabus.
7. **Subject must be assigned to the class** before a syllabus can be
   created for that combination — a syllabus for an untaught subject
   is a data error, not a draft.
8. **Topic deletion is allowed** (audit-logged, resequences the rest):
   topics are syllabus content, not student records; the audit log
   keeps the before-state, so nothing is lost silently.
9. **No Recharts on the progress page**: the web app has no chart
   library installed, so progress is shown with accessible progress
   bars (same as Modules 7–8). The overview rows are what the Module
   11 dashboard will consume.
10. **Empty syllabus is 0%**, not undefined — a syllabus with no
    topics yet reads as "not started".

## How to run

```bash
# from the repo root; first copy .env.example to .env and edit secrets
npm run prisma:generate   # sandbox: use the engine env vars from docs/module-1-authentication.md
npm run prisma:migrate
npm run prisma:seed       # includes 3 Term 2 syllabi (15 topics, 1 real attachment PDF)
npm run dev:api           # :3001
npm run dev:web           # :3000 — /syllabus, /syllabus/new, /syllabus/progress
```

Log in as the seed Super Admin (`admin@school.local` / `Admin@123456`),
the seeded teacher (`teacher@school.local`, teaches Grade 1 English and
is class teacher of Grade 1-A) or the seeded parent
(`ahmed.khan@example.com`, Ayesha Khan's father, Grade 1).

## Verification (2026-12-08)

- Root typecheck (`npm run typecheck`, all workspaces): **pass**.
- API unit tests: **233/233 pass** (19 suites) — syllabus contributes
  37 (`syllabus.progress.spec.ts` 13: completion maths, reorder and
  date validation; `syllabus.service.spec.ts` 24: create rules incl.
  duplicate 409 / unassigned-subject 400 / teacher scoping, list
  scoping, topic insert/status/reorder, admin-only delete, progress
  overview incl. syllabus-less rows).
- API e2e tests: **140/140 pass** (10 suites) — syllabus contributes 9
  (`syllabus.e2e-spec.ts`): creation rules, list/get scoping
  (teacher own classes, parent own children, student own class,
  accountant 403, 404-not-403), topics (insert-in-the-middle,
  completion with derived progress, reorder + bad orders, delete with
  resequencing), progress overview incl. syllabus-less rows,
  attachments (upload + real `%PDF-` download, disallowed type 400,
  remove), update + admin-only soft-delete.
- Migration `20261208181842_module9_syllabus` applied (10 migrations
  in total); seed run twice (idempotent); counts verified by psql:
  3 syllabi, 15 topics, 4 DONE, 1 attachment.
- `nest build` and `next build`: **pass** (`npm run build`, root, exit 0).
  All 5 syllabus routes in the build output: `/syllabus`,
  `/syllabus/[id]`, `/syllabus/[id]/edit`, `/syllabus/new`,
  `/syllabus/progress`. (One fix during this run: `next build` failed
  first on an unused `SyllabusTopicStatus` import in
  `apps/web/src/lib/api-client.ts` — the `SetSyllabusTopicStatusInput`
  type already carries the status; import removed.)
- Boot smoke test of the built API (`node dist/main.js`, from
  `apps/api`, `SWAGGER_ENABLED=true`): health/live 200, health/ready
  200, login 200 (seed Super Admin), `GET /syllabus` 200 (3 syllabi),
  `GET /syllabus/progress` 200 (108 rows; Grade 1 English 6 topics /
  3 done / 50%, Grade 1 Maths 5 / 1 / 20%, Grade 2 Science 4 / 0 /
  0%), Swagger 200. Server killed by node PID afterwards; port 3001
  confirmed free.
- Docker Compose is **not** verified in this sandbox (Docker unavailable).

### Bugs found and fixed during Module 9 verification

1. **Insert-in-the-middle violated the unique sequence constraint**
   (real service bug, found by the e2e suite): shifting topics up
   with a single `increment: 1` `updateMany` trips the unique
   `(syllabusId, sequence)` constraint mid-update (1→2 collides with
   the existing 2 before that row moves to 3). Fixed with the same
   two-pass +1000 offset the reorder path already uses, and pinned by
   a unit test asserting both passes. The reorder path was already
   safe; `deleteTopic`'s resequencing is safe too (ascending order
   reuses the freed slot).
2. **Test expectations vs the class-teacher rule** (test bugs, not
   service bugs): two e2e assertions expected a 403 for the seeded
   teacher on Grade 1 Maths, but the teacher is class teacher of
   Grade 1-A and may write in Grade 1 (Module 5 precedent) — the
   create attempt correctly returned 409 (duplicate) and the update
   correctly returned 200. Fixed the tests to assert the real
   boundaries: a teacher with no role in the class gets 403 on create
   and 404 on update, and a teacher of another subject in the same
   class gets 403.
3. **Web typecheck errors** (caught before build): the topic-reorder
   swap used destructuring assignment, which `noUncheckedIndexedAccess`
   rejects (`string | undefined` into a `string` slot) — fixed with
   explicit undefined guards; the syllabus list call omitted the
   required `sort`/`order` (the shared `z.infer` query type makes the
   defaulted fields required) — fixed by passing them.
4. **Unused import broke `next build`** (caught by the build, not the
   typecheck): `SyllabusTopicStatus` was imported in
   `apps/web/src/lib/api-client.ts` but never used there — ESLint
   `no-unused-vars` fails the web build. Removed the import; the
   `SetSyllabusTopicStatusInput` type already carries the status.

## Open follow-ups (not built in this module)

- The syllabus pages have not had a live browser click-through yet
  (built and typechecked only — same standing note as the fees,
  teachers, expenses and inventory pages).
- Recharts is still not installed; the dashboard (Module 11) will
  need it for charts. The progress overview rows are its inputs.
- No per-topic attachments (syllabus-level only — see Decision 3);
  no syllabus versioning (see Decision 1).
