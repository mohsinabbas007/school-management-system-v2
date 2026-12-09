-- CreateEnum
CREATE TYPE "SyllabusTopicStatus" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'DONE');

-- CreateTable
CREATE TABLE "syllabi" (
    "id" UUID NOT NULL,
    "classId" UUID NOT NULL,
    "subjectId" UUID NOT NULL,
    "termId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "objectives" TEXT,
    "deletedAt" TIMESTAMP(3),
    "deletedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" UUID,

    CONSTRAINT "syllabi_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "syllabus_topics" (
    "id" UUID NOT NULL,
    "syllabusId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "sequence" INTEGER NOT NULL,
    "status" "SyllabusTopicStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "plannedStartDate" DATE,
    "plannedEndDate" DATE,
    "completedAt" TIMESTAMP(3),
    "completedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" UUID,

    CONSTRAINT "syllabus_topics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "syllabus_attachments" (
    "id" UUID NOT NULL,
    "syllabusId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "fileId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" UUID,

    CONSTRAINT "syllabus_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "syllabi_classId_idx" ON "syllabi"("classId");

-- CreateIndex
CREATE INDEX "syllabi_subjectId_idx" ON "syllabi"("subjectId");

-- CreateIndex
CREATE INDEX "syllabi_termId_idx" ON "syllabi"("termId");

-- CreateIndex
CREATE UNIQUE INDEX "syllabi_classId_subjectId_termId_key" ON "syllabi"("classId", "subjectId", "termId");

-- CreateIndex
CREATE INDEX "syllabus_topics_syllabusId_sequence_idx" ON "syllabus_topics"("syllabusId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "syllabus_topics_syllabusId_sequence_key" ON "syllabus_topics"("syllabusId", "sequence");

-- CreateIndex
CREATE INDEX "syllabus_attachments_syllabusId_idx" ON "syllabus_attachments"("syllabusId");

-- AddForeignKey
ALTER TABLE "syllabi" ADD CONSTRAINT "syllabi_classId_fkey" FOREIGN KEY ("classId") REFERENCES "classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "syllabi" ADD CONSTRAINT "syllabi_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "subjects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "syllabi" ADD CONSTRAINT "syllabi_termId_fkey" FOREIGN KEY ("termId") REFERENCES "terms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "syllabus_topics" ADD CONSTRAINT "syllabus_topics_syllabusId_fkey" FOREIGN KEY ("syllabusId") REFERENCES "syllabi"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "syllabus_topics" ADD CONSTRAINT "syllabus_topics_completedById_fkey" FOREIGN KEY ("completedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "syllabus_attachments" ADD CONSTRAINT "syllabus_attachments_syllabusId_fkey" FOREIGN KEY ("syllabusId") REFERENCES "syllabi"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "syllabus_attachments" ADD CONSTRAINT "syllabus_attachments_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "file_objects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
