import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

/** Query for GET /dashboard/summary — the attendance-trend window. */
export class DashboardSummaryQueryDto {
  @ApiPropertyOptional({
    description: 'Attendance-trend window in days (working days only). Default 30.',
    minimum: 7,
    maximum: 90,
    default: 30,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(7)
  @Max(90)
  days?: number;
}

/** Query for GET /dashboard/charts/income-vs-expenses. */
export class IncomeVsExpensesQueryDto {
  @ApiPropertyOptional({
    description: 'Calendar year for the 12-month series. Default: the current year.',
    example: 2026,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;
}
