import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { HOLIDAY_TYPES, type HolidayType } from '@sms/shared';

/** A calendar day in YYYY-MM-DD form (validated as a real date in the service). */
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class CreateHolidayDto {
  @ApiProperty({ example: 'Eid-ul-Fitr' })
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name!: string;

  @ApiProperty({ enum: HOLIDAY_TYPES, example: 'PUBLIC' })
  @IsEnum(HOLIDAY_TYPES)
  type!: HolidayType;

  @ApiProperty({ example: '2027-03-30', description: 'First day of the holiday (YYYY-MM-DD)' })
  @IsString()
  @Matches(DATE_PATTERN, { message: 'startDate must be in YYYY-MM-DD format' })
  startDate!: string;

  @ApiProperty({ example: '2027-04-01', description: 'Last day of the holiday (YYYY-MM-DD)' })
  @IsString()
  @Matches(DATE_PATTERN, { message: 'endDate must be in YYYY-MM-DD format' })
  endDate!: string;

  @ApiPropertyOptional({ description: 'Defaults to the current academic year' })
  @IsOptional()
  @IsUUID()
  academicYearId?: string;
}

export class UpdateHolidayDto {
  @ApiPropertyOptional({ example: 'Eid-ul-Fitr' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ enum: HOLIDAY_TYPES })
  @IsOptional()
  @IsEnum(HOLIDAY_TYPES)
  type?: HolidayType;

  @ApiPropertyOptional({ example: '2027-03-30' })
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: 'startDate must be in YYYY-MM-DD format' })
  startDate?: string;

  @ApiPropertyOptional({ example: '2027-04-01' })
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: 'endDate must be in YYYY-MM-DD format' })
  endDate?: string;
}

export class HolidayQueryDto {
  @ApiPropertyOptional({ description: 'Defaults to the current academic year' })
  @IsOptional()
  @IsUUID()
  academicYearId?: string;

  @ApiPropertyOptional({ example: '2026-12-01', description: 'Only holidays overlapping this range' })
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: 'from must be in YYYY-MM-DD format' })
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: 'to must be in YYYY-MM-DD format' })
  to?: string;
}
