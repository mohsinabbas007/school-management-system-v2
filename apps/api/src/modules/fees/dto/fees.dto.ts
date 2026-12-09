import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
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
  NotEquals,
  ValidateNested,
  ArrayMinSize,
  ArrayMaxSize,
} from 'class-validator';
import {
  BILLING_CYCLES,
  DISCOUNT_TYPES,
  INVOICE_ITEM_SOURCE_TYPES,
  INVOICE_STATUSES,
  LATE_FINE_TYPES,
  PAYMENT_METHODS,
  type BillingCycle,
  type DiscountType,
  type InvoiceStatus,
  type LateFineType,
  type PaymentMethod,
} from '@sms/shared';

/** A calendar day in YYYY-MM-DD form (validated as a real date in the service). */
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export class FeeComponentDto {
  @ApiProperty({ example: 'Tuition' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @ApiProperty({ description: 'Amount in integer minor units', example: 12000 })
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  amountMinor!: number;

  @ApiPropertyOptional({
    description: 'Optional components are NOT copied onto generated invoices',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  isOptional?: boolean;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  sortOrder?: number;
}

export class CreateFeeStructureDto {
  @ApiPropertyOptional({ description: 'Defaults to the current academic year' })
  @IsOptional()
  @IsUUID()
  academicYearId?: string;

  @ApiProperty()
  @IsUUID()
  classId!: string;

  @ApiProperty({ example: 'Class-1 monthly fees 2026-27' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({ enum: BILLING_CYCLES, default: 'MONTHLY' })
  @IsOptional()
  @IsEnum(BILLING_CYCLES)
  billingCycle?: BillingCycle;

  @ApiProperty({ type: [FeeComponentDto] })
  @ValidateNested({ each: true })
  @Type(() => FeeComponentDto)
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  components!: FeeComponentDto[];
}

export class UpdateFeeStructureDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ enum: BILLING_CYCLES })
  @IsOptional()
  @IsEnum(BILLING_CYCLES)
  billingCycle?: BillingCycle;

  @ApiPropertyOptional({
    description: 'Replaces the whole component set (issued invoices keep their copied lines)',
    type: [FeeComponentDto],
  })
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => FeeComponentDto)
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  components?: FeeComponentDto[];
}

export class CreateDiscountDto {
  @ApiProperty()
  @IsUUID()
  studentId!: string;

  @ApiProperty({ enum: DISCOUNT_TYPES })
  @IsEnum(DISCOUNT_TYPES)
  type!: DiscountType;

  @ApiProperty({ description: 'PERCENT: 1–100. FIXED: amount in minor units', example: 20 })
  @IsInt()
  @Min(1)
  value!: number;

  @ApiProperty({ example: 'Merit scholarship' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  reason!: string;

  @ApiProperty({ example: '2026-08-01' })
  @IsString()
  @Matches(DATE_PATTERN, { message: 'validFrom must be in YYYY-MM-DD format' })
  validFrom!: string;

  @ApiProperty({ example: '2027-06-30' })
  @IsString()
  @Matches(DATE_PATTERN, { message: 'validTo must be in YYYY-MM-DD format' })
  validTo!: string;
}

export class UpdateDiscountDto {
  @ApiPropertyOptional({ enum: DISCOUNT_TYPES })
  @IsOptional()
  @IsEnum(DISCOUNT_TYPES)
  type?: DiscountType;

  @ApiPropertyOptional({ description: 'PERCENT: 1–100. FIXED: amount in minor units' })
  @IsOptional()
  @IsInt()
  @Min(1)
  value?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  reason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: 'validFrom must be in YYYY-MM-DD format' })
  validFrom?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: 'validTo must be in YYYY-MM-DD format' })
  validTo?: string;
}

export class DiscountQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  studentId?: string;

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

export class CreateLateFineRuleDto {
  @ApiProperty({ enum: LATE_FINE_TYPES })
  @IsEnum(LATE_FINE_TYPES)
  type!: LateFineType;

  @ApiProperty({ description: 'PERCENT: 1–100. FIXED/PER_DAY: amount in minor units', example: 500 })
  @IsInt()
  @Min(1)
  value!: number;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  graceDays?: number;

  @ApiPropertyOptional({ description: 'Cap on the total fine for one invoice; null = uncapped' })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxMinor?: number | null;

  @ApiPropertyOptional({ description: 'Activating a rule deactivates the others', default: false })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateLateFineRuleDto {
  @ApiPropertyOptional({ description: 'PERCENT: 1–100. FIXED/PER_DAY: amount in minor units' })
  @IsOptional()
  @IsInt()
  @Min(1)
  value?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  graceDays?: number;

  @ApiPropertyOptional({ description: 'Set to null to remove the cap' })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxMinor?: number | null;

  @ApiPropertyOptional({ description: 'Activating a rule deactivates the others' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class GenerateInvoicesDto {
  @ApiPropertyOptional({ description: 'Defaults to the current academic year' })
  @IsOptional()
  @IsUUID()
  academicYearId?: string;

  @ApiPropertyOptional({ description: 'Generate for one class only; omit for the whole school' })
  @IsOptional()
  @IsUUID()
  classId?: string;

  @ApiPropertyOptional({
    description: 'Phase 7 — generate for one student only (their enrolment’s class).',
  })
  @IsOptional()
  @IsUUID()
  studentId?: string;

  @ApiProperty({ example: '2026-12', description: 'Billing month, YYYY-MM' })
  @IsString()
  @Matches(PERIOD_PATTERN, { message: 'period must be in YYYY-MM format' })
  period!: string;

  @ApiPropertyOptional({ example: '2026-12-01', description: 'Issue date; never in the future. Defaults to today.' })
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: 'issueDate must be in YYYY-MM-DD format' })
  issueDate?: string;
}

export class RecordPaymentDto {
  @ApiProperty()
  @IsUUID()
  invoiceId!: string;

  @ApiProperty({ description: 'Amount in integer minor units; may not exceed the outstanding balance', example: 6000 })
  @IsInt()
  @Min(1)
  amountMinor!: number;

  @ApiProperty({ enum: PAYMENT_METHODS })
  @IsEnum(PAYMENT_METHODS)
  method!: PaymentMethod;

  @ApiPropertyOptional({ description: 'Bank / online reference, cheque number, …', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  reference?: string;

  @ApiPropertyOptional({ description: 'When the money was received. Defaults to now.' })
  @IsOptional()
  @IsDateString()
  paidAt?: string;
}

export class AddInvoiceItemDto {
  @ApiProperty({ example: 'Transport — December' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  description!: string;

  @ApiProperty({
    description:
      'Amount in integer minor units. Negative for a manual discount / adjustment line (Phase 7 — the fee screen applies component deltas as adjustment lines); never zero.',
    example: 3000,
  })
  @IsInt()
  @NotEquals(0)
  amountMinor!: number;

  @ApiProperty({ description: 'Hand-added lines are FEE (e.g. an optional component) or INVENTORY (Module 8)' })
  @IsIn(['FEE', 'INVENTORY'])
  sourceType!: 'FEE' | 'INVENTORY';

  @ApiPropertyOptional({ description: 'FeeComponent id or inventory charge id' })
  @IsOptional()
  @IsUUID()
  sourceId?: string;
}

export class VoidInvoiceDto {
  @ApiProperty({ description: 'Required: the reason is kept on the invoice and in the audit log' })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}

export class VoidPaymentDto {
  @ApiProperty({ description: 'Required: the reason is kept on the payment and in the audit log' })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}

export class ApplyLateFinesDto {
  @ApiPropertyOptional({ description: 'Defaults to the current academic year' })
  @IsOptional()
  @IsUUID()
  academicYearId?: string;

  @ApiPropertyOptional({ example: '2026-12-08', description: 'Fines are computed as of this date. Defaults to today.' })
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: 'asOfDate must be in YYYY-MM-DD format' })
  asOfDate?: string;
}

export class InvoiceQueryDto {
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

  @ApiPropertyOptional({ description: 'Student name, admission number or invoice number' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  classId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  sectionId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  studentId?: string;

  @ApiPropertyOptional({ example: '2026-12' })
  @IsOptional()
  @IsString()
  @Matches(PERIOD_PATTERN, { message: 'period must be in YYYY-MM format' })
  period?: string;

  @ApiPropertyOptional({ enum: INVOICE_STATUSES, description: 'OVERDUE is derived (past due date, outstanding balance)' })
  @IsOptional()
  @IsEnum(INVOICE_STATUSES)
  status?: InvoiceStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  academicYearId?: string;

  @ApiPropertyOptional({ enum: ['issueDate', 'dueDate', 'totalMinor', 'invoiceNo'], default: 'issueDate' })
  @IsOptional()
  @IsIn(['issueDate', 'dueDate', 'totalMinor', 'invoiceNo'])
  sort?: 'issueDate' | 'dueDate' | 'totalMinor' | 'invoiceNo';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  order?: 'asc' | 'desc';
}

export class PaymentQueryDto {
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

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  invoiceId?: string;

  @ApiPropertyOptional({ enum: PAYMENT_METHODS })
  @IsOptional()
  @IsEnum(PAYMENT_METHODS)
  method?: PaymentMethod;

  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: 'from must be in YYYY-MM-DD format' })
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: 'to must be in YYYY-MM-DD format' })
  to?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  academicYearId?: string;
}

export class DefaulterQueryDto {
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

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  classId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  academicYearId?: string;

  @ApiPropertyOptional({ enum: ['amount', 'daysOverdue'], default: 'amount' })
  @IsOptional()
  @IsIn(['amount', 'daysOverdue'])
  sort?: 'amount' | 'daysOverdue';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  order?: 'asc' | 'desc';
}

export class CollectionReportQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  academicYearId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  classId?: string;

  @ApiPropertyOptional({ example: '2026-12-01', description: 'Defaults to the first day of the current month' })
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: 'from must be in YYYY-MM-DD format' })
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31', description: 'Defaults to today' })
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: 'to must be in YYYY-MM-DD format' })
  to?: string;

  @ApiPropertyOptional({ enum: ['xlsx', 'csv'], description: 'Export only' })
  @IsOptional()
  @IsString()
  @IsIn(['xlsx', 'csv'])
  format?: 'xlsx' | 'csv';
}
