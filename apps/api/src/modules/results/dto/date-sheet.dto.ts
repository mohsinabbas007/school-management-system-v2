import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export class CreateDateSheetRowDto {
  @ApiProperty({ description: 'Class taking this subject in the exam' })
  @IsUUID()
  classId!: string;

  @ApiProperty({ description: 'Subject — must be one of the exam subjects' })
  @IsUUID()
  subjectId!: string;

  @ApiProperty({ example: '2026-12-08', description: 'Exam day, inside the exam start–end dates' })
  @IsDateString()
  date!: string;

  @ApiProperty({ example: '09:00', description: '24-hour start time HH:mm' })
  @IsString()
  @Matches(TIME_PATTERN, { message: 'startTime must be a 24-hour time (HH:mm)' })
  startTime!: string;

  @ApiProperty({ example: '11:00', description: '24-hour end time HH:mm — must be after startTime' })
  @IsString()
  @Matches(TIME_PATTERN, { message: 'endTime must be a 24-hour time (HH:mm)' })
  endTime!: string;

  @ApiPropertyOptional({ example: 'Room 1' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  room?: string | null;

  @ApiPropertyOptional({ description: 'Invigilating teacher (StaffProfile id)' })
  @IsOptional()
  @IsUUID()
  invigilatorId?: string | null;
}

export class UpdateDateSheetRowDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  classId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  subjectId?: string;

  @ApiPropertyOptional({ example: '2026-12-08' })
  @IsOptional()
  @IsDateString()
  date?: string;

  @ApiPropertyOptional({ example: '09:00' })
  @IsOptional()
  @IsString()
  @Matches(TIME_PATTERN, { message: 'startTime must be a 24-hour time (HH:mm)' })
  startTime?: string;

  @ApiPropertyOptional({ example: '11:00' })
  @IsOptional()
  @IsString()
  @Matches(TIME_PATTERN, { message: 'endTime must be a 24-hour time (HH:mm)' })
  endTime?: string;

  @ApiPropertyOptional({ example: 'Room 1' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  room?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  invigilatorId?: string | null;
}

export class DateSheetRowQueryDto {
  @ApiPropertyOptional({ description: 'Filter rows to one class (per-class view)' })
  @IsOptional()
  @IsUUID()
  classId?: string;
}
