import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { resolveUploadsDir } from '../../common/uploads-dir';
import { ConfigService } from '@nestjs/config';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { DownloadableFile } from '../students/documents.service';

export interface PublicSettings {
  schoolName: string;
  currency: string;
  dateFormat: string;
  timezone: string;
  academicYearName: string | null;
  invoiceDueDays: number;
  /** True when a school logo has been uploaded (served at GET /settings/logo). */
  hasLogo: boolean;
  address: string | null;
  phone: string | null;
  email: string | null;
}

export interface UpdateSettingsInput {
  schoolName?: string;
  currency?: string;
  dateFormat?: string;
  timezone?: string;
  receiptFooter?: string | null;
  invoiceDueDays?: number;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
}

/**
 * School logo rules (Phase 2): JPG/PNG only, max 2 MB. The logo is public
 * branding, so GET /settings/logo needs no login; uploads and removal are
 * Super Admin / Admin only. Replacing a logo unlinks the old FileObject
 * (the file itself is kept on record, like expense-receipt removal).
 */
export const ALLOWED_LOGO_MIME_TYPES: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
};
export const MAX_LOGO_BYTES = 2 * 1024 * 1024;

/** Pure validation for the logo upload — unit-tested without HTTP. */
export function validateLogoFile(file: { mimetype: string; size: number } | undefined): void {
  if (!file) throw new BadRequestException('No file was uploaded');
  if (file.size > MAX_LOGO_BYTES) {
    throw new BadRequestException('Logo is too large (max 2 MB)');
  }
  if (!ALLOWED_LOGO_MIME_TYPES[file.mimetype]) {
    throw new BadRequestException('Logo must be a JPG or PNG image');
  }
}

/**
 * SchoolSettings is a single row. Branding, currency, date format and
 * timezone are configuration read from this row — never hard-coded.
 * The school name stays "Qaid E Azam Model School" (Phase 2 seed default)
 * until an admin sets it here.
 */
@Injectable()
export class SettingsService {
  private readonly uploadsDir: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    config: ConfigService,
  ) {
    this.uploadsDir = resolveUploadsDir(config.get<string>('UPLOADS_DIR', 'uploads'));
  }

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
      hasLogo: settings.logoFileId !== null,
      address: settings.address,
      phone: settings.phone,
      email: settings.email,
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

  /** The stored logo file for the public GET /settings/logo route. */
  async getLogo(): Promise<DownloadableFile> {
    const settings = await this.requireSettings();
    if (!settings.logoFileId) throw new NotFoundException('No school logo has been uploaded');
    const file = await this.prisma.fileObject.findUnique({ where: { id: settings.logoFileId } });
    if (!file) throw new NotFoundException('No school logo has been uploaded');
    const filePath = path.join(this.uploadsDir, file.storageKey);
    await fs.access(filePath).catch(() => {
      throw new NotFoundException('The stored logo file is missing');
    });
    return { filePath, fileName: file.originalName, mimeType: file.mimeType, sizeBytes: file.sizeBytes };
  }

  async uploadLogo(
    actorId: string,
    file: Express.Multer.File,
  ): Promise<{ hasLogo: boolean; fileName: string }> {
    validateLogoFile(file);
    const settings = await this.requireSettings();
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storageKey = `branding/${randomUUID()}-${safeName}`;
    const filePath = path.join(this.uploadsDir, storageKey);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, file.buffer);
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const fileObject = await tx.fileObject.create({
          data: {
            storageKey,
            originalName: file.originalname,
            mimeType: file.mimetype,
            sizeBytes: file.size,
            uploadedById: actorId,
          },
        });
        await tx.schoolSettings.update({
          where: { id: settings.id },
          data: { logoFileId: fileObject.id, updatedById: actorId },
        });
        return fileObject;
      });
      await this.audit.write({
        actorId,
        action: 'LOGO_UPLOADED',
        entityType: 'SchoolSettings',
        entityId: settings.id,
        after: { fileName: file.originalname, sizeBytes: file.size },
      });
      return { hasLogo: true, fileName: created.originalName };
    } catch (err) {
      await fs.unlink(filePath).catch(() => undefined);
      throw err;
    }
  }

  async deleteLogo(actorId: string): Promise<void> {
    const settings = await this.requireSettings();
    if (!settings.logoFileId) throw new NotFoundException('No school logo has been uploaded');
    await this.prisma.schoolSettings.update({
      where: { id: settings.id },
      data: { logoFileId: null, updatedById: actorId },
    });
    await this.audit.write({
      actorId,
      action: 'LOGO_REMOVED',
      entityType: 'SchoolSettings',
      entityId: settings.id,
    });
  }

  private async requireSettings() {
    const settings = await this.prisma.schoolSettings.findFirst();
    if (!settings) throw new NotFoundException('School settings have not been seeded');
    return settings;
  }
}
