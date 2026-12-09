# Phase 2 — Step 6: Inventory sale invoice

Every inventory sale now has a standalone invoice: a PDF generated with
pdf-lib (the same approach as the fee receipts), stored as a `FileObject`,
downloadable from the sale detail page, and printable from the PDF. The
invoice number is derived from the sale number (`SAL-2026-0001` →
`INV-SAL-2026-0001`). Module 8 void/refund rules are unchanged — a void
still returns stock via a compensating movement and reverses the invoice
charge (or refuses when the fee invoice is already paid); the only change
is that the invoice PDF is regenerated so it shows the VOID marking.

## What was built

### Data model

- New `InventorySale.invoiceFileId` (nullable UUID, `SaleInvoice` relation to
  `FileObject`, `ON DELETE SET NULL`) — migration
  `20261209153000_phase2_sale_invoice`. Existing sales get NULL (no stored
  PDF); the download endpoint generates the invoice on demand and stores
  it, so every sale has an invoice without backfilling.

### Shared types

- `PublicInventorySale.invoiceNo` — derived, so the web can show it and
  name the downloaded file without a second call.

### API

- `apps/api/src/modules/inventory/sale-invoice-pdf.service.ts` —
  `SaleInvoicePdfService` (`generate` / `store` / `readFile`, mirroring
  `ReceiptPdfService`) and the pure `saleInvoiceNo()` helper. The PDF
  (A4) has the school header (name + address/phone/email from Settings),
  "INVOICE", invoice no., sale no., date, "Billed to" (student, admission
  no., class), an items table (item + variant, qty, unit price, amount —
  prices are the snapshots on the sale lines), the PKR total (via the
  shared `formatMoney` with the school currency), and a Billing section:
  DIRECT shows "Paid — <paymentMethod>", INVOICE shows "Charged to fee
  invoice <no>" (or "pending — attaches to the next invoice" when the
  charge has no invoice yet), plus the issuer and the school receipt
  footer. A VOID sale's PDF shows a red VOID heading with the void reason
  and date.
- `InventoryService`:
  - `toPublicSale` adds `invoiceNo`.
  - `createSale` generates + stores the invoice PDF after the sale commits
    (best-effort: a PDF failure is logged, never fails the sale — the
    download regenerates on demand).
  - `voidSale` regenerates the invoice after voiding, so the stored PDF
    shows VOID instead of the stale COMPLETED copy.
  - `downloadSaleInvoice(actor, saleId)` — same read rules as `getSale`
    (managers, or the student/parent the sale belongs to; 404 out of
    scope). Serves the stored PDF when present, otherwise generates +
    stores + serves it.
- `GET /inventory/sales/:id/invoice` — all roles, streams
  `application/pdf` as `INV-SAL-….pdf`.

### Web

- `apps/web/src/lib/api-client.ts`: `downloadSaleInvoice(id)` (blob
  download, like receipt downloads).
- Sale detail page: the header shows the invoice number, and a
  **Download invoice (PDF)** button downloads it (the PDF is the print
  artifact — it prints from any PDF viewer).

## Decisions (for Mohsin to confirm)

- The invoice is generated at sale time and stored; if the file is ever
  lost (e.g. Render free-tier redeploy wipes uploads), the download
  regenerates it from the sale data.
- A voided sale's invoice keeps the same invoice number and shows VOID —
  the invoice is never deleted, matching the never-delete rule for
  financial records.

## Verification

- Unit: `sale-invoice-pdf.service.spec.ts` (4 tests — invoice-number
  derivation, PDF generation for direct / invoiced / voided sales, all
  starting `%PDF-`). Full API unit suite: **332/332, 29 suites**.
- E2E (appended to `test/inventory.e2e-spec.ts`, 2 tests): the direct
  sale's `invoiceNo` is `INV-<saleNo>`; the invoice downloads as
  `application/pdf` with the right filename and `%PDF-` bytes; the owning
  student can download it, another family gets 404, a teacher 403,
  unknown sale 404, anonymous 401; after voiding, the invoice downloads
  again (regenerated). Inventory e2e: **16/16**.
- Typecheck clean (API + web), web `eslint` clean, `nest build` and
  `next build` pass.
- Boot smoke test (API from the repo root, the Render layout; web): created
  a live DIRECT sale `SAL-2026-0003` (total 1200 minor) → invoice
  `INV-SAL-2026-0003` downloaded 200, 1668 bytes, `application/pdf`,
  `%PDF-` header → voided (status VOID) → invoice downloaded again 200,
  1775 bytes; dashboard summary 200 with live numbers (12 students,
  3 teachers, fees collected 122500 / pending 97900); web `/inventory/sales`
  and `/login` 200.
