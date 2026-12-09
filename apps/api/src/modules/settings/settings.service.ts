import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

export interface PublicSettings {
  schoolName: string;
  currency: string;
  dateFormat: string;
  timezone: string;
  academicYearName: string | null;
  invoiceDueDays: number;
}

export interface UpdateSettingsInput {
  schoolName?: string;
  currency?: string;
  dateFormat?: string;
  timezone?: string;
  receiptFooter?: string | null;
  invoiceDueDays?: number;
}

/**
 * SchoolSettings is a single row. Branding, currency, date format and
 * timezone are configuration read from this row — never hard-coded.
 * The school name stays "[School Name]" until an admin sets it here.
 */
@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async getPublic(): Promise<PublicSettings> {
    const settings = await this.requireSettings();
    const year = settings.academicYearId
      ? await this.prisma.academicYear.findUnique({ where: { id: settings.academicYearId } })
      : null;
    return {
      schoolName: settings.schoolName,
      currency: settings.currency,
      dateFormat: settings.dateFormat,
      timezone: settings.timezone,
      academicYearName: year?.name ?? null,
      invoiceDueDays: settings.invoiceDueDays,
    };
  }

  async getFull() {
    return this.requireSettings();
  }

  async update(actorId: string, input: UpdateSettingsInput) {
    const settings = await this.requireSettings();
    const updated = await this.prisma.schoolSettings.update({
      where: { id: settings.id },
      data: { ...input, updatedById: actorId },
    });
    return updated;
  }

  private async requireSettings() {
    const settings = await this.prisma.schoolSettings.findFirst();
    if (!settings) throw new NotFoundException('School settings have not been seeded');
    return settings;
  }
}
