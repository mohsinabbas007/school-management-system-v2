-- Phase 2 Step 6: stored sale-invoice PDF for inventory sales.
-- Existing sales get NULL (no stored PDF); the download endpoint
-- generates the invoice on demand and stores it, so every sale has
-- an invoice without backfilling.
ALTER TABLE "inventory_sales" ADD COLUMN "invoiceFileId" UUID;
ALTER TABLE "inventory_sales" ADD CONSTRAINT "inventory_sales_invoiceFileId_fkey"
  FOREIGN KEY ("invoiceFileId") REFERENCES "file_objects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
