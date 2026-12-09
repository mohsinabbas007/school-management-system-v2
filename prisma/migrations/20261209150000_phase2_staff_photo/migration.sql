-- Phase 2 Step 5: teacher profile photo (mirrors Student.photoFileId).
-- No data is invented: existing staff profiles get NULL (no photo) and
-- admins upload photos from the teacher detail page.
ALTER TABLE "staff_profiles" ADD COLUMN "photoFileId" UUID;
ALTER TABLE "staff_profiles" ADD CONSTRAINT "staff_profiles_photoFileId_fkey"
  FOREIGN KEY ("photoFileId") REFERENCES "file_objects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
