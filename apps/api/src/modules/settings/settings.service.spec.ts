/**
 * Unit tests for Phase 2 — Pakistan settings & school logo.
 *
 * The logo validation is pure (validateLogoFile) and tested directly;
 * getPublic is tested with a mocked Prisma layer (full flows against a
 * real database live in test/settings.e2e-spec.ts).
 */
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService, validateLogoFile } from './settings.service';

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
      address: null,
      phone: null,
      email: null,
    });
    const result = await service.getPublic();
    expect(result.hasLogo).toBe(false);
    expect(result.academicYearName).toBeNull();
  });
});
