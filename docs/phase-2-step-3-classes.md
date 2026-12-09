# Phase 2 — Step 3: Classes Play-Group to Class-10

**Status: complete and verified, 2026-12-09.** Third step of the approved
Phase 2 Pakistan customisation (design doc §6 — rename + add, as
approved).

## What changed

### Data migration (rename, nothing deleted)

- `prisma/migrations/20261209133000_phase2_classes_rename/migration.sql`
  — six `UPDATE`s renaming `Grade 1`–`Grade 6` to `Class-1`–`Class-6`.
  Every enrolment, attendance record, fee invoice, mark, syllabus and
  test attempt references classes by id, never by name, so renaming
  keeps all history attached to the same rows. Safe on a fresh database
  (the UPDATEs match zero rows there — the seed creates `Class-1–6`
  directly).
- Note: `npx prisma migrate dev --create-only` could not be used here —
  it needs a shadow database and the `sms` role has no `CREATEDB`, so
  the migration folder was created manually in the same naming pattern.

### Seed — 13 classes

- `prisma/seed.ts` — the class list is now Play-Group, Nursery, K-G,
  Class-1…Class-10 (sections A/B, capacity 30, same as before). Levels
  drive promotion order (`level + 1` is the next class, see
  `promotion.service.ts`): Play-Group −2, Nursery −1, K-G 0,
  Class-1–10 = 1–10. Class-1–6 keep their old levels 1–6, so promotion
  order for existing classes is unchanged.
- Subjects are seeded only for Class-1–6 (the original classes, with
  the Class-1 class-teacher and English-teacher assignments). The new
  classes get **no** subjects from the seed — Admin assigns them; no
  early-years subjects are invented.
- Students, attendance, teacher assignments, syllabi and the quiz
  lookups all use the new names (`Class-1` etc.).
- Fee structures: Class-1–6 keep their existing demo amounts. The 7
  new classes get the Class-1 demo amounts (tuition 12000, exam fee
  2000, optional transport 3000 minor units) with the structure name
  marked `… (DEMO amounts — set real PKR fees in Fees)` — Mohsin sets
  the real PKR amounts per class in Fees. No amounts were invented or
  silently converted.
- Inventory textbook names/descriptions and the import template sample
  row were updated to the new class names; the template's sample contact
  also changed from +966/Riyadh to +92/Lahore. The quiz title
  "Grade 1 English — Weekly Quiz" is a content title and stays as-is.

### Code references

- Unit specs (9 files, 37 occurrences), DTO examples
  (`students.dto`, `fees.dto`, `online-tests.dto`) and the two web
  placeholders (Classes page, fee-structure form) now say `Class-1`
  instead of `Grade 1`.
- The e2e suites were **not** renamed: each creates its own `Grade 1`
  classes in its isolated test database, so they are self-contained
  fixtures and unaffected by the seed names.

## Verification

- Migration test: `apps/api/test/classes-rename.e2e-spec.ts` — builds
  old-name fixtures (Grade 1/2 + enrolment + fee structure), runs the
  shipped migration SQL file itself, asserts the classes become
  Class-1/2 with the **same ids**, the enrolment and fee structure stay
  attached, and no `Grade …` class remains. **1/1 passed.**
- Dev database after `migrate deploy` + seed (run twice): 13 classes
  with levels −2…10, 26 sections, 12 enrolments, 13 fee structures (7
  DEMO-marked), 0 rows named `Grade …` — seed is idempotent.
- Full API unit suite: **312 passed, 26 suites.** E2E
  students/attendance/fees: **46 passed, 3 suites.**
- Typecheck clean (API + web); `nest build` and `next build` pass.
- Boot smoke test: dashboard summary 200 with live numbers (12
  students, fees collected 122500 / pending 97900); `GET /classes`
  lists all 13 classes with correct levels.

## Decisions for Mohsin

- **Real PKR fee amounts per class** are still needed — the 7 new
  classes carry Class-1 demo amounts marked DEMO. He sets them in
  Fees → Fee structures (or sends the amounts).
- **Subjects for Play-Group, Nursery, K-G and Class-7–10** are not
  assigned yet — Admin assigns them in Classes → Subjects (or confirms
  which subjects each new class takes).
