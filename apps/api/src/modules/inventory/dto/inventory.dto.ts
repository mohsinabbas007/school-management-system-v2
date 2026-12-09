import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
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
  INVENTORY_BILLING_TYPES,
  INVENTORY_ITEM_TYPES,
  INVENTORY_SALE_STATUSES,
  PAYMENT_METHODS,
  PURCHASE_STATUSES,
  type InventoryBillingType,
  type InventoryItemType,
  type InventorySaleStatus,
  type PaymentMethod,
  type PurchaseStatus,
} from '@sms/shared';

/** A calendar day in YYYY-MM-DD form (validated as a real date in the service). */
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class CreateInventoryVariantDto {
  @ApiProperty({ example: 'M' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @ApiProperty({ example: 'UN-SHIRT-M' })
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  sku!: string;

  @ApiProperty({ description: 'Selling price in integer minor units', example: 2500 })
  @IsInt()
  @Min(0)
  unitPriceMinor!: number;

  @ApiPropertyOptional({ example: 5 })
  @IsOptional()
  @IsInt()
  @Min(0)
  lowStockThreshold?: number;
}

export class CreateInventoryItemDto {
  @ApiProperty({ example: 'School Shirt — White' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name!: string;

  @ApiProperty({ enum: INVENTORY_ITEM_TYPES })
  @IsEnum(INVENTORY_ITEM_TYPES)
  type!: InventoryItemType;

  @ApiPropertyOptional({ example: 'Winter uniform' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiProperty({ type: [CreateInventoryVariantDto], description: 'At least one variant is required' })
  @ValidateNested({ each: true })
  @Type(() => CreateInventoryVariantDto)
  variants!: CreateInventoryVariantDto[];
}

export class UpdateInventoryItemDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name?: string;

  @ApiPropertyOptional({ enum: INVENTORY_ITEM_TYPES })
  @IsOptional()
  @IsEnum(INVENTORY_ITEM_TYPES)
  type?: InventoryItemType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateVariantDto {
  @ApiProperty({ example: 'XL' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @ApiProperty({ example: 'UN-SHIRT-XL' })
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  sku!: string;

  @ApiProperty({ example: 2800 })
  @IsInt()
  @Min(0)
  unitPriceMinor!: number;

  @ApiPropertyOptional({ example: 5 })
  @IsOptional()
  @IsInt()
  @Min(0)
  lowStockThreshold?: number;
}

export class UpdateVariantDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  sku?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  unitPriceMinor?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  lowStockThreshold?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class InventoryItemQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  page?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  @Type(() => Number)
  pageSize?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ enum: INVENTORY_ITEM_TYPES })
  @IsOptional()
  @IsEnum(INVENTORY_ITEM_TYPES)
  type?: InventoryItemType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  @Type(() => Boolean)
  lowStockOnly?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  @Type(() => Boolean)
  includeInactive?: boolean;

  @ApiPropertyOptional({ enum: ['name', 'createdAt', 'stock'] })
  @IsOptional()
  @IsString()
  sort?: 'name' | 'createdAt' | 'stock';

  @ApiPropertyOptional({ enum: ['asc', 'desc'] })
  @IsOptional()
  @IsString()
  order?: 'asc' | 'desc';
}

export class CreatePurchaseLineDto {
  @ApiProperty()
  @IsUUID()
  variantId!: string;

  @ApiProperty({ example: 20 })
  @IsInt()
  @Min(1)
  quantity!: number;

  @ApiProperty({ description: 'Cost per unit in integer minor units', example: 1800 })
  @IsInt()
  @Min(0)
  unitCostMinor!: number;
}

export class CreatePurchaseDto {
  @ApiProperty({ description: 'Module 7 vendor' })
  @IsUUID()
  vendorId!: string;

  @ApiProperty({ example: '2026-12-01' })
  @IsDateString()
  @Matches(DATE_PATTERN)
  purchaseDate!: string;

  @ApiPropertyOptional({ example: 'SUP-2026-114' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  reference?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @ApiProperty({ type: [CreatePurchaseLineDto] })
  @ValidateNested({ each: true })
  @Type(() => CreatePurchaseLineDto)
  lines!: CreatePurchaseLineDto[];
}

export class PurchaseQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  page?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  @Type(() => Number)
  pageSize?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  vendorId?: string;

  @ApiPropertyOptional({ enum: PURCHASE_STATUSES })
  @IsOptional()
  @IsEnum(PURCHASE_STATUSES)
  status?: PurchaseStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  @Matches(DATE_PATTERN)
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  @Matches(DATE_PATTERN)
  to?: string;

  @ApiPropertyOptional({ enum: ['purchaseDate', 'createdAt', 'totalMinor'] })
  @IsOptional()
  @IsString()
  sort?: 'purchaseDate' | 'createdAt' | 'totalMinor';

  @ApiPropertyOptional({ enum: ['asc', 'desc'] })
  @IsOptional()
  @IsString()
  order?: 'asc' | 'desc';
}

export class CreateSaleLineDto {
  @ApiProperty()
  @IsUUID()
  variantId!: string;

  @ApiProperty({ example: 2 })
  @IsInt()
  @Min(1)
  quantity!: number;
}

export class CreateSaleDto {
  @ApiProperty({ description: 'The student must have an ACTIVE enrolment in the current academic year' })
  @IsUUID()
  studentId!: string;

  @ApiProperty({ example: '2026-12-08' })
  @IsDateString()
  @Matches(DATE_PATTERN)
  saleDate!: string;

  @ApiProperty({ enum: INVENTORY_BILLING_TYPES })
  @IsEnum(INVENTORY_BILLING_TYPES)
  billingType!: InventoryBillingType;

  @ApiPropertyOptional({
    enum: PAYMENT_METHODS,
    description: 'Required when billingType is DIRECT (paid at the counter)',
  })
  @IsOptional()
  @IsEnum(PAYMENT_METHODS)
  paymentMethod?: PaymentMethod;

  @ApiProperty({ type: [CreateSaleLineDto] })
  @ValidateNested({ each: true })
  @Type(() => CreateSaleLineDto)
  lines!: CreateSaleLineDto[];
}

export class SaleQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  page?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  @Type(() => Number)
  pageSize?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  studentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  classId?: string;

  @ApiPropertyOptional({ enum: INVENTORY_BILLING_TYPES })
  @IsOptional()
  @IsEnum(INVENTORY_BILLING_TYPES)
  billingType?: InventoryBillingType;

  @ApiPropertyOptional({ enum: INVENTORY_SALE_STATUSES })
  @IsOptional()
  @IsEnum(INVENTORY_SALE_STATUSES)
  status?: InventorySaleStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  @Matches(DATE_PATTERN)
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  @Matches(DATE_PATTERN)
  to?: string;

  @ApiPropertyOptional({ enum: ['saleDate', 'createdAt', 'totalMinor'] })
  @IsOptional()
  @IsString()
  sort?: 'saleDate' | 'createdAt' | 'totalMinor';

  @ApiPropertyOptional({ enum: ['asc', 'desc'] })
  @IsOptional()
  @IsString()
  order?: 'asc' | 'desc';
}

export class VoidSaleDto {
  @ApiProperty({ example: 'Wrong size issued — returned to stock' })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}

export class AdjustStockDto {
  @ApiProperty()
  @IsUUID()
  variantId!: string;

  @ApiProperty({ description: 'Positive adds stock, negative removes it (never below zero)', example: -2 })
  @IsInt()
  quantityDelta!: number;

  @ApiProperty({ example: 'Damaged in storage — written off' })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}

export class SalesReportQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  @Matches(DATE_PATTERN)
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  @Matches(DATE_PATTERN)
  to?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  classId?: string;
}

export class InventoryExportQueryDto {
  @ApiPropertyOptional({ enum: ['xlsx', 'csv'] })
  @IsOptional()
  @IsString()
  format?: 'xlsx' | 'csv';

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  @Matches(DATE_PATTERN)
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  @Matches(DATE_PATTERN)
  to?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  classId?: string;
}
