import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { saleInvoiceNo, SaleInvoicePdfService, type SaleInvoicePdfData } from './sale-invoice-pdf.service';

describe('saleInvoiceNo (Phase 2 Step 6)', () => {
  it('derives the invoice number from the sale number', () => {
    expect(saleInvoiceNo('SAL-2026-0001')).toBe('INV-SAL-2026-0001');
    expect(saleInvoiceNo('SAL-2027-0042')).toBe('INV-SAL-2027-0042');
  });
});

describe('SaleInvoicePdfService', () => {
  let service: SaleInvoicePdfService;

  const data: SaleInvoicePdfData = {
    schoolName: 'Qaid E Azam Model School',
    schoolAddress: 'Lahore, Pakistan',
    schoolPhone: '+92 300 1234567',
    schoolEmail: null,
    invoiceNo: 'INV-SAL-2026-0001',
    saleNo: 'SAL-2026-0001',
    saleDate: new Date('2026-12-08'),
    studentName: 'Bilal Ahmed',
    admissionNo: 'ADM-2026-0002',
    className: 'Class-1-A',
    lines: [
      { itemName: 'Maths Book', variantName: 'Standard', quantity: 2, unitPriceMinor: 1500, amountMinor: 3000 },
    ],
    totalMinor: 3000,
    billingType: 'DIRECT',
    paymentMethod: 'CASH',
    feeInvoiceNo: null,
    chargeStatus: null,
    status: 'COMPLETED',
    voidReason: null,
    voidedAt: null,
    issuedByName: 'Super Admin',
    currency: 'PKR',
    receiptFooter: null,
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SaleInvoicePdfService,
        { provide: ConfigService, useValue: { get: jest.fn().mockReturnValue('uploads') } },
        { provide: PrismaService, useValue: {} },
      ],
    }).compile();
    service = module.get<SaleInvoicePdfService>(SaleInvoicePdfService);
  });

  it('generates a real PDF for a direct sale', async () => {
    const buffer = await service.generate(data);
    expect(buffer.subarray(0, 5).toString()).toBe('%PDF-');
    expect(buffer.length).toBeGreaterThan(500);
  });

  it('generates a PDF for an invoiced sale and for a voided sale', async () => {
    const invoiced = await service.generate({
      ...data,
      billingType: 'INVOICE',
      paymentMethod: null,
      feeInvoiceNo: 'INV-2026-0007',
      chargeStatus: 'APPLIED',
    });
    expect(invoiced.subarray(0, 5).toString()).toBe('%PDF-');

    const voided = await service.generate({
      ...data,
      status: 'VOID',
      voidReason: 'Wrong size issued',
      voidedAt: new Date('2026-12-09'),
    });
    expect(voided.subarray(0, 5).toString()).toBe('%PDF-');
  });
});
