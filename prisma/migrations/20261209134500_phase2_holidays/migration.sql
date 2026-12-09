-- Phase 2 Step 4 — Holidays (design doc §4). A holiday is a named date
-- range in an academic year; the API syncs each day in the range to a
-- non-working SchoolDay, which is what excludes holidays from attendance
-- percentages (the percentage denominator counts working SchoolDays).
-- No holidays are seeded: Pakistan public holidays for 2026–27 are
-- entered by Mohsin (inventing them would be wrong data).
CREATE TYPE "HolidayType" AS ENUM ('PUBLIC', 'SCHOOL', 'EXAM_BREAK');
CREATE TABLE "holidays" (
    "id" UUID NOT NULL,
    "academicYearId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "type" "HolidayType" NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "holidays_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "holidays_academicYearId_startDate_idx" ON "holidays"("academicYearId", "startDate");
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_academicYearId_fkey" FOREIGN KEY ("academicYearId") REFERENCES "academic_years"("id") ON DELETE CASCADE ON UPDATE CASCADE;
