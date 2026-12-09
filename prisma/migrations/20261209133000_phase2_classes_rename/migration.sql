-- Phase 2 §6 — rename Grade 1–6 to Class-1–6.
--
-- Renaming keeps every enrolment, attendance record, fee invoice, mark,
-- syllabus and test attempt attached to the same class row (all of them
-- reference classes by id, never by name), so no history is rewritten
-- and nothing is deleted. The new classes (Play-Group, Nursery, K-G,
-- Class-7–10) are created by the seed, not here.
--
-- Safe to run on a fresh database: the UPDATEs match zero rows there,
-- because the seed creates the classes as Class-1–6 directly.
UPDATE "classes" SET "name" = 'Class-1' WHERE "name" = 'Grade 1';
UPDATE "classes" SET "name" = 'Class-2' WHERE "name" = 'Grade 2';
UPDATE "classes" SET "name" = 'Class-3' WHERE "name" = 'Grade 3';
UPDATE "classes" SET "name" = 'Class-4' WHERE "name" = 'Grade 4';
UPDATE "classes" SET "name" = 'Class-5' WHERE "name" = 'Grade 5';
UPDATE "classes" SET "name" = 'Class-6' WHERE "name" = 'Grade 6';
