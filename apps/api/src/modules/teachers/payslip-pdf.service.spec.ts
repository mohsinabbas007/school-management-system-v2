/**
 * Unit tests for the payslip PDF service (Module 6).
 *
 * pdf-lib is pure JavaScript with a CommonJS entry point, so the real
 * renderer runs here — this test verifies pdf-lib produces a genuine,
 * openable PDF. The download flow (including on-demand regeneration) is
 * covered by test/teachers.e2e-spec.ts.
 */
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { PayslipPdfService } from './payslip-pdf.service';

describe('PayslipPdfService', () => {
  let service: PayslipPdfService;
  let tmpDir: string;
  let prisma: { fileObject: { create: jest.Mock; findUnique: jest.Mock } };

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sms-payslips-'));
    prisma = { fileObject: { create: jest.fn(), findUnique: jest.fn() } };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PayslipPdfService,
        { provide: ConfigService, useValue: { get: jest.fn().mockReturnValue(tmpDir) } },
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = module.get<PayslipPdfService>(PayslipPdfService);
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('renders a real PDF (starts with %PDF, ends with %%EOF, non-trivial size)', async () => {
    const buffer = await service.generate({
      schoolName: '[School Name]',
      slipNo: 'SLP-2026-0001',
      month: 11,
      year: 2026,
      teacherName: 'Fatima Teacher',
      employeeNo: 'EMP-0001',
      designation: 'Senior Teacher',
      baseMinor: 180000,
      allowances: [
        { name: 'HRA', amountMinor: 36000 },
        { name: 'Transport', amountMinor: 10000 },
      ],
      deductions: [
        { name: 'Tax', amountMinor: 9000 },
        { name: 'Pension', amountMinor: 5400 },
      ],
      grossMinor: 226000,
      deductionsMinor: 14400,
      advanceRecoveredMinor: 10000,
      netMinor: 201600,
      paidMinor: 201600,
      outstandingMinor: 0,
      status: 'PAID',
      paidAt: new Date('2026-11-30T10:00:00.000Z'),
      currency: 'USD',
      receiptFooter: null,
    });
    expect(buffer.toString('latin1', 0, 5)).toBe('%PDF-');
    expect(buffer.toString('latin1').trimEnd().endsWith('%%EOF')).toBe(true);
    expect(buffer.length).toBeGreaterThan(1000);
  });

  it('stores and reads a PDF back', async () => {
    const fileId = 'file-1';
    prisma.fileObject.create.mockResolvedValue({ id: fileId });
    const buffer = Buffer.from('%PDF-fake-content');
    const storedId = await service.store('payslip-1', 'SLP-2026-0001', buffer, 'actor-1');
    expect(storedId).toBe(fileId);
    expect(prisma.fileObject.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        storageKey: 'payslips/payslip-1.pdf',
        originalName: 'SLP-2026-0001.pdf',
        mimeType: 'application/pdf',
        sizeBytes: buffer.length,
        uploadedById: 'actor-1',
      }),
    });
    const readBack = await service.readFile('payslips/payslip-1.pdf');
    expect(readBack).toEqual(buffer);
  });

  it('returns null when the stored file is missing', async () => {
    await expect(service.readFile('payslips/does-not-exist.pdf')).resolves.toBeNull();
  });
});
