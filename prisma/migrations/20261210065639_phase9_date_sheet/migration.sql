-- CreateEnum
CREATE TYPE "DateSheetStatus" AS ENUM ('DRAFT', 'PUBLISHED');

-- CreateTable
CREATE TABLE "date_sheets" (
    "id" UUID NOT NULL,
    "examId" UUID NOT NULL,
    "status" "DateSheetStatus" NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" UUID,

    CONSTRAINT "date_sheets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "date_sheet_rows" (
    "id" UUID NOT NULL,
    "dateSheetId" UUID NOT NULL,
    "classId" UUID NOT NULL,
    "subjectId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "room" TEXT,
    "invigilatorId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" UUID,

    CONSTRAINT "date_sheet_rows_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "date_sheets_examId_key" ON "date_sheets"("examId");

-- CreateIndex
CREATE INDEX "date_sheet_rows_dateSheetId_classId_date_idx" ON "date_sheet_rows"("dateSheetId", "classId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "date_sheet_rows_dateSheetId_classId_subjectId_key" ON "date_sheet_rows"("dateSheetId", "classId", "subjectId");

-- AddForeignKey
ALTER TABLE "date_sheets" ADD CONSTRAINT "date_sheets_examId_fkey" FOREIGN KEY ("examId") REFERENCES "exams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "date_sheet_rows" ADD CONSTRAINT "date_sheet_rows_dateSheetId_fkey" FOREIGN KEY ("dateSheetId") REFERENCES "date_sheets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "date_sheet_rows" ADD CONSTRAINT "date_sheet_rows_classId_fkey" FOREIGN KEY ("classId") REFERENCES "classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "date_sheet_rows" ADD CONSTRAINT "date_sheet_rows_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "subjects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "date_sheet_rows" ADD CONSTRAINT "date_sheet_rows_invigilatorId_fkey" FOREIGN KEY ("invigilatorId") REFERENCES "staff_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
