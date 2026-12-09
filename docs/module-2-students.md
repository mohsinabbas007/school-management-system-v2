# Module 2 — Students

**Status: built and fully verified 2026-12-08** (see "Verification" at the bottom).
Module 1 (Authentication) is a prerequisite. Attendance is Module 3, fees are
Module 4 — neither is built here.

## What this module adds

- **Academic structure:** classes, sections, subjects, and subject assignments
  (which teacher teaches which subject in which class).
- **Students:** admission, profile, guardians, documents, enrolments per
  academic year, deactivation / soft-delete / restore.
- **Bulk import** of students from Excel/CSV with a dry-run preview and a
  per-row error report, plus **export** of the filtered list to Excel/CSV.
- **Web UI:** students list, admission form, student profile, bulk-import page,
  classes management page.
- **Print:** a shared, reusable browser-print setup; the student admission
  form / profile page has a Print button (see "Print" below).

## Data model (migration `20261208142747_module2_students`)

New tables — nothing from Module 1 (`users`, `refresh_tokens`,
`password_reset_tokens`, `academic_years`, `terms`, `grading_scales`,
`grade_bands`, `school_settings`, `audit_logs`) was duplicated.

| Table | Notes |
|---|---|
| `classes` | `name` unique per academic year; `level: Int` (required, drives promotion order). |
| `sections` | Belong to a class; `capacity` (default 30); optional `classTeacherId` → `users`. |
| `subjects` | `code` unique; `isCore` (default `true`). |
| `class_subjects` | Composite PK `(classId, subjectId)` — **no `id` column**; assignments are addressed by `subjectId` within a class. Optional `teacherId` → `users` (role TEACHER), `maxMarks` (default 100), `passMarks` (default 40). |
| `students` | `admissionNo` unique; `status` (`ACTIVE \| LEFT \| GRADUATED \| SUSPENDED`); `photoFileId` nullable — photo upload is **not** in Module 2 scope. `userId` nullable — student login provisioning comes with later student-dashboard work. Soft-delete via `deletedAt` / `deletedById`. |
| `guardians` | Contact details; `userId` nullable (set when a login is created). Soft-delete via `deletedAt` / `deletedById`. |
| `student_guardians` | Composite PK `(studentId, guardianId)`; `isPrimary`, `canPickup`. |
| `enrollments` | Student ↔ class/section **per academic year**. Unique `(studentId, academicYearId)` and `(academicYearId, classId, sectionId, rollNo)`. `status` (`ACTIVE \| PROMOTED \| REPEATED \| LEFT`). Self-relation `previousEnrollmentId` links a promotion to the prior year's enrolment — promotion never overwrites a past year. |
| `file_objects` | Stored-file metadata: `originalName`, `mimeType`, `sizeBytes`, `storagePath`, `uploadedById`. No soft-delete. |
| `student_documents` | `type` (`BIRTH_CERT \| TRANSFER_CERT \| PHOTO \| REPORT_CARD \| OTHER`), `title`, nullable `fileId` (a required document can be registered before its file arrives), `verified` flag, `createdById`. **No `deletedAt`** — see "Documents" below. |
| `import_batches` | `fileId` (the uploaded source file, stored as a `FileObject` under `imports/`), `totalRows`, `validRows`, `errorRows`, `status` (`COMPLETED \| PARTIAL \| FAILED` — no `PROCESSING`), `errors` (JSON, the per-row error report), `createdById`. |

Enums: `Gender` (`MALE | FEMALE | OTHER`), `BloodGroup`
(`A_POS | A_NEG | B_POS | B_NEG | AB_POS | AB_NEG | O_POS | O_NEG`),
`StudentStatus`, `EnrollmentStatus`, `GuardianRelationship`
(`FATHER | MOTHER | GUARDIAN | SIBLING | OTHER`), `DocumentType`, `ImportStatus`.

Money: no money fields in this module (fees are Module 4).

## API endpoints (base `/api/v1`)

All routes require a JWT. Roles: `SUPER_ADMIN`, `ADMIN`, `ACCOUNTANT`,
`TEACHER`, `STUDENT`, `PARENT`.

### Students — `/students`

| Method | Route | Roles | Notes |
|---|---|---|---|
| POST | `/students` | Super Admin, Admin | Admit a student. `admissionNo` optional (auto-generated when omitted). Body: profile fields + `enrollment` (classId, sectionId, optional rollNo) + `guardians` (max 4, each with optional `createLogin`). Response includes `guardianLogins` (one-time temporary passwords) and `capacityWarning`. |
| GET | `/students` | All staff + Student/Parent (scoped) | Search `q` (name, admission no, email, phone), filters `classId`, `sectionId`, `status`, `gender`, `academicYearId`; `sort` (`lastName \| firstName \| admissionNo \| createdAt`), `order`, `page`, `pageSize` (max 100). |
| GET | `/students/export` | Staff (same scope as list) | Same filters as the list; `format=xlsx \| csv` (default `xlsx`). Capped at 5000 rows. |
| GET | `/students/import/template` | Super Admin, Admin | Downloadable `.xlsx` template with headers + one example row. |
| POST | `/students/import/dry-run` | Super Admin, Admin | Multipart file (`.xlsx` / `.csv`, max 10 MB). Validates every row, returns the full per-row error report; commits nothing. |
| POST | `/students/import/commit` | Super Admin, Admin | Same file; commits the valid rows only and records an `ImportBatch`. |
| GET | `/students/:id` | Scoped (see RBAC) | Full detail: profile, current enrolment, guardians, enrolment history, documents (staff Accountant/Teacher see no documents — see below). |
| PATCH | `/students/:id` | Super Admin, Admin | Partial profile update; blank optional fields clear the value (`null`). |
| POST | `/students/:id/deactivate` | Super Admin, Admin | Sets status `SUSPENDED`; revokes the student's login sessions (if any). |
| POST | `/students/:id/reactivate` | Super Admin, Admin | Back to `ACTIVE`. |
| POST | `/students/:id/restore` | Super Admin, Admin | Restores a soft-deleted student. |
| DELETE | `/students/:id` | Super Admin, Admin | Soft-delete only (`deletedAt` set). |
| POST | `/students/:id/enrollments` | Super Admin, Admin | Enrol in a class/section for an academic year. |
| PATCH | `/students/:id/enrollments/:enrollmentId` | Super Admin, Admin | Change class/section/rollNo/status of one enrolment. |

### Guardians — `/students/:id/guardians`

| Method | Route | Roles | Notes |
|---|---|---|---|
| GET | `/students/:id/guardians` | Scoped | List the student's guardians. |
| POST | `/students/:id/guardians` | Super Admin, Admin | Create a new guardian or link an existing one by `guardianId`. Supports `createLogin`. |
| PATCH | `/students/:id/guardians/:guardianId` | Super Admin, Admin | Edit guardian details / link flags (`isPrimary`, `canPickup`). |
| DELETE | `/students/:id/guardians/:guardianId` | Super Admin, Admin | Unlink (removes the link row; the guardian record itself is kept). |
| POST | `/students/:id/guardians/:guardianId/create-login` | Super Admin, Admin | Create (or reuse) a PARENT login for the guardian. Requires the guardian to have an email. Returns a tri-state outcome — see "Guardian logins". |

### Documents — `/students/:id/documents`

| Method | Route | Roles | Notes |
|---|---|---|---|
| GET | `/students/:id/documents` | Super Admin, Admin, Student, Parent (scoped) | Teachers and accountants never see documents (returns `[]`). |
| POST | `/students/:id/documents` | Super Admin, Admin | Multipart upload (`file` + `type` + optional `title`/`description`). Allowed types: JPG, PNG, WebP, PDF, DOC, DOCX, TXT; max 10 MB. |
| GET | `/students/:id/documents/:documentId/download` | Super Admin, Admin, Student, Parent (scoped) | Streams the file. Teachers/accountants get 404. |
| POST | `/students/:id/documents/:documentId/verify` | Super Admin, Admin | Marks the document verified. |
| DELETE | `/students/:id/documents/:documentId` | Super Admin, Admin | Unverified documents only (verified → 400). Deletes the document row, its `FileObject` row and the file from disk; the deletion is audit-logged. |

### Classes / subjects — `/classes`

Staff only (Super Admin, Admin, Accountant, Teacher). Students/parents get
class information embedded in the student detail response, not via `/classes`.

| Method | Route | Notes |
|---|---|---|
| GET `/classes` | List classes (with sections, subjects, student counts). Optional `academicYearId`. |
| POST `/classes` | Create a class; `level` required (1–20); optional `sections: string[]` to create sections in one call. |
| GET `/classes/:id` · PATCH `/classes/:id` · DELETE `/classes/:id` | Delete is blocked (400) while any enrolment references the class. |
| GET `/classes/:id/sections` · POST `/classes/:id/sections` · PATCH `/classes/:id/sections/:sectionId` · DELETE `/classes/:id/sections/:sectionId` | Delete is blocked (400) while any enrolment references the section. |
| GET `/classes/subjects` · POST `/classes/subjects` · PATCH `/classes/subjects/:subjectId` · DELETE `/classes/subjects/:subjectId` | Subject catalogue. Delete is blocked (400) while any class uses the subject. |
| GET `/classes/:id/subjects` · POST `/classes/:id/subjects` · PATCH `/classes/:id/subjects/:subjectId` · DELETE `/classes/:id/subjects/:subjectId` | Assign a subject to a class (with optional `teacherId`, `maxMarks`, `passMarks`). |

## RBAC (enforced in the service layer)

- **Super Admin / Admin:** full access.
- **Accountant:** read-only on students/classes; never sees documents.
- **Teacher:** read-only, and only students in their own classes. "Own classes"
  = sections where they are `classTeacherId` **plus** classes where they are
  `ClassSubject.teacherId`. A teacher with no classes sees an empty list.
- **Student / Parent:** only their own record / their linked children.
  `Student.userId` is not yet populated (no student login in Module 2), so a
  student token currently sees an empty list; parents are linked via
  `Guardian.userId`.
- **Out-of-scope access returns 404, not 403** — a teacher asking for a
  student in another class, or a parent asking for another child, gets the
  same response as a non-existent student. Role-based *denials* (e.g. an
  accountant POSTing a student, a teacher POSTing a class) return 403.

## Rules and decisions

- **Admission numbers:** format `ADM-<startYear>-NNNN`, sequential per
  academic year, generated under a Postgres advisory lock
  (`pg_advisory_xact_lock(202602, hashtext(year.id))` inside the same
  transaction, via `$executeRaw` — `$queryRaw` cannot deserialize the `void`
  result of `pg_advisory_xact_lock`). Supplying an `admissionNo` that already
  exists returns 409. Roll numbers auto-increment within a class/section/year
  when omitted; a taken roll number returns 409.
- **Section capacity is a soft warning, not a hard block** (per architecture
  §6): enrolling past `capacity` succeeds and the response flags
  `capacityWarning: true`.
- **Enrolment history:** a new enrolment for a different academic year creates
  a new row; the previous year's enrolment is kept and linked via
  `previousEnrollmentId`. Promotion never overwrites a past year.
- **Guardian logins:** `createLogin` on a guardian creates a `PARENT` user
  with a random 12-character temporary password (returned **once** in the
  response) and `mustChangePassword=true`. If the guardian's email already has
  a PARENT user, that user is linked instead (outcome `reused`, no new
  password). If the email belongs to a non-parent user, the request fails with
  409 (outcome `taken`). Student login provisioning is **not** in Module 2.
- **Documents:** files are stored on local disk under `UPLOADS_DIR`
  (default `uploads`, configurable via `UPLOADS_DIR` / `UPLOADS_MAX_FILE_MB`
  in `.env`; see `.env.example`). Files are served **only** through the
  permission-checked download endpoint, never directly from the web root.
  `StudentDocument.fileId` is nullable so a document can be registered before
  its file arrives; download requires a file to be attached. Verified
  documents are never deleted (schema comment: "Documents are never deleted
  once verified; they are superseded") — there is no `deletedAt` column on
  `StudentDocument`/`FileObject`, so deleting an *unverified* document
  hard-deletes the document row + its `FileObject` row + the file from disk
  and audit-logs the deletion.
- **Bulk import:** two-phase. Dry-run validates every row and returns the full
  per-row error report (row number, field, message); commit imports the valid
  rows only and records an `ImportBatch` with `totalRows` / `validRows` /
  `errorRows`, `status` (`COMPLETED` when every row succeeded, `PARTIAL` when
  some failed, `FAILED` when none succeeded) and the error report as JSON.
  This is a deliberate, documented deviation from the architecture document's
  "a failed file commits nothing" line — the dry-run preview preserves the
  no-surprises intent while letting a mostly-good file import without manual
  rework. Import columns resolve class/section **by name** within the import's
  academic year (default: the current year); max 2000 rows, max file 10 MB;
  admission number optional per row (auto-generated when omitted). Blood
  groups accept both `A+` and `A_POS` forms (normalised). The uploaded source
  file is stored as a `FileObject` under `imports/` and linked via
  `ImportBatch.fileId`, so a batch traces back to exactly what was uploaded.
  The error report can be downloaded as CSV from the web UI.
- **Soft-delete only:** students and guardians are soft-deleted
  (`deletedAt`/`deletedById`); financial/academic records are never
  hard-deleted. (The one exception is an *unverified* document, as above.)
- **Audit log:** every create / update / deactivate / reactivate / delete /
  restore / enrolment change / guardian link / document verify / document
  delete writes an `audit_logs` row (actor, action, entity, before/after).
- **Classes are staff-only** (see above); **no student login yet**;
  **photo upload not implemented** (`photoFileId` stays null).

## Print (shared, reusable — new requirement)

Browser print only. **No server-side PDFs in Module 2** — PDF receipts,
report cards and salary slips belong to their later modules, where the
original spec already requires them.

- **Print stylesheet:** `apps/web/src/app/globals.css` — a `@media print`
  block: `@page` A4 with 14mm/12mm margins; sidebar and top bar hidden; body
  forced white background / black text (dark mode never prints a dark page);
  `.no-print` hidden on paper, `.print-only` shown only on paper; links
  unstyled; table headers repeat and rows avoid page breaks; `.print-card`
  avoids breaking inside and loses its shadow. The app shell
  (`(app)/layout.tsx`, sidebar, topbar) carries `print:hidden` /
  `print:pl-0` / `print:max-w-none print:px-0 print:py-0` classes.
- **Reusable component:** `apps/web/src/components/ui/print-button.tsx` —
  `PrintButton` (label defaults to "Print", accepts `variant`/`size`, carries
  the `no-print` class so it never appears on paper, calls `window.print()`).
  Later modules reuse it for report cards, fee invoices/receipts, expense
  reports and salary slips.
- **Pages with Print in Module 2:** the **student detail page**
  (`/students/[id]`) has a "Print admission form" button and a print-only
  header (school name, "Student Admission Form", student name, admission
  number, printed date). The printout contains the profile, guardians,
  documents list and enrolment history; interactive forms and action buttons
  are hidden on paper.

## Web UI

- `/students` — list: search, class/section/status/gender filters, sort,
  pagination, export to Excel/CSV, links to import and new admission.
- `/students/new` — admission form with guardian sub-form (up to 4 guardians,
  `createLogin` toggle); on success shows the one-time temporary passwords.
- `/students/[id]` — profile, guardians (add / edit / unlink / create-login),
  documents (upload / verify / delete / download), enrolment history (add /
  edit enrolment), deactivate / reactivate / soft-delete / restore, and the
  **Print admission form** button.
- `/students/[id]/edit` — profile edit form.
- `/students/import` — file picker, template download, dry-run preview table
  with the per-row error list, commit, import summary, CSV error-report
  download.
- `/classes` — create classes with sections, per-class section and subject
  management, subject catalogue, teacher picker. Staff only.
- Sidebar: Students (all roles), Classes (staff roles only). Footer note:
  "Attendance, fees and results arrive with Modules 3–5."

## Seed data (idempotent, `prisma/seed.ts`)

- 6 subjects: ENG, MATH, SCI, SOC (core), ART, PE (non-core).
- Classes Grade 1–6 (levels 1–6), sections A/B (capacity 30), all
  class-subject assignments (Grade 1 English taught by the seeded teacher).
- Teacher `teacher@school.local` / `Teacher@123456` (class teacher Grade 1-A).
- 12 students `ADM-2026-0001`…`0012` across the classes, with 14 guardians
  (14 links); parent login `ahmed.khan@example.com` / `Parent@123456`
  (`mustChangePassword=true`, father of Ayesha Khan).
- 2 document metadata rows **with no file attached** (BIRTH_CERT for Ayesha
  Khan, TRANSFER_CERT for Omar Ali) — the upload flow attaches files; the seed
  records the metadata only.
- Counts after seeding: 12 students, 14 guardians, 14 links, 12 enrolments,
  6 classes, 12 sections, 6 subjects, 36 class-subjects, 2 documents.
  Re-running the seed changes nothing.

## Files

**API — `apps/api/src/modules/students/`**
- `students.module.ts` (imports `AuditModule` + `AuthModule`), `students.service.ts`,
  `students.controller.ts`, `classes.service.ts`, `classes.controller.ts`,
  `documents.service.ts`, `import.service.ts`, `dto/students.dto.ts`
- Tests: `students.service.spec.ts`, `import.service.spec.ts`,
  `test/students.e2e-spec.ts`

**Shared — `packages/shared/src/index.ts`**
- `GENDERS`, `BLOOD_GROUPS`, `STUDENT_STATUSES`, `GUARDIAN_RELATIONSHIPS`,
  `DOCUMENT_TYPES` (+ label maps), `guardianInputSchema`,
  `enrollmentInputSchema`, `createStudentSchema`, `updateStudentSchema`,
  `studentQuerySchema`, `createClassSchema`, `createSectionSchema`,
  `createSubjectSchema`, `assignSubjectSchema`, `PublicStudent`,
  `PublicGuardian`, `PublicEnrollment`, `PublicStudentDocument`,
  `PublicClass`, `PublicSubject`.

**Web — `apps/web/src/`**
- `lib/api-client.ts` (student/class/guardian/document/import/export
  methods; `requestForm` multipart uploads, `requestBlob` downloads)
- `app/(app)/students/page.tsx`, `students/new/page.tsx`,
  `students/[id]/page.tsx`, `students/[id]/edit/page.tsx`,
  `students/import/page.tsx`, `app/(app)/classes/page.tsx`
- `components/students/student-form.tsx`, `components/ui/print-button.tsx`,
  `app/globals.css` (print stylesheet), `components/layout/sidebar.tsx`,
  `components/layout/topbar.tsx`, `app/(app)/layout.tsx` (print classes)

**Other**
- `prisma/schema.prisma`, `prisma/migrations/20261208142747_module2_students/`,
  `prisma/seed.ts`, `apps/api/src/config/configuration.ts`
  (`UPLOADS_DIR`, `UPLOADS_MAX_FILE_MB`), `.env.example`,
  `docker-compose.yml` (new `uploads-data` volume mounted at
  `/app/uploads` for the api service).

## How to run

```bash
# from the repo root; first copy .env.example to .env and edit secrets
npm install
npm run db:migrate        # applies 20261208000000_init_auth + 20261208142747_module2_students
npm run db:seed           # idempotent seed (Module 1 + Module 2 data)
npm run dev               # api on :3001, web on :3000
```

> **Sandbox note (Prisma engines):** Node's fetch through the egress proxy
> dies with `ECONNRESET`, but `curl` downloads the engine binaries fine. The
> engines for Prisma 6.19.3 are pre-downloaded in
> `~/.cache/prisma/master/c2990dca591cba766e3b7ef5d9e8a84796e47ab7/debian-openssl-3.0.x/`.
> Every Prisma command in this VM must export
> `PRISMA_SCHEMA_ENGINE_BINARY`, `PRISMA_QUERY_ENGINE_LIBRARY`,
> `PRISMA_QUERY_ENGINE_BINARY` (pointing at those files),
> `PRISMA_GENERATE_SKIP_AUTOINSTALL=true` and `CHECKPOINT_DISABLE=1`.
> On a normal machine plain `npx prisma generate` works.

## Verification (2026-12-08)

- Root typecheck (all workspaces): **PASS**
- API unit tests: **39/39 PASS** (5 suites — auth, users, refresh-token,
  students service 8, import service 12)
- API e2e tests: **33/33 PASS** (3 suites — auth 13, rate-limit 2, students 18)
- `prisma migrate deploy`: **PASS** (no pending migrations)
- Seed: **PASS** and idempotent (second run: still 12 students / 12 enrolments)
- `nest build`: **PASS**
- `next build`: **PASS**
- Boot smoke test of the built API: **PASS** (health 200, login as seed admin
  200, Swagger 200) — plus a live admission through the dev server returned
  201 with `ADM-2026-0013` (debug record removed afterwards; dev DB back to
  the 12 seeded students)
- Docker Compose: **not verified** (Docker is not available in this VM).

### Bugs found and fixed during Module 2 verification

1. **Missing `AuditModule` import in `StudentsModule`** — Nest could not
   resolve `AuditService` (index 1 of `StudentsService`) at boot; all 18
   students e2e tests failed with a DI error. Fixed by importing
   `AuditModule` in `students.module.ts` (`AuthModule` imports it but does
   not re-export it).
2. **`pg_advisory_xact_lock` returns `void`** — `$queryRaw` cannot
   deserialize a `void` column (`Failed to deserialize column of type
   'void'`), so admission-number generation 500'd every create. Fixed by
   using `$executeRaw` for the lock call.
3. **Sentinel id `'__none__'` is not a UUID** — scoping a teacher with no
   classes (or a student/parent with no linked records) to
   `{ id: '__none__' }` failed with Prisma P2023 (`Error creating UUID`).
   Fixed by using an empty `in` list (`{ id: { in: [] } }`), which Prisma
   renders as a false condition.
4. **Multer `fileFilter` errors were plain `Error`s** — a disallowed upload
   (e.g. `.exe`) returned 500 instead of 400. Fixed by passing
   `BadRequestException` from the file filters (import + document upload).
5. **`UPLOADS_DIR` env var was silently ignored** — both file services read
   `config.get('uploads.dir')` / `config.get('uploads.maxFileMb')`, but
   `configuration()` returns a flat object (the codebase convention, e.g.
   `JWT_ACCESS_SECRET`), so those keys never existed and the services always
   fell back to the default `uploads/` relative to the process cwd. The e2e
   suite's `UPLOADS_DIR=test/tmp-uploads` was therefore ignored and test
   files accumulated under `apps/api/uploads/`. Fixed by reading the flat
   keys `UPLOADS_DIR` / `UPLOADS_MAX_FILE_MB`; the orphaned test files were
   removed and `uploads/` was added to `.gitignore`.
