/**
 * Unit tests for the receipt PDF service (Module 4).
 *
 * pdf-lib is pure JavaScript with a CommonJS entry point, so the real
 * renderer runs here — this test verifies pdf-lib produces a genuine,
 * openable PDF. The download flow (including on-demand regeneration) is
 * covered by test/fees.e2e-spec.ts.
 */
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { ReceiptPdfService } from './receipt-pdf.service';

describe('ReceiptPdfService', () => {
  let service: ReceiptPdfService;
  let tmpDir: string;
  let prisma: { fileObject: { create: jest.Mock; findUnique: jest.Mock } };

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sms-receipts-'));
    prisma = { fileObject: { create: jest.fn(), findUnique: jest.fn() } };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReceiptPdfService,
        { provide: ConfigService, useValue: { get: jest.fn().mockReturnValue(tmpDir) } },
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = module.get<ReceiptPdfService>(ReceiptPdfService);
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('renders a real PDF (starts with %PDF, ends with %%EOF, non-trivial size)', async () => {
    const buffer = await service.generate({
      schoolName: '[School Name]',
      receiptNo: 'RCT-2026-0001',
      issuedAt: new Date('2026-12-02T10:00:00.000Z'),
      studentName: 'Ayesha Khan',
      admissionNo: 'ADM-2026-0001',
      className: 'Class-1 — A',
      invoiceNo: 'INV-2026-0001',
      periodLabel: '2026-12',
      items: [
        { description: 'Tuition', amountMinor: 12000 },
        { description: 'Discount — Merit scholarship', amountMinor: -2400 },
      ],
      invoiceTotalMinor: 9600,
      paymentAmountMinor: 6000,
      paymentMethod: 'CASH',
      paymentReference: null,
      paidAt: new Date('2026-12-02T10:00:00.000Z'),
      receivedByName: 'Super Admin',
      paidToDateMinor: 6000,
      outstandingMinor: 3600,
      currency: 'USD',
      receiptFooter: null,
      bankName: null,
      accountTitle: null,
      bankIban: null,
    });
    expect(buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(buffer.toString('ascii').trimEnd().endsWith('%%EOF')).toBe(true);
    expect(buffer.length).toBeGreaterThan(1000);
  });

  it('stores a PDF under receipts/ and reads it back', async () => {
    const pdf = Buffer.from('%PDF-1.4\n%fake receipt\n%%EOF');
    prisma.fileObject.create.mockResolvedValue({ id: 'file-1' });
    const fileId = await service.store('rct-1', 'RCT-2026-0001', pdf, 'admin-1');
    expect(fileId).toBe('file-1');
    expect(prisma.fileObject.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        storageKey: 'receipts/rct-1.pdf',
        originalName: 'RCT-2026-0001.pdf',
        mimeType: 'application/pdf',
        sizeBytes: pdf.length,
      }),
    });
    const back = await service.readFile('receipts/rct-1.pdf');
    expect(back).toEqual(pdf);
  });

  it('returns null when the stored file is missing on disk', async () => {
    await expect(service.readFile('receipts/NOPE.pdf')).resolves.toBeNull();
  });
});
