-- CreateEnum
CREATE TYPE "QuestionType" AS ENUM ('MCQ', 'TRUE_FALSE', 'SHORT');

-- CreateEnum
CREATE TYPE "QuestionDifficulty" AS ENUM ('EASY', 'MEDIUM', 'HARD');

-- CreateEnum
CREATE TYPE "OnlineTestStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'ACTIVE', 'CLOSED');

-- CreateEnum
CREATE TYPE "TestAttemptStatus" AS ENUM ('IN_PROGRESS', 'SUBMITTED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "AttemptSubmitKind" AS ENUM ('MANUAL', 'AUTO');

-- CreateTable
CREATE TABLE "online_questions" (
    "id" UUID NOT NULL,
    "subjectId" UUID NOT NULL,
    "classId" UUID NOT NULL,
    "type" "QuestionType" NOT NULL,
    "prompt" TEXT NOT NULL,
    "options" JSONB NOT NULL DEFAULT '[]',
    "correctAnswer" JSONB NOT NULL,
    "marks" INTEGER NOT NULL DEFAULT 1,
    "difficulty" "QuestionDifficulty" NOT NULL DEFAULT 'MEDIUM',
    "topic" TEXT,
    "deletedAt" TIMESTAMP(3),
    "deletedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" UUID,

    CONSTRAINT "online_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "online_tests" (
    "id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "instructions" TEXT,
    "classId" UUID NOT NULL,
    "subjectId" UUID NOT NULL,
    "academicYearId" UUID NOT NULL,
    "termId" UUID,
    "durationMinutes" INTEGER NOT NULL,
    "opensAt" TIMESTAMP(3) NOT NULL,
    "closesAt" TIMESTAMP(3) NOT NULL,
    "shuffleQuestions" BOOLEAN NOT NULL DEFAULT false,
    "status" "OnlineTestStatus" NOT NULL DEFAULT 'DRAFT',
    "publishedAt" TIMESTAMP(3),
    "publishedById" UUID,
    "closedAt" TIMESTAMP(3),
    "closedById" UUID,
    "deletedAt" TIMESTAMP(3),
    "deletedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" UUID,

    CONSTRAINT "online_tests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "online_test_questions" (
    "testId" UUID NOT NULL,
    "questionId" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "online_test_questions_pkey" PRIMARY KEY ("testId","questionId")
);

-- CreateTable
CREATE TABLE "online_test_attempts" (
    "id" UUID NOT NULL,
    "testId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "status" "TestAttemptStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "submitKind" "AttemptSubmitKind",
    "score" INTEGER NOT NULL DEFAULT 0,
    "maxScore" INTEGER NOT NULL,
    "questionOrder" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" UUID,

    CONSTRAINT "online_test_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "online_test_answers" (
    "id" UUID NOT NULL,
    "attemptId" UUID NOT NULL,
    "questionId" UUID NOT NULL,
    "answer" JSONB NOT NULL,
    "isCorrect" BOOLEAN,
    "marksAwarded" INTEGER,
    "markedById" UUID,
    "markedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "online_test_answers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "online_questions_subjectId_classId_idx" ON "online_questions"("subjectId", "classId");

-- CreateIndex
CREATE INDEX "online_questions_type_idx" ON "online_questions"("type");

-- CreateIndex
CREATE INDEX "online_tests_classId_status_idx" ON "online_tests"("classId", "status");

-- CreateIndex
CREATE INDEX "online_tests_subjectId_idx" ON "online_tests"("subjectId");

-- CreateIndex
CREATE UNIQUE INDEX "online_test_questions_testId_sequence_key" ON "online_test_questions"("testId", "sequence");

-- CreateIndex
CREATE INDEX "online_test_attempts_studentId_idx" ON "online_test_attempts"("studentId");

-- CreateIndex
CREATE INDEX "online_test_attempts_testId_status_idx" ON "online_test_attempts"("testId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "online_test_attempts_testId_studentId_key" ON "online_test_attempts"("testId", "studentId");

-- CreateIndex
CREATE INDEX "online_test_answers_questionId_idx" ON "online_test_answers"("questionId");

-- CreateIndex
CREATE UNIQUE INDEX "online_test_answers_attemptId_questionId_key" ON "online_test_answers"("attemptId", "questionId");

-- AddForeignKey
ALTER TABLE "online_questions" ADD CONSTRAINT "online_questions_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "subjects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_questions" ADD CONSTRAINT "online_questions_classId_fkey" FOREIGN KEY ("classId") REFERENCES "classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_tests" ADD CONSTRAINT "online_tests_classId_fkey" FOREIGN KEY ("classId") REFERENCES "classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_tests" ADD CONSTRAINT "online_tests_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "subjects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_tests" ADD CONSTRAINT "online_tests_academicYearId_fkey" FOREIGN KEY ("academicYearId") REFERENCES "academic_years"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_tests" ADD CONSTRAINT "online_tests_termId_fkey" FOREIGN KEY ("termId") REFERENCES "terms"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_tests" ADD CONSTRAINT "online_tests_publishedById_fkey" FOREIGN KEY ("publishedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_tests" ADD CONSTRAINT "online_tests_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_test_questions" ADD CONSTRAINT "online_test_questions_testId_fkey" FOREIGN KEY ("testId") REFERENCES "online_tests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_test_questions" ADD CONSTRAINT "online_test_questions_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "online_questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_test_attempts" ADD CONSTRAINT "online_test_attempts_testId_fkey" FOREIGN KEY ("testId") REFERENCES "online_tests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_test_attempts" ADD CONSTRAINT "online_test_attempts_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_test_answers" ADD CONSTRAINT "online_test_answers_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "online_test_attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_test_answers" ADD CONSTRAINT "online_test_answers_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "online_questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_test_answers" ADD CONSTRAINT "online_test_answers_markedById_fkey" FOREIGN KEY ("markedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
