import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { resolveUploadsDir } from '../../common/uploads-dir';
import {
  SEEDED_LOGO_ASSET_NAME,
  isSeededLogoFile,
} from '../../common/seed-files';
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
  /**
   * Phase 5 — server-side logo version (the settings row's updatedAt).
   * The web appends it to the logo URL, so the URL changes exactly when
   * the logo changes: a browser that cached a 404 for the old URL can
   * never keep showing it, and a fresh logo is never served stale.
   * The old local-only counter started at 0 on every page load, so a
   * cached 404 for `?v=0` survived reloads — that is why Mohsin's
   * Settings preview stayed broken even after the logo served 200.
   */
  logoVersion: number;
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
  /** Phase 7 — bank details printed on fee receipts (empty by default). */
  bankName?: string | null;
  accountTitle?: string | null;
  bankIban?: string | null;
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

/**
 * Phase 3.1 — read the seeded school-logo asset from the repo.
 *
 * The asset lives in `prisma/seed-assets/` and ships in the deployed
 * repo, so it survives the ephemeral-disk wipe that deletes uploaded
 * files on Render. Candidates cover both run shapes: the compiled API
 * (`apps/api/dist/modules/settings/`, four levels below the repo root)
 * and the source tree (`apps/api/src/modules/settings/`, also four
 * levels below the repo root), plus cwd-based candidates for when the
 * process starts from the repo root (Render) or from `apps/api`
 * (local dev / tests). Returns null when the asset cannot be found —
 * never throws, so a missing asset degrades to the same 404 as before.
 */
export async function readSeedLogoAsset(): Promise<{ filePath: string; bytes: Buffer } | null> {
  const candidates = [
    path.resolve(__dirname, '..', '..', '..', '..', 'prisma', 'seed-assets', SEEDED_LOGO_ASSET_NAME),
    path.join(process.cwd(), 'prisma', 'seed-assets', SEEDED_LOGO_ASSET_NAME),
    path.join(process.cwd(), '..', 'prisma', 'seed-assets', SEEDED_LOGO_ASSET_NAME),
    path.join(process.cwd(), '..', '..', 'prisma', 'seed-assets', SEEDED_LOGO_ASSET_NAME),
  ];
  for (const candidate of candidates) {
    try {
      const bytes = await fs.readFile(candidate);
      return { filePath: candidate, bytes };
    } catch {
      // try the next candidate
    }
  }
  return null;
}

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

/**
 * The logo bytes never leave the server through the settings JSON API —
 * the row is served as JSON and a 2 MB Buffer would serialize huge.
 * The logo is served separately via GET /settings/logo.
 */
function stripLogoData<T extends { logoData: unknown }>(row: T): Omit<T, 'logoData'> {
  const { logoData: _logoData, ...rest } = row;
  void _logoData;
  return rest;
}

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
      // Phase 5 — the logo can live in the database with no FileObject
      // (seed heal backfill), so either source counts as "has a logo".
      hasLogo: settings.logoFileId !== null || settings.logoData !== null,
      logoVersion: settings.updatedAt.getTime(),
      address: settings.address,
      phone: settings.phone,
      email: settings.email,
    };
  }

  async getFull() {
    return stripLogoData(await this.requireSettings());
  }

  async update(actorId: string, input: UpdateSettingsInput) {
    const settings = await this.requireSettings();
    const updated = await this.prisma.schoolSettings.update({
      where: { id: settings.id },
      data: { ...input, updatedById: actorId },
    });
    return stripLogoData(updated);
  }

  /**
   * The stored logo for the public GET /settings/logo route.
   *
   * Phase 4 — priority order: (1) the logo bytes stored in the database
   * (they survive Render's ephemeral-disk wipe, which is why a
   * custom-uploaded logo used to disappear on every restart); (2) the
   * FileObject on disk; (3) the seeded-asset fallback for the seeded
   * logo (Phase 3.1); otherwise 404.
   */
  async getLogo(): Promise<DownloadableFile> {
    const settings = await this.requireSettings();
    if (settings.logoData && settings.logoMimeType) {
      let fileName = 'school-logo';
      if (settings.logoFileId) {
        const file = await this.prisma.fileObject.findUnique({ where: { id: settings.logoFileId } });
        if (file) fileName = file.originalName;
      }
      return {
        filePath: '',
        bytes: Buffer.from(settings.logoData),
        fileName,
        mimeType: settings.logoMimeType,
        sizeBytes: settings.logoData.length,
      };
    }
    if (!settings.logoFileId) throw new NotFoundException('No school logo has been uploaded');
    const file = await this.prisma.fileObject.findUnique({ where: { id: settings.logoFileId } });
    if (!file) throw new NotFoundException('No school logo has been uploaded');
    const filePath = path.join(this.uploadsDir, file.storageKey);
    const storedExists = await fs
      .access(filePath)
      .then(() => true)
      .catch(() => false);
    if (storedExists) {
      return { filePath, fileName: file.originalName, mimeType: file.mimeType, sizeBytes: file.sizeBytes };
    }
    // Phase 3.1 — the stored file is gone (Render wipes the API disk on
    // every redeploy while the database survives). When the record is
    // the seeded school logo, serve the seed asset from the repo instead
    // of 404ing: the asset ships with the deploy, so the logo works
    // regardless of whether the seed heal restored the file. A missing
    // custom-uploaded logo keeps the 404 — the web falls back to the
    // GraduationCap icon — and a missing asset degrades to the 404 too.
    if (isSeededLogoFile(file)) {
      const asset = await readSeedLogoAsset();
      if (asset) {
        return {
          filePath: asset.filePath,
          fileName: file.originalName,
          mimeType: 'image/png',
          sizeBytes: asset.bytes.length,
        };
      }
    }
    throw new NotFoundException('The stored logo file is missing');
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
        // Phase 4 — the bytes also go in the database, so the logo
        // survives the ephemeral-disk wipe on Render restarts. The disk
        // copy and FileObject stay as a lower-priority fallback.
        await tx.schoolSettings.update({
          where: { id: settings.id },
          data: { logoFileId: fileObject.id, logoData: Buffer.from(file.buffer), logoMimeType: file.mimetype, updatedById: actorId },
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
    if (!settings.logoFileId && !settings.logoData) throw new NotFoundException('No school logo has been uploaded');
    await this.prisma.schoolSettings.update({
      where: { id: settings.id },
      data: { logoFileId: null, logoData: null, logoMimeType: null, updatedById: actorId },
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
