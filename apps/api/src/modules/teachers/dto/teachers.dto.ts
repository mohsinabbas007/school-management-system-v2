import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  ATTENDANCE_STATUSES,
  LEAVE_STATUSES,
  LEAVE_TYPES,
  PAYMENT_METHODS,
  SALARY_COMPONENT_TYPES,
  TEACHER_STATUSES,
  type AttendanceStatus,
  type LeaveStatus,
  type LeaveType,
  type PaymentMethod,
  type SalaryComponentType,
  type TeacherStatus,
} from '@sms/shared';

/** A calendar day in YYYY-MM-DD form (validated as a real date in the service). */
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class QualificationDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  institution?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1950)
  @Max(2100)
  year?: number;
}

export class CreateTeacherLoginDto {
  @ApiProperty()
  @IsString()
  @Matches(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, { message: 'email must be a valid email address' })
  email!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  firstName!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  lastName!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  @ApiPropertyOptional({
    description: 'Omitted → a random temporary password is generated and returned once',
  })
  @IsOptional()
  @IsString()
  @MinLength(10)
  password?: string;
}

export class CreateTeacherDto {
  @ApiPropertyOptional({ description: 'Existing TEACHER user to attach the profile to' })
  @IsOptional()
  @IsUUID()
  userId?: string;

  @ApiPropertyOptional({ description: 'Or create the login in the same call' })
  @IsOptional()
  @ValidateNested()
  @Type(() => CreateTeacherLoginDto)
  createLogin?: CreateTeacherLoginDto;

  @ApiPropertyOptional({ description: 'Omitted → auto-generated EMP-NNNN' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  employeeNo?: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  designation!: string;

  @ApiPropertyOptional({ type: [QualificationDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => QualificationDto)
  @ArrayMaxSize(20)
  qualifications?: QualificationDto[];

  @ApiProperty({ example: '2026-08-01' })
  @IsString()
  @Matches(DATE_PATTERN, { message: 'dateOfJoining must be in YYYY-MM-DD format' })
  dateOfJoining!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  bankDetails?: string;
}

export class UpdateTeacherDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  designation?: string;

  @ApiPropertyOptional({ type: [QualificationDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => QualificationDto)
  @ArrayMaxSize(20)
  qualifications?: QualificationDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: 'dateOfJoining must be in YYYY-MM-DD format' })
  dateOfJoining?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  bankDetails?: string | null;

  @ApiPropertyOptional({ enum: TEACHER_STATUSES })
  @IsOptional()
  @IsEnum(TEACHER_STATUSES)
  status?: TeacherStatus;
}

export class TeacherQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  subjectId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  classId?: string;

  @ApiPropertyOptional({ enum: TEACHER_STATUSES })
  @IsOptional()
  @IsEnum(TEACHER_STATUSES)
  status?: TeacherStatus;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class TeacherAssignmentDto {
  @ApiPropertyOptional({ description: 'Subject-teacher assignment: class + subject' })
  @IsOptional()
  @IsUUID()
  classId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  subjectId?: string;

  @ApiPropertyOptional({ description: 'Class-teacher assignment: section' })
  @IsOptional()
  @IsUUID()
  sectionId?: string;
}

export class SalaryComponentDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name!: string;

  @ApiProperty({ enum: SALARY_COMPONENT_TYPES })
  @IsEnum(SALARY_COMPONENT_TYPES)
  type!: SalaryComponentType;

  @ApiPropertyOptional({ description: 'Fixed amount in minor units (exactly one of amountMinor / percentOfBase)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  amountMinor?: number;

  @ApiPropertyOptional({ description: 'Percent of base, 0–100' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  percentOfBase?: number;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

export class CreateSalaryStructureDto {
  @ApiProperty()
  @IsInt()
  @Min(0)
  baseMinor!: number;

  @ApiProperty({ example: '2026-08-01' })
  @IsString()
  @Matches(DATE_PATTERN, { message: 'effectiveFrom must be in YYYY-MM-DD format' })
  effectiveFrom!: string;

  @ApiPropertyOptional({ type: [SalaryComponentDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SalaryComponentDto)
  @ArrayMaxSize(50)
  components?: SalaryComponentDto[];
}

export class CreateAdvanceDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  amountMinor!: number;

  @ApiProperty()
  @IsInt()
  @Min(1)
  recoveryPerMonthMinor!: number;
}

export class StaffAttendanceEntryDto {
  @ApiProperty()
  @IsUUID()
  staffProfileId!: string;

  @ApiProperty({ enum: ATTENDANCE_STATUSES })
  @IsEnum(ATTENDANCE_STATUSES)
  status!: AttendanceStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class MarkStaffAttendanceDto {
  @ApiProperty({ example: '2026-12-08' })
  @IsString()
  @Matches(DATE_PATTERN, { message: 'date must be in YYYY-MM-DD format' })
  date!: string;

  @ApiProperty({ type: [StaffAttendanceEntryDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => StaffAttendanceEntryDto)
  @ArrayMaxSize(200)
  entries!: StaffAttendanceEntryDto[];

  @ApiPropertyOptional({ description: 'Required when changing an existing record' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class CorrectStaffAttendanceDto {
  @ApiPropertyOptional({ enum: ATTENDANCE_STATUSES })
  @IsOptional()
  @IsEnum(ATTENDANCE_STATUSES)
  status?: AttendanceStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string | null;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}

export class StaffAttendanceQueryDto {
  @ApiProperty({ example: '2026-12-08' })
  @IsString()
  @Matches(DATE_PATTERN, { message: 'date must be in YYYY-MM-DD format' })
  date!: string;
}

export class StaffAttendanceHistoryQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: 'from must be in YYYY-MM-DD format' })
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: 'to must be in YYYY-MM-DD format' })
  to?: string;
}

export class CreateLeaveDto {
  @ApiPropertyOptional({ description: 'Admins may file for any teacher; teachers file for themselves' })
  @IsOptional()
  @IsUUID()
  staffProfileId?: string;

  @ApiProperty({ enum: LEAVE_TYPES })
  @IsEnum(LEAVE_TYPES)
  type!: LeaveType;

  @ApiProperty({ example: '2026-12-15' })
  @IsString()
  @Matches(DATE_PATTERN, { message: 'fromDate must be in YYYY-MM-DD format' })
  fromDate!: string;

  @ApiProperty({ example: '2026-12-16' })
  @IsString()
  @Matches(DATE_PATTERN, { message: 'toDate must be in YYYY-MM-DD format' })
  toDate!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  reason!: string;
}

export class DecideLeaveDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  decisionNote?: string;
}

export class LeaveQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  staffProfileId?: string;

  @ApiPropertyOptional({ enum: LEAVE_STATUSES })
  @IsOptional()
  @IsEnum(LEAVE_STATUSES)
  status?: LeaveStatus;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class GeneratePayrollDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(12)
  month!: number;

  @ApiProperty()
  @IsInt()
  @Min(2000)
  @Max(2100)
  year!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  academicYearId?: string;
}

export class RecordPayrollPaymentDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  amountMinor!: number;

  @ApiProperty({ enum: PAYMENT_METHODS })
  @IsEnum(PAYMENT_METHODS)
  method!: PaymentMethod;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reference?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: 'paidAt must be in YYYY-MM-DD format' })
  paidAt?: string;
}

export class VoidPayrollPaymentDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}

export class PayrollRunQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  academicYearId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class PayrollReportQueryDto {
  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  month!: number;

  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  academicYearId?: string;
}

export class CancelLeaveDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
