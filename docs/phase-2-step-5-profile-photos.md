# Phase 2 — Step 5: Profile cards + photos

Student and teacher detail pages are now profile cards with a photo. Photos
are JPG/PNG only, max 2 MB, stored as `FileObject` rows under
`uploads/photos/` (the same file pattern as the school logo and the Module 7
receipt PDF). No photos are seeded — existing profiles show an initials tile
until an admin uploads a photo. There is no server-side thumbnail resizing;
the UI displays the image scaled with CSS.

## What was built

### Data model

- New `StaffProfile.photoFileId` (nullable UUID, `StaffPhoto` relation to
  `FileObject`, `ON DELETE SET NULL`) — migration
  `20261209150000_phase2_staff_photo`. `Student.photoFileId` already existed
  (Module 2) but had no upload path; it now does. Existing profiles get NULL
  (no photo) — no data invented.

### Shared types

- `PublicStudent.hasPhoto` and `PublicTeacher.hasPhoto` (boolean) so the UI
  knows whether to fetch a photo without an extra round-trip.

### API

- `apps/api/src/common/image-file.ts` — shared validation for both photo
  endpoints: `ALLOWED_IMAGE_MIME_TYPES` (JPEG/PNG), `MAX_IMAGE_BYTES`
  (2 MB), `validateImageFile(file, label)`.
- Students (`StudentsService` + `StudentsController`):
  - `POST /students/:id/photo` — SUPER_ADMIN/ADMIN, multipart `file`
    (2 MB limit + MIME filter in the interceptor, service-side validation
    too). Stores under `uploads/photos/students/<uuid>-<name>`, creates a
    `FileObject`, sets `photoFileId`, audit-logs `STUDENT_PHOTO_UPLOADED`.
    Replacing a photo unlinks the old FileObject (the file is kept on
    record, like the logo). Returns the updated `PublicStudent`.
  - `GET /students/:id/photo` — streams the file `inline`; permission-checked
    with `assertCanReadStudent` (the same scoping as the profile: admin,
    accountant, own classes for teachers, own children for parents, self
    for students).
  - `DELETE /students/:id/photo` — SUPER_ADMIN/ADMIN, unlinks the photo,
    audit-logs `STUDENT_PHOTO_REMOVED`.
- Teachers (`TeachersService` + `TeachersController`) — the same three
  endpoints under `/teachers/:id/photo`, storage under
  `uploads/photos/teachers/`, audit actions `TEACHER_PHOTO_UPLOADED` /
  `TEACHER_PHOTO_REMOVED`, read scoping via `assertCanReadTeacher` (a
  teacher reads only their own photo).
- Both services gained a `ConfigService`-injected `uploadsDir` (resolved with
  the Step 2 `resolveUploadsDir`, so the Render cwd layout works).

### Web

- `apps/web/src/lib/api-client.ts`: `uploadStudentPhoto` /
  `downloadStudentPhoto` / `deleteStudentPhoto` and the teacher equivalents
  (blob download via the authenticated `requestBlob`, like document downloads).
- New shared component `apps/web/src/components/ui/profile-photo.tsx` —
  `ProfilePhoto` fetches the blob and renders a circular photo, or an
  initials tile when there is no photo (or it fails to load).
- Student detail page: the Profile card is now a two-column layout — photo
  (with initials fallback) on the left, admission number / class / guardian
  facts on the right; admin-only Upload / Change / Remove controls (JPG/PNG,
  max 2 MB, inline validation, two-click remove like the page's Delete).
- Teacher detail page: the Profile card shows the photo (with initials
  fallback) beside the email/phone/bank-details/qualifications, with the same
  admin-only upload/remove controls.

## Decisions (for Mohsin to confirm)

- Photos are admin-uploaded only. (A teacher uploading their own photo was
  not requested; the endpoints are admin-gated, the same as student
  documents.)
- No thumbnails: photos display CSS-scaled. A very large (but ≤2 MB) photo
  is stored as-is.

## Verification

- Unit: `image-file.spec.ts` (3 tests — accept JPG/PNG, reject missing /
  oversized / non-image), student photo tests (4 — upload links + audits,
  non-image rejected before any DB call, download returns the file, remove
  unlinks + audits), teacher photo tests (4, same). Full API unit suite:
  **329/329, 28 suites**.
- E2E `test/photos.e2e-spec.ts` (4 tests): student round-trip (404 before
  upload → upload → download bytes match → remove → 404), student validation
  (non-image 400, teacher upload 403), teacher round-trip (download by the
  teacher themself works), teacher cannot upload another teacher's photo
  (403). E2E photos + students + teachers: **45/45, 3 suites**.
- Typecheck clean (API + web), web `eslint` clean, `nest build` and
  `next build` pass.
- Boot smoke test (API from the repo root, the Render layout; web): student
  detail `hasPhoto false` → upload → `hasPhoto true` → download 200
  (70 bytes, the 1×1 PNG round-trips) → remove → `hasPhoto false`; same
  round-trip for a teacher; dashboard summary 200 with live numbers
  (12 students, 3 teachers, fees collected 122500 / pending 97900); web
  student detail and `/holidays` 200. Seed re-run: 3 staff profiles,
  0 students with photos.
