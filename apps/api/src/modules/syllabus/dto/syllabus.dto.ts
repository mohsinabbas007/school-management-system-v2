import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  SYLLABUS_TOPIC_STATUSES,
  type SyllabusTopicStatus,
} from '@sms/shared';

/** A calendar day in YYYY-MM-DD form (validated as a real date in the service). */
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class CreateSyllabusDto {
  @ApiProperty()
  @IsUUID()
  classId!: string;

  @ApiProperty()
  @IsUUID()
  subjectId!: string;

  @ApiProperty()
  @IsUUID()
  termId!: string;

  @ApiProperty({ example: 'English — Term 2' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  objectives?: string;
}

export class UpdateSyllabusDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  objectives?: string | null;
}

export class CreateSyllabusTopicDto {
  @ApiProperty({ example: 'Nouns and Pronouns' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({ description: 'Planned start date (YYYY-MM-DD)' })
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: 'plannedStartDate must be YYYY-MM-DD' })
  plannedStartDate?: string;

  @ApiPropertyOptional({ description: 'Planned end date (YYYY-MM-DD)' })
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: 'plannedEndDate must be YYYY-MM-DD' })
  plannedEndDate?: string;

  @ApiPropertyOptional({ description: '1-based position; omitted appends at the end' })
  @IsOptional()
  @IsInt()
  @Min(1)
  sequence?: number;
}

export class UpdateSyllabusTopicDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: 'plannedStartDate must be YYYY-MM-DD' })
  plannedStartDate?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: 'plannedEndDate must be YYYY-MM-DD' })
  plannedEndDate?: string | null;
}

export class ReorderSyllabusTopicsDto {
  @ApiProperty({ description: 'Topic ids in their new order — every topic exactly once' })
  @IsArray()
  @IsUUID(undefined, { each: true })
  topicIds!: string[];
}

export class SetSyllabusTopicStatusDto {
  @ApiProperty({ enum: SYLLABUS_TOPIC_STATUSES })
  @IsEnum(SYLLABUS_TOPIC_STATUSES)
  status!: SyllabusTopicStatus;
}

export class SyllabusQueryDto {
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
  @IsIn(['title', 'createdAt'])
  sort: 'title' | 'createdAt' = 'createdAt';

  @ApiPropertyOptional({ default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  order: 'asc' | 'desc' = 'desc';
}

export class SyllabusProgressQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  classId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  termId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  academicYearId?: string;
}

export class UploadSyllabusAttachmentDto {
  @ApiProperty({ example: 'Term 2 workbook' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;
}
