/**
 * Unit tests for Phase 2 — Pakistan settings & school logo.
 *
 * The logo validation is pure (validateLogoFile) and tested directly;
 * getPublic is tested with a mocked Prisma layer (full flows against a
 * real database live in test/settings.e2e-spec.ts).
 *
 * Phase 3.1 — getLogo fallback: when the stored logo file is missing
 * (Render wipes the API disk on redeploy), a seeded logo is served
 * from the repo's seed asset instead of 404ing; a missing custom logo
 * still 404s. These tests use a real temp uploads dir and the real
 * seed asset in prisma/seed-assets/.
 */
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { isSeededLogoFile } from '../../common/seed-files';
import { SettingsService, readSeedLogoAsset, validateLogoFile } from './settings.service';

describe('validateLogoFile (Phase 2)', () => {
  it('accepts a JPG or PNG under 2 MB', () => {
    expect(() => validateLogoFile({ mimetype: 'image/png', size: 356_579 })).not.toThrow();
    expect(() => validateLogoFile({ mimetype: 'image/jpeg', size: 2 * 1024 * 1024 })).not.toThrow();
  });

  it('rejects a missing file', () => {
    expect(() => validateLogoFile(undefined)).toThrow(BadRequestException);
  });

  it('rejects files over 2 MB', () => {
    expect(() => validateLogoFile({ mimetype: 'image/png', size: 2 * 1024 * 1024 + 1 })).toThrow(
      'too large',
    );
  });

  it('rejects non-image files', () => {
    expect(() => validateLogoFile({ mimetype: 'application/pdf', size: 1000 })).toThrow(
      'JPG or PNG',
    );
    expect(() => validateLogoFile({ mimetype: 'image/gif', size: 1000 })).toThrow('JPG or PNG');
  });
});

describe('SettingsService.getPublic (Phase 2)', () => {
  function buildService(settingsRow: Record<string, unknown>) {
    const prisma = {
      schoolSettings: { findFirst: jest.fn().mockResolvedValue(settingsRow) },
      academicYear: { findUnique: jest.fn().mockResolvedValue({ name: '2026-27' }) },
    } as unknown as PrismaService;
    const audit = { write: jest.fn() } as unknown as AuditService;
    const config = { get: jest.fn().mockReturnValue('uploads') } as unknown as ConfigService;
    return new SettingsService(prisma, audit, config);
  }

  it('returns the Pakistan defaults with hasLogo true when a logo is set', async () => {
    const service = buildService({
      schoolName: 'Qaid E Azam Model School',
      currency: 'PKR',
      timezone: 'Asia/Karachi',
      dateFormat: 'DD/MM/YYYY',
      academicYearId: 'year-1',
      invoiceDueDays: 14,
      logoFileId: 'logo-1',
      logoData: null,
      updatedAt: new Date('2026-12-09T10:00:00.000Z'),
      address: 'Main Campus Road, Lahore',
      phone: '+92 300 000 0000',
      email: 'info@school.edu.pk',
    });
    await expect(service.getPublic()).resolves.toEqual({
      schoolName: 'Qaid E Azam Model School',
      currency: 'PKR',
      timezone: 'Asia/Karachi',
      dateFormat: 'DD/MM/YYYY',
      academicYearName: '2026-27',
      invoiceDueDays: 14,
      hasLogo: true,
      logoVersion: new Date('2026-12-09T10:00:00.000Z').getTime(),
      address: 'Main Campus Road, Lahore',
      phone: '+92 300 000 0000',
      email: 'info@school.edu.pk',
    });
  });

  it('returns hasLogo false when no logo is set', async () => {
    const service = buildService({
      schoolName: 'Qaid E Azam Model School',
      currency: 'PKR',
      timezone: 'Asia/Karachi',
      dateFormat: 'DD/MM/YYYY',
      academicYearId: null,
      invoiceDueDays: 14,
      logoFileId: null,
      logoData: null,
      updatedAt: new Date('2026-12-09T10:00:00.000Z'),
      address: null,
      phone: null,
      email: null,
    });
    const result = await service.getPublic();
    expect(result.hasLogo).toBe(false);
    expect(result.academicYearName).toBeNull();
    expect(result.logoVersion).toBe(new Date('2026-12-09T10:00:00.000Z').getTime());
  });

  it('Phase 5 — hasLogo is true when the logo lives only in the database (no FileObject)', async () => {
    const service = buildService({
      schoolName: 'Qaid E Azam Model School',
      currency: 'PKR',
      timezone: 'Asia/Karachi',
      dateFormat: 'DD/MM/YYYY',
      academicYearId: null,
      invoiceDueDays: 14,
      logoFileId: null,
      logoData: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
      updatedAt: new Date('2026-12-09T11:00:00.000Z'),
      address: null,
      phone: null,
      email: null,
    });
    const result = await service.getPublic();
    expect(result.hasLogo).toBe(true);
    expect(result.logoVersion).toBe(new Date('2026-12-09T11:00:00.000Z').getTime());
  });
});

describe('isSeededLogoFile (Phase 3.1)', () => {
  it('matches the seeded asset by originalName', () => {
    expect(
      isSeededLogoFile({
        originalName: 'qaid-e-azam-model-school-logo.png',
        storageKey: 'branding/abc123-logo.png',
      }),
    ).toBe(true);
  });

  it('matches by the -school-logo.png storageKey suffix even when the name differs', () => {
    expect(
      isSeededLogoFile({ originalName: 'renamed.png', storageKey: 'branding/abc123-school-logo.png' }),
    ).toBe(true);
  });

  it('does not match a custom-uploaded logo', () => {
    expect(
      isSeededLogoFile({ originalName: 'my-logo.png', storageKey: 'branding/abc123-my-logo.png' }),
    ).toBe(false);
  });
});

describe('SettingsService.getLogo fallback (Phase 3.1)', () => {
  const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sms-logo-test-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  function buildService(
    fileRow: Record<string, unknown>,
    settingsRow: Record<string, unknown> = { id: 'settings-1', logoFileId: 'logo-1' },
  ) {
    const prisma = {
      schoolSettings: {
        findFirst: jest.fn().mockResolvedValue(settingsRow),
      },
      fileObject: { findUnique: jest.fn().mockResolvedValue(fileRow) },
    } as unknown as PrismaService;
    const audit = { write: jest.fn() } as unknown as AuditService;
    const config = { get: jest.fn().mockReturnValue(tmpDir) } as unknown as ConfigService;
    return new SettingsService(prisma, audit, config);
  }

  it('(a) serves the stored file when it is present on disk', async () => {
    const stored = Buffer.from('stored-logo-bytes');
    await fs.mkdir(path.join(tmpDir, 'branding'), { recursive: true });
    await fs.writeFile(path.join(tmpDir, 'branding', 'abc-school-logo.png'), stored);
    const service = buildService({
      id: 'logo-1',
      storageKey: 'branding/abc-school-logo.png',
      originalName: 'qaid-e-azam-model-school-logo.png',
      mimeType: 'image/png',
      sizeBytes: stored.length,
    });
    const result = await service.getLogo();
    expect(result.filePath).toBe(path.join(tmpDir, 'branding', 'abc-school-logo.png'));
    expect(result.sizeBytes).toBe(stored.length);
    expect(result.mimeType).toBe('image/png');
    await expect(fs.readFile(result.filePath)).resolves.toEqual(stored);
  });

  it('(b) serves the seed asset when the seeded logo file is missing', async () => {
    const service = buildService({
      id: 'logo-1',
      storageKey: 'branding/abc123-school-logo.png',
      originalName: 'qaid-e-azam-model-school-logo.png',
      mimeType: 'image/png',
      sizeBytes: 356579,
    });
    const result = await service.getLogo();
    expect(result.mimeType).toBe('image/png');
    expect(result.sizeBytes).toBe(356579);
    const bytes = await fs.readFile(result.filePath);
    expect(bytes.subarray(0, 8)).toEqual(PNG_MAGIC);
    expect(bytes.length).toBe(356579);
  });

  it('(c) still 404s when a custom-uploaded logo file is missing', async () => {
    const service = buildService({
      id: 'logo-1',
      storageKey: 'branding/abc123-my-logo.png',
      originalName: 'my-logo.png',
      mimeType: 'image/png',
      sizeBytes: 1234,
    });
    await expect(service.getLogo()).rejects.toThrow(NotFoundException);
    await expect(service.getLogo()).rejects.toThrow('The stored logo file is missing');
  });

  it('(d) serves the seed asset when the storageKey ends with -school-logo.png even if originalName differs', async () => {
    const service = buildService({
      id: 'logo-1',
      storageKey: 'branding/abc123-school-logo.png',
      originalName: 'renamed.png',
      mimeType: 'image/png',
      sizeBytes: 356579,
    });
    const result = await service.getLogo();
    expect(result.fileName).toBe('renamed.png');
    const bytes = await fs.readFile(result.filePath);
    expect(bytes.subarray(0, 8)).toEqual(PNG_MAGIC);
    expect(bytes.length).toBe(356579);
  });

  it('readSeedLogoAsset finds the repo asset from the source tree', async () => {
    const asset = await readSeedLogoAsset();
    expect(asset).not.toBeNull();
    expect(asset!.bytes.subarray(0, 8)).toEqual(PNG_MAGIC);
    expect(asset!.bytes.length).toBe(356579);
  });

  it('(e) Phase 4 — serves the database copy when the stored file is missing', async () => {
    const dbBytes = Buffer.from('database-logo-bytes');
    const service = buildService(
      {
        id: 'logo-1',
        storageKey: 'branding/abc123-my-logo.png',
        originalName: 'my-logo.png',
        mimeType: 'image/png',
        sizeBytes: 1234,
      },
      { id: 'settings-1', logoFileId: 'logo-1', logoData: dbBytes, logoMimeType: 'image/png' },
    );
    const result = await service.getLogo();
    expect(result.bytes).toEqual(dbBytes);
    expect(result.mimeType).toBe('image/png');
    expect(result.sizeBytes).toBe(dbBytes.length);
  });

  it('(f) Phase 4 — the database copy wins over the disk file', async () => {
    const dbBytes = Buffer.from('database-logo-bytes');
    const diskBytes = Buffer.from('older-disk-bytes');
    await fs.mkdir(path.join(tmpDir, 'branding'), { recursive: true });
    await fs.writeFile(path.join(tmpDir, 'branding', 'abc123-my-logo.png'), diskBytes);
    const service = buildService(
      {
        id: 'logo-1',
        storageKey: 'branding/abc123-my-logo.png',
        originalName: 'my-logo.png',
        mimeType: 'image/png',
        sizeBytes: diskBytes.length,
      },
      { id: 'settings-1', logoFileId: 'logo-1', logoData: dbBytes, logoMimeType: 'image/png' },
    );
    const result = await service.getLogo();
    expect(result.bytes).toEqual(dbBytes);
  });
});
