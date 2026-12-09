# Phase 2 — Step 4: Holidays

Holidays are first-class data: an admin-managed list of public holidays, school
breaks and exam breaks. A holiday date becomes a non-working `SchoolDay`, so
attendance can never be marked on it and it never counts in attendance
percentages. **No holidays are seeded** — inventing them would be wrong data;
the admin adds the school's real holidays in the Holidays page.

## What was built

### Data model

- New `Holiday` model (`prisma/schema.prisma`, `@@map("holidays")`) with
  `HolidayType` enum (`PUBLIC`, `SCHOOL`, `EXAM_BREAK`), `academicYearId`
  (relation to `AcademicYear`), `name`, `startDate`, `endDate`, `createdById`,
  timestamps. Migration `20261209134500_phase2_holidays` (created manually —
  the `sms` role has no `CREATEDB`, so `prisma migrate dev --create-only`
  cannot run here; see the Module 1 doc).

### API (`apps/api/src/modules/holidays/`)

- `GET /holidays` — every signed-in role; optional `academicYearId` (defaults
  to the current year), `from`/`to` (YYYY-MM-DD, overlap filter).
- `GET /holidays/years` — every signed-in role; academic years for the page's
  picker (the promotion endpoint's year list is admin-only, so this exists).
- `POST /holidays`, `PATCH /holidays/:id`, `DELETE /holidays/:id` —
  `SUPER_ADMIN`/`ADMIN` only. Validation: name 2–100 chars, type enum,
  end on or after start, both dates inside the academic year.
- **SchoolDay sync.** Create/update/delete run inside a transaction that
  syncs every day of the range to a `SchoolDay` with `isWorkingDay = false`
  and `note = <holiday name>` (upsert — a hand-edited day keeps its note
  only when it is not this holiday's; see below). Removing a holiday restores
  each day to working **only when no other holiday still covers it** (the
  other holiday's name is kept as the note) and **only when the day's note is
  still this holiday's name** — a day an admin edited by hand is never
  clobbered. Overlapping holidays are allowed (a school break can contain a
  public holiday). All three mutations audit-log `HOLIDAY_CREATED` /
  `HOLIDAY_UPDATED` / `HOLIDAY_DELETED`.
- `findCovering(academicYearId, date)` — the shared lookup used by
  Attendance; returns the full `PublicHoliday` (earliest start wins) or null.

### Attendance wiring

- `AttendanceModule` imports `HolidaysModule`; `AttendanceService` injects
  `HolidaysService`.
- `markBulk` and `correctRecord` call `assertNotHoliday` after the existing
  date checks: marking on a holiday is a **hard block** —
  `400 "Cannot mark attendance on <name> — <date> is a holiday"`. Weekends
  keep the existing warn-and-allow behaviour (`markBulk` reports
  `isWorkingDay`). `markAllPresent` delegates to `markBulk`, so it is covered.
- `getClassAttendance` now returns `holiday: PublicHoliday | null`
  (`ClassAttendance` in `packages/shared` gained the field).

### Percentages

No percentage code changed. Percentages flow through `workingDayDates()` in
`attendance.service.ts` (SchoolDay rows win; dates without a row fall back to
the Mon–Fri rule), used by the monthly report, the student summary and
`summarize()` — so syncing holidays to `SchoolDay` automatically excludes
them from every percentage.

### Web

- `apps/web/src/lib/api-client.ts`: `listHolidays`, `listHolidayYears`,
  `createHoliday`, `updateHoliday`, `deleteHoliday`.
- Sidebar: **Holidays** under Academics, visible to all roles (viewing is for
  everyone; the add/edit/delete form is admin-only). Layout `TITLES` gained
  `/holidays`.
- New page `apps/web/src/app/(app)/holidays/page.tsx`: academic-year picker;
  a month calendar (weeks start Monday) with working days, weekends (grey)
  and holidays (teal, name shown on the day); a list of the year's holidays
  with type badges; an admin-only add/edit form (name, type, start/end dates,
  inline validation) using the shared `ConfirmDialog` + toast for delete.
- Attendance page: when the selected date is a holiday it shows a red banner
  naming the holiday and disables **Mark all present** and **Save
  attendance** (the server blocks it as well). Weekends keep the existing
  amber warning.

## Decisions (for Mohsin to confirm)

- Attendance on a holiday is **blocked**, not warned — a holiday is a
  school-declared non-working day, unlike a weekend.
- No holidays are seeded. The admin must add the real ones (Eid-ul-Fitr,
  Eid-ul-Adha, Pakistan Day, Independence Day, school breaks, exam breaks).
- Overlap is allowed; deleting one of two overlapping holidays keeps the day
  non-working under the other holiday's name.

## Verification

- Unit: `holidays.service.spec.ts` (6 tests — create syncs SchoolDays, range
  validation, delete restores days, overlapping holiday keeps the day
  non-working, list mapping, `findCovering` null) and the attendance spec's
  new holiday-block test. Full API unit suite: **319/319, 27 suites**.
- E2E `test/holidays.e2e-spec.ts` (7 tests): list starts empty (no holidays
  seeded); POST validation (400) + teacher 403; create syncs the SchoolDay
  row (`isWorkingDay false`, note = name); marking blocked on the holiday
  (400 naming it) and the class-day endpoint returns `holiday`; monthly
  report excludes the holiday (Dec 2026: 23 weekdays − 1 holiday = 22 working
  days, student present 2 → 9.1%); PATCH moves the holiday and re-syncs;
  DELETE restores the days and marking works again; `GET /holidays/years`.
  E2E holidays + attendance + settings: **24/24, 3 suites**.
- Typecheck clean (API + web), web `eslint` clean, `nest build` and
  `next build` pass.
- Boot smoke test (API from the repo root, the Render layout; web): health/live
  200, dashboard summary 401 without login, admin login 200, dashboard
  summary 200 with live numbers (12 students, 3 teachers, fees collected
  122500 / pending 97900, expenses 50000, 2 defaulters; today 2 present /
  2 late / 8 unmarked), public settings `Qaid E Azam Model School | PKR |
  Asia/Karachi | hasLogo true`, `GET /settings/logo` 200,
  `GET /holidays` `[]`, `GET /holidays/years` `['2026-27']`, web `/login`
  and `/holidays` 200. Seed re-run: holidays still 0, classes 13, students 12.
