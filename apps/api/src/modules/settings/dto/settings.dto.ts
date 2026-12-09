import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';

export class UpdateSettingsDto {
  @ApiPropertyOptional({ example: 'Qaid E Azam Model School' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  schoolName?: string;

  @ApiPropertyOptional({ example: 'PKR' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/, { message: 'Currency must be a 3-letter ISO code' })
  currency?: string;

  @ApiPropertyOptional({ example: 'DD/MM/YYYY' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  dateFormat?: string;

  @ApiPropertyOptional({ example: 'Asia/Karachi' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  timezone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  receiptFooter?: string | null;

  @ApiPropertyOptional({ example: 14 })
  @IsOptional()
  @IsInt()
  @Min(0)
  invoiceDueDays?: number;

  @ApiPropertyOptional({ example: 'Main Campus Road, Lahore' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string | null;

  @ApiPropertyOptional({ example: '+92 300 000 0000' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  phone?: string | null;

  @ApiPropertyOptional({ example: 'info@school.edu.pk' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  email?: string | null;

  @ApiPropertyOptional({
    description: 'Phase 7 — bank details printed on fee receipts. Empty by default; never invent an IBAN.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  bankName?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  accountTitle?: string | null;

  @ApiPropertyOptional({ description: 'Bank IBAN printed on fee receipts, e.g. PK00XXXX0000000000000000' })
  @IsOptional()
  @IsString()
  @MaxLength(34)
  bankIban?: string | null;
}

export class PublicSettingsDto {
  @ApiProperty()
  schoolName!: string;

  @ApiProperty()
  currency!: string;

  @ApiProperty()
  dateFormat!: string;

  @ApiProperty()
  timezone!: string;

  @ApiProperty({ nullable: true })
  academicYearName!: string | null;

  @ApiProperty()
  invoiceDueDays!: number;

  @ApiProperty({ description: 'True when a school logo is uploaded (GET /settings/logo)' })
  hasLogo!: boolean;

  @ApiProperty({
    description:
      'Server-side logo version (settings updatedAt, ms). The web appends it to the logo URL so a cached 404 is never reused after the logo changes.',
  })
  logoVersion!: number;

  @ApiProperty({ nullable: true })
  address!: string | null;

  @ApiProperty({ nullable: true })
  phone!: string | null;

  @ApiProperty({ nullable: true })
  email!: string | null;
}
