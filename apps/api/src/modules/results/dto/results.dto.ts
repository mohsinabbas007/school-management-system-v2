import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { EXAM_STATUSES, EXAM_TYPES, type ExamStatus, type ExamType } from '@sms/shared';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class CreateExamDto {
  @ApiProperty({ example: '2026-27' })
  @IsUUID()
  academicYearId!: string;

  @ApiPropertyOptional({ description: 'Term the exam belongs to; null for an annual exam' })
  @IsOptional()
  @IsUUID()
  termId?: string | null;

  @ApiProperty({ example: 'Mid-Term Examination' })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @ApiProperty({ enum: EXAM_TYPES, example: 'MIDTERM' })
  @IsEnum(EXAM_TYPES)
  type!: ExamType;

  @ApiProperty({ example: '2026-12-08' })
  @IsDateString()
  startDate!: string;

  @ApiProperty({ example: '2026-12-12' })
  @IsDateString()
  endDate!: string;
}

export class UpdateExamDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  termId?: string | null;

  @ApiPropertyOptional({ enum: EXAM_TYPES })
  @IsOptional()
  @IsEnum(EXAM_TYPES)
  type?: ExamType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  endDate?: string;
}

export class ExamSubjectSetupDto {
  @ApiProperty({ example: 'ENG' })
  @IsUUID()
  subjectId!: string;

  @ApiPropertyOptional({
    description: 'Max marks for this subject in this exam; defaults to the class scheme',
    example: 100,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  maxMarks?: number;
}

export class ExamSubjectSetupBodyDto {
  @ApiProperty({ type: [ExamSubjectSetupDto] })
  @ValidateNested({ each: true })
  @Type(() => ExamSubjectSetupDto)
  @ArrayMinSize(1)
  subjects!: ExamSubjectSetupDto[];
}

export class MarkEntryDto {
  @ApiProperty()
  @IsUUID()
  enrollmentId!: string;

  @ApiProperty({ example: 78.5 })
  @IsNumber()
  @Min(0)
  @Max(1000)
  marksObtained!: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isAbsent?: boolean;
}

export class BulkMarkEntryDto {
  @ApiProperty()
  @IsUUID()
  classId!: string;

  @ApiProperty()
  @IsUUID()
  subjectId!: string;

  @ApiProperty({ type: [MarkEntryDto] })
  @ValidateNested({ each: true })
  @Type(() => MarkEntryDto)
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  entries!: MarkEntryDto[];
}

export class SingleMarkEntryDto {
  @ApiProperty()
  @IsUUID()
  classId!: string;

  @ApiProperty()
  @IsUUID()
  subjectId!: string;

  @ApiProperty()
  @IsUUID()
  enrollmentId!: string;

  @ApiProperty({ example: 78.5 })
  @IsNumber()
  @Min(0)
  @Max(1000)
  marksObtained!: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isAbsent?: boolean;
}

export class CorrectMarkDto {
  @ApiPropertyOptional({ example: 82 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1000)
  marksObtained?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isAbsent?: boolean;

  @ApiProperty({ description: 'Required: why the mark is being corrected', example: 'Rechecked — 4 marks missed' })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class ExamQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  academicYearId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  termId?: string;

  @ApiPropertyOptional({ enum: EXAM_TYPES })
  @IsOptional()
  @IsEnum(EXAM_TYPES)
  type?: ExamType;

  @ApiPropertyOptional({ enum: EXAM_STATUSES })
  @IsOptional()
  @IsEnum(EXAM_STATUSES)
  status?: ExamStatus;
}

export class MarkGridQueryDto {
  @ApiProperty()
  @IsUUID()
  classId!: string;

  @ApiProperty()
  @IsUUID()
  subjectId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  sectionId?: string;
}

export class ClassResultsQueryDto {
  @ApiProperty()
  @IsUUID()
  classId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  sectionId?: string;
}

export class UnlockExamDto {
  @ApiProperty({ description: 'Required: why the published/locked exam is being reopened' })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class CreatePromotionRuleDto {
  @ApiProperty()
  @IsUUID()
  academicYearId!: string;

  @ApiProperty()
  @IsUUID()
  classId!: string;

  @ApiProperty({ example: 40 })
  @IsNumber()
  @Min(0)
  @Max(100)
  minPercent!: number;

  @ApiPropertyOptional({ description: 'Null disables the per-subject criterion', example: 40 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  minPerSubjectPercent?: number | null;

  @ApiPropertyOptional({ description: 'Null means no limit on failed subjects', example: 1 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(50)
  maxFailedSubjects?: number | null;

  @ApiPropertyOptional({ description: 'Null means attendance is not required', example: 75 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  requireAttendancePercent?: number | null;
}

export class UpdatePromotionRuleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  minPercent?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  minPerSubjectPercent?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(50)
  maxFailedSubjects?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  requireAttendancePercent?: number | null;
}

export class PromotionPreviewDto {
  @ApiProperty()
  @IsUUID()
  fromAcademicYearId!: string;

  @ApiProperty()
  @IsUUID()
  fromClassId!: string;

  @ApiProperty()
  @IsUUID()
  toAcademicYearId!: string;

  @ApiPropertyOptional({
    description: 'Defaults to the class one level above the source class in the target year; omit for a graduating class',
  })
  @IsOptional()
  @IsUUID()
  toClassId?: string | null;

  @ApiProperty({ description: 'The deciding exam — must be PUBLISHED' })
  @IsUUID()
  examId!: string;
}

export class PromotionOverrideDto {
  @ApiProperty({ enum: ['PROMOTE', 'REPEAT'] })
  @IsEnum(['PROMOTE', 'REPEAT'])
  outcome!: 'PROMOTE' | 'REPEAT';

  @ApiPropertyOptional({
    description: 'Destination class in the target year. Defaults to the run target for PROMOTE and the same-level class for REPEAT.',
  })
  @IsOptional()
  @IsUUID()
  toClassId?: string | null;

  @ApiProperty({ description: 'Required: why the rule outcome is being overridden' })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  overrideReason!: string;
}

export { DATE_PATTERN };
