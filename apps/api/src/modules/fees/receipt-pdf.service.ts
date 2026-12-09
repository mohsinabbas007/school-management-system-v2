import { Injectable, Logger } from '@nestjs/common';
import { resolveUploadsDir } from '../../common/uploads-dir';
import { ConfigService } from '@nestjs/config';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { formatMoney } from '@sms/shared';
import { PrismaService } from '../../prisma/prisma.service';

export interface ReceiptPdfData {
  schoolName: string;
  receiptNo: string;
  issuedAt: Date;
  studentName: string;
  admissionNo: string;
  className: string;
  invoiceNo: string;
  periodLabel: string;
  items: { description: string; amountMinor: number }[];
  invoiceTotalMinor: number;
  paymentAmountMinor: number;
  paymentMethod: string;
  paymentReference: string | null;
  paidAt: Date;
  receivedByName: string | null;
  /** Total paid on the invoice including this payment. */
  paidToDateMinor: number;
  outstandingMinor: number;
  currency: string;
  receiptFooter: string | null;
  /** Phase 7 — bank details printed on the receipt when set in Settings. */
  bankName: string | null;
  accountTitle: string | null;
  bankIban: string | null;
}

/**
 * Receipt PDFs (Module 4).
 *
 * A receipt PDF is rendered with pdf-lib (pure JavaScript, no native or
 * ESM-only dependencies — it loads under jest as well as in production)
 * when a payment is recorded, and stored under UPLOADS_DIR/receipts/ as
 * a FileObject. If the stored file is missing (seed data), the download
 * path regenerates it on demand and stores it, so a receipt always has
 * a real PDF behind it.
 */
@Injectable()
export class ReceiptPdfService {
  private readonly logger = new Logger(ReceiptPdfService.name);
  private readonly uploadsDir: string;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    this.uploadsDir = resolveUploadsDir(config.get<string>('UPLOADS_DIR', 'uploads'));
  }

  /** Render a receipt PDF and return it as a Buffer. */
  async generate(data: ReceiptPdfData): Promise<Buffer> {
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
    y -= 4;
    text('FEE RECEIPT', { size: 13, font: helveticaBold });
    y -= 4;
    text(`Receipt No: ${data.receiptNo}`);
    text(`Issued: ${fmtDate(data.issuedAt)}`);
    y -= 4;
    line();

    // ── Student / invoice ───────────────────────────────────────────────
    text('Received from', { size: 11, font: helveticaBold });
    text(`${data.studentName}  (${data.admissionNo})`);
    text(`Class: ${data.className}`);
    text(`Invoice: ${data.invoiceNo}  (${data.periodLabel})`);
    y -= 8;

    // ── Line items ──────────────────────────────────────────────────────
    text('Invoice details', { size: 11, font: helveticaBold });
    for (const item of data.items) {
      const rowY = y;
      page.drawText(item.description, { x: margin, y: rowY - 10, size: 10, font: helvetica, maxWidth: right - margin - 120 });
      textRight(money(item.amountMinor));
      y -= 18;
    }
    line();

    // ── Totals ──────────────────────────────────────────────────────────
    row('Invoice total', money(data.invoiceTotalMinor));
    row('Paid to date (including this payment)', money(data.paidToDateMinor));
    row('Outstanding balance', money(data.outstandingMinor), true);
    y -= 10;

    // ── This payment ────────────────────────────────────────────────────
    text('This payment', { size: 11, font: helveticaBold });
    text(`Amount: ${money(data.paymentAmountMinor)}`);
    text(`Method: ${data.paymentMethod}`);
    if (data.paymentReference) text(`Reference: ${data.paymentReference}`);
    text(`Paid on: ${fmtDate(data.paidAt)}`);
    if (data.receivedByName) text(`Received by: ${data.receivedByName}`);
    y -= 16;

    // ── Bank details (Phase 7) ──────────────────────────────────────────
    // Only when the school set them in Settings — never invent an IBAN.
    if (data.bankIban) {
      text('Bank details', { size: 11, font: helveticaBold });
      if (data.bankName) text(`Bank: ${data.bankName}`);
      if (data.accountTitle) text(`Account title: ${data.accountTitle}`);
      text(`Bank IBAN: ${data.bankIban}`);
      y -= 16;
    }

    // ── Footer ──────────────────────────────────────────────────────────
    const footer =
      data.receiptFooter ?? 'This is a computer-generated receipt and does not require a signature.';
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
   * Store a generated receipt PDF under UPLOADS_DIR/receipts/ and return
   * the FileObject id. The storageKey uses the receipt id (not the
   * receipt number) so two environments sharing one uploads directory
   * can never collide on a filename.
   */
  async store(receiptId: string, receiptNo: string, buffer: Buffer, actorId: string): Promise<string> {
    const dir = path.join(this.uploadsDir, 'receipts');
    await fs.mkdir(dir, { recursive: true });
    const storageKey = `receipts/${receiptId}.pdf`;
    await fs.writeFile(path.join(this.uploadsDir, storageKey), buffer);
    const file = await this.prisma.fileObject.create({
      data: {
        storageKey,
        originalName: `${receiptNo}.pdf`,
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
      this.logger.warn(`Receipt file missing on disk: ${storageKey} (${String(error)})`);
      return null;
    }
  }
}
