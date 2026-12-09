import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  Allow,
  IsArray,
  IsBoolean,
  IsDefined,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  ONLINE_TEST_STATUSES,
  QUESTION_DIFFICULTIES,
  QUESTION_TYPES,
  TEST_ATTEMPT_STATUSES,
  type OnlineTestStatus,
  type QuestionDifficulty,
  type QuestionType,
  type TestAttemptStatus,
} from '@sms/shared';

/** ISO date-time string (validated as a real date in the service). */
const DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/;

export class CreateOnlineQuestionDto {
  @ApiProperty()
  @IsUUID()
  subjectId!: string;

  @ApiProperty()
  @IsUUID()
  classId!: string;

  @ApiProperty({ enum: QUESTION_TYPES })
  @IsEnum(QUESTION_TYPES)
  type!: QuestionType;

  @ApiProperty({ example: 'What is 7 × 8?' })
  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  prompt!: string;

  @ApiPropertyOptional({ description: 'MCQ only: 2–6 option strings' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  options?: string[];

  @ApiProperty({ description: 'MCQ: the correct option text. TRUE_FALSE: "True" | "False". SHORT: the expected answer (marking guide).' })
  @IsDefined()
  correctAnswer!: unknown;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  marks?: number;

  @ApiPropertyOptional({ enum: QUESTION_DIFFICULTIES, default: 'MEDIUM' })
  @IsOptional()
  @IsEnum(QUESTION_DIFFICULTIES)
  difficulty?: QuestionDifficulty;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  topic?: string;
}

export class UpdateOnlineQuestionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  prompt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  options?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsDefined()
  correctAnswer?: unknown;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  marks?: number;

  @ApiPropertyOptional({ enum: QUESTION_DIFFICULTIES })
  @IsOptional()
  @IsEnum(QUESTION_DIFFICULTIES)
  difficulty?: QuestionDifficulty;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  topic?: string | null;
}

export class CreateOnlineTestDto {
  @ApiProperty({ example: 'Class-1 English — Weekly Quiz' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  instructions?: string;

  @ApiProperty()
  @IsUUID()
  classId!: string;

  @ApiProperty()
  @IsUUID()
  subjectId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  termId?: string;

  @ApiProperty({ description: 'Duration in minutes (1–480)' })
  @IsInt()
  @Min(1)
  @Max(480)
  durationMinutes!: number;

  @ApiProperty({ description: 'ISO date-time the test opens' })
  @IsString()
  @MinLength(1)
  opensAt!: string;

  @ApiProperty({ description: 'ISO date-time the test closes' })
  @IsString()
  @MinLength(1)
  closesAt!: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  shuffleQuestions?: boolean;
}

export class UpdateOnlineTestDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  instructions?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(480)
  durationMinutes?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  opensAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  closesAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  shuffleQuestions?: boolean;
}

export class SetOnlineTestQuestionsDto {
  @ApiProperty({ description: 'Question ids in their order — every question exactly once' })
  @IsArray()
  @IsUUID(undefined, { each: true })
  questionIds!: string[];
}

export class SaveTestAnswerDto {
  @ApiProperty()
  @IsUUID()
  questionId!: string;

  // @Allow (not @IsDefined) on purpose: the answer is polymorphic (option
  // text / "True" / "False" / free text / null to clear) and its shape is
  // validated per question type in the service. @IsDefined would reject the
  // null that clears an answer, and with no decorator at all the global
  // whitelist pipe would reject the property as unknown.
  @ApiProperty({ description: 'MCQ: the selected option text. TRUE_FALSE: "True" | "False". SHORT: free text. null clears the answer.' })
  @Allow()
  answer!: unknown;
}

export class MarkTestAnswerDto {
  @ApiProperty({ description: 'Marks awarded (0..question marks)' })
  @IsInt()
  @Min(0)
  marksAwarded!: number;

  @ApiPropertyOptional({ description: 'Whether the answer counts as correct (defaults to full marks)' })
  @IsOptional()
  @IsBoolean()
  isCorrect?: boolean;
}

export class OnlineQuestionQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  classId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  subjectId?: string;

  @ApiPropertyOptional({ enum: QUESTION_TYPES })
  @IsOptional()
  @IsEnum(QUESTION_TYPES)
  type?: QuestionType;

  @ApiPropertyOptional({ enum: QUESTION_DIFFICULTIES })
  @IsOptional()
  @IsEnum(QUESTION_DIFFICULTIES)
  difficulty?: QuestionDifficulty;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 20;

  @ApiPropertyOptional({ default: 'createdAt' })
  @IsOptional()
  @IsIn(['prompt', 'createdAt'])
  sort: 'prompt' | 'createdAt' = 'createdAt';

  @ApiPropertyOptional({ default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  order: 'asc' | 'desc' = 'desc';
}

export class OnlineTestQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  classId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  subjectId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  termId?: string;

  @ApiPropertyOptional({ enum: ONLINE_TEST_STATUSES })
  @IsOptional()
  @IsEnum(ONLINE_TEST_STATUSES)
  status?: OnlineTestStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 20;

  @ApiPropertyOptional({ default: 'opensAt' })
  @IsOptional()
  @IsIn(['title', 'opensAt', 'createdAt'])
  sort: 'title' | 'opensAt' | 'createdAt' = 'opensAt';

  @ApiPropertyOptional({ default: 'asc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  order: 'asc' | 'desc' = 'asc';
}

export class OnlineTestAttemptQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  testId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  studentId?: string;

  @ApiPropertyOptional({ enum: TEST_ATTEMPT_STATUSES })
  @IsOptional()
  @IsEnum(TEST_ATTEMPT_STATUSES)
  status?: TestAttemptStatus;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 20;
}

export class SubjectTestReportQueryDto {
  @ApiProperty()
  @IsUUID()
  subjectId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  academicYearId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  termId?: string;
}

export { DATETIME_PATTERN };
