import { Injectable, Logger } from '@nestjs/common';
import { resolveUploadsDir } from '../../common/uploads-dir';
import { ConfigService } from '@nestjs/config';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { formatMoney } from '@sms/shared';
import { PrismaService } from '../../prisma/prisma.service';

export interface SaleInvoicePdfData {
  schoolName: string;
  schoolAddress: string | null;
  schoolPhone: string | null;
  schoolEmail: string | null;
  invoiceNo: string;
  saleNo: string;
  saleDate: Date;
  studentName: string;
  admissionNo: string;
  className: string | null;
  lines: { itemName: string; variantName: string; quantity: number; unitPriceMinor: number; amountMinor: number }[];
  totalMinor: number;
  billingType: 'DIRECT' | 'INVOICE';
  paymentMethod: string | null;
  feeInvoiceNo: string | null;
  chargeStatus: 'APPLIED' | 'PENDING' | 'REVERSED' | null;
  status: 'COMPLETED' | 'VOID';
  voidReason: string | null;
  voidedAt: Date | null;
  issuedByName: string | null;
  currency: string;
  receiptFooter: string | null;
}

/** Invoice number is derived from the sale number: SAL-2026-0001 → INV-SAL-2026-0001. */
export function saleInvoiceNo(saleNo: string): string {
  return saleNo.startsWith('SAL-') ? `INV-${saleNo}` : `INV-${saleNo}`;
}

/**
 * Inventory sale invoices (Phase 2 Step 6).
 *
 * One standalone invoice per sale, rendered with pdf-lib (same approach as
 * the fee receipts) and stored under UPLOADS_DIR/sale-invoices/ as a
 * FileObject linked from InventorySale.invoiceFileId. A VOID sale's invoice
 * is regenerated so it shows the VOID marking; the Module 8 void/refund
 * rules themselves are unchanged. If the stored file is missing, the
 * download path regenerates it on demand and stores it.
 */
@Injectable()
export class SaleInvoicePdfService {
  private readonly logger = new Logger(SaleInvoicePdfService.name);
  private readonly uploadsDir: string;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    this.uploadsDir = resolveUploadsDir(config.get<string>('UPLOADS_DIR', 'uploads'));
  }

  /** Render a sale invoice PDF and return it as a Buffer. */
  async generate(data: SaleInvoicePdfData): Promise<Buffer> {
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]); // A4
    const helvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const helveticaBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const helveticaOblique = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

    const money = (minor: number) => formatMoney(minor, data.currency);
    const fmtDate = (d: Date) =>
      new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).format(d);

    const margin = 56;
    const right = page.getWidth() - margin;
    let y = page.getHeight() - margin;

    const text = (
      str: string,
      opts: { size?: number; font?: PDFFont; color?: ReturnType<typeof rgb>; x?: number; maxWidth?: number } = {},
    ) => {
      const size = opts.size ?? 10;
      const font = opts.font ?? helvetica;
      page.drawText(str, {
        x: opts.x ?? margin,
        y: y - size,
        size,
        font,
        color: opts.color ?? rgb(0, 0, 0),
        maxWidth: opts.maxWidth,
      });
      y -= size + 4;
    };

    const textRight = (str: string, size = 10, font: PDFFont = helvetica) => {
      const width = font.widthOfTextAtSize(str, size);
      page.drawText(str, { x: right - width, y: y - size, size, font });
    };

    const line = () => {
      page.drawLine({
        start: { x: margin, y },
        end: { x: right, y },
        thickness: 0.5,
        color: rgb(0.6, 0.6, 0.6),
      });
      y -= 14;
    };

    const row = (label: string, value: string, bold = false) => {
      const font = bold ? helveticaBold : helvetica;
      const rowY = y;
      page.drawText(label, { x: margin, y: rowY - 10, size: 10, font });
      const width = font.widthOfTextAtSize(value, 10);
      page.drawText(value, { x: right - width, y: rowY - 10, size: 10, font });
      y -= 18;
    };

    // ── Header ──────────────────────────────────────────────────────────
    text(data.schoolName, { size: 20, font: helveticaBold });
    const contact = [data.schoolAddress, data.schoolPhone, data.schoolEmail].filter(Boolean).join(' · ');
    if (contact) text(contact, { size: 9, color: rgb(0.42, 0.45, 0.5) });
    y -= 4;
    text('INVOICE', { size: 13, font: helveticaBold });
    y -= 4;
    text(`Invoice No: ${data.invoiceNo}`);
    text(`Sale No: ${data.saleNo}`);
    text(`Date: ${fmtDate(data.saleDate)}`);
    if (data.status === 'VOID') {
      y -= 2;
      text('VOID', { size: 16, font: helveticaBold, color: rgb(0.8, 0.1, 0.1) });
      if (data.voidReason) text(`Void reason: ${data.voidReason}`);
      if (data.voidedAt) text(`Voided on: ${fmtDate(data.voidedAt)}`);
    }
    y -= 4;
    line();

    // ── Billed to ───────────────────────────────────────────────────────
    text('Billed to', { size: 11, font: helveticaBold });
    text(`${data.studentName}  (${data.admissionNo})`);
    if (data.className) text(`Class: ${data.className}`);
    y -= 8;

    // ── Line items ──────────────────────────────────────────────────────
    text('Items', { size: 11, font: helveticaBold });
    for (const item of data.lines) {
      const rowY = y;
      page.drawText(`${item.itemName} (${item.variantName})  × ${item.quantity}`, {
        x: margin,
        y: rowY - 10,
        size: 10,
        font: helvetica,
        maxWidth: right - margin - 200,
      });
      const unitWidth = helvetica.widthOfTextAtSize(money(item.unitPriceMinor), 10);
      page.drawText(money(item.unitPriceMinor), {
        x: right - 120 - unitWidth,
        y: rowY - 10,
        size: 10,
        font: helvetica,
      });
      textRight(money(item.amountMinor));
      y -= 18;
    }
    line();

    // ── Total ───────────────────────────────────────────────────────────
    row('Total', money(data.totalMinor), true);
    y -= 10;

    // ── Billing ─────────────────────────────────────────────────────────
    text('Billing', { size: 11, font: helveticaBold });
    if (data.billingType === 'DIRECT') {
      text(`Paid — ${data.paymentMethod ?? 'direct payment'}`);
    } else if (data.feeInvoiceNo) {
      text(`Charged to fee invoice ${data.feeInvoiceNo}`);
    } else {
      text('Charged to the student’s fee invoice — pending, attaches to the next invoice generated.');
    }
    if (data.issuedByName) text(`Issued by: ${data.issuedByName}`);
    y -= 16;

    // ── Footer ──────────────────────────────────────────────────────────
    const footer =
      data.receiptFooter ?? 'This is a computer-generated invoice and does not require a signature.';
    const footerWidth = helveticaOblique.widthOfTextAtSize(footer, 9);
    page.drawText(footer, {
      x: (page.getWidth() - footerWidth) / 2,
      y: y - 9,
      size: 9,
      font: helveticaOblique,
      color: rgb(0.42, 0.45, 0.5),
    });

    const bytes = await pdfDoc.save();
    return Buffer.from(bytes);
  }

  /**
   * Store a generated sale-invoice PDF under UPLOADS_DIR/sale-invoices/
   * and return the FileObject id. The storageKey uses the sale id (not
   * the invoice number) so two environments sharing one uploads directory
   * can never collide on a filename.
   */
  async store(saleId: string, invoiceNo: string, buffer: Buffer, actorId: string): Promise<string> {
    const dir = path.join(this.uploadsDir, 'sale-invoices');
    await fs.mkdir(dir, { recursive: true });
    const storageKey = `sale-invoices/${saleId}.pdf`;
    await fs.writeFile(path.join(this.uploadsDir, storageKey), buffer);
    const file = await this.prisma.fileObject.create({
      data: {
        storageKey,
        originalName: `${invoiceNo}.pdf`,
        mimeType: 'application/pdf',
        sizeBytes: buffer.length,
        uploadedById: actorId,
      },
    });
    return file.id;
  }

  /** Read a stored file back (null when the file is missing on disk). */
  async readFile(storageKey: string): Promise<Buffer | null> {
    try {
      return await fs.readFile(path.join(this.uploadsDir, storageKey));
    } catch (error) {
      this.logger.warn(`Sale invoice file missing on disk: ${storageKey} (${String(error)})`);
      return null;
    }
  }
}
