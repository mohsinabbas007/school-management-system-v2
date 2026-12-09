-- CreateEnum
CREATE TYPE "InventoryItemType" AS ENUM ('BOOK', 'UNIFORM', 'OTHER');

-- CreateEnum
CREATE TYPE "StockMovementType" AS ENUM ('PURCHASE', 'SALE', 'ISSUE', 'RETURN', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "PurchaseStatus" AS ENUM ('PENDING', 'RECEIVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "InventoryBillingType" AS ENUM ('DIRECT', 'INVOICE');

-- CreateEnum
CREATE TYPE "InventorySaleStatus" AS ENUM ('COMPLETED', 'VOID');

-- CreateEnum
CREATE TYPE "InventoryChargeStatus" AS ENUM ('PENDING', 'APPLIED', 'REVERSED');

-- CreateTable
CREATE TABLE "inventory_items" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "type" "InventoryItemType" NOT NULL,
    "category" TEXT,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" UUID,

    CONSTRAINT "inventory_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_item_variants" (
    "id" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "unitPriceMinor" INTEGER NOT NULL,
    "lowStockThreshold" INTEGER NOT NULL DEFAULT 0,
    "lastUnitCostMinor" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" UUID,

    CONSTRAINT "inventory_item_variants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_movements" (
    "id" UUID NOT NULL,
    "variantId" UUID NOT NULL,
    "type" "StockMovementType" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitCostMinor" INTEGER NOT NULL DEFAULT 0,
    "studentId" UUID,
    "saleId" UUID,
    "purchaseId" UUID,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_purchases" (
    "id" UUID NOT NULL,
    "purchaseNo" TEXT NOT NULL,
    "vendorId" UUID NOT NULL,
    "purchaseDate" DATE NOT NULL,
    "status" "PurchaseStatus" NOT NULL DEFAULT 'PENDING',
    "reference" TEXT,
    "notes" TEXT,
    "totalMinor" INTEGER NOT NULL,
    "receivedAt" TIMESTAMP(3),
    "receivedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" UUID,

    CONSTRAINT "inventory_purchases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_purchase_lines" (
    "id" UUID NOT NULL,
    "purchaseId" UUID NOT NULL,
    "variantId" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitCostMinor" INTEGER NOT NULL,
    "amountMinor" INTEGER NOT NULL,

    CONSTRAINT "inventory_purchase_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_sales" (
    "id" UUID NOT NULL,
    "saleNo" TEXT NOT NULL,
    "studentId" UUID NOT NULL,
    "enrollmentId" UUID NOT NULL,
    "academicYearId" UUID NOT NULL,
    "saleDate" DATE NOT NULL,
    "billingType" "InventoryBillingType" NOT NULL,
    "paymentMethod" "PaymentMethod",
    "status" "InventorySaleStatus" NOT NULL DEFAULT 'COMPLETED',
    "totalMinor" INTEGER NOT NULL,
    "voidReason" TEXT,
    "voidedAt" TIMESTAMP(3),
    "issuedById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" UUID,

    CONSTRAINT "inventory_sales_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_sale_lines" (
    "id" UUID NOT NULL,
    "saleId" UUID NOT NULL,
    "variantId" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPriceMinor" INTEGER NOT NULL,
    "amountMinor" INTEGER NOT NULL,

    CONSTRAINT "inventory_sale_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_charges" (
    "id" UUID NOT NULL,
    "saleId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "enrollmentId" UUID NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "status" "InventoryChargeStatus" NOT NULL DEFAULT 'PENDING',
    "invoiceId" UUID,
    "invoiceItemId" UUID,
    "appliedAt" TIMESTAMP(3),
    "reversedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inventory_charges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inventory_items_type_isActive_idx" ON "inventory_items"("type", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_item_variants_sku_key" ON "inventory_item_variants"("sku");

-- CreateIndex
CREATE INDEX "inventory_item_variants_itemId_idx" ON "inventory_item_variants"("itemId");

-- CreateIndex
CREATE INDEX "stock_movements_variantId_createdAt_idx" ON "stock_movements"("variantId", "createdAt");

-- CreateIndex
CREATE INDEX "stock_movements_studentId_createdAt_idx" ON "stock_movements"("studentId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_purchases_purchaseNo_key" ON "inventory_purchases"("purchaseNo");

-- CreateIndex
CREATE INDEX "inventory_purchases_vendorId_purchaseDate_idx" ON "inventory_purchases"("vendorId", "purchaseDate");

-- CreateIndex
CREATE INDEX "inventory_purchases_status_purchaseDate_idx" ON "inventory_purchases"("status", "purchaseDate");

-- CreateIndex
CREATE INDEX "inventory_purchase_lines_purchaseId_idx" ON "inventory_purchase_lines"("purchaseId");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_sales_saleNo_key" ON "inventory_sales"("saleNo");

-- CreateIndex
CREATE INDEX "inventory_sales_studentId_saleDate_idx" ON "inventory_sales"("studentId", "saleDate");

-- CreateIndex
CREATE INDEX "inventory_sales_enrollmentId_saleDate_idx" ON "inventory_sales"("enrollmentId", "saleDate");

-- CreateIndex
CREATE INDEX "inventory_sales_status_saleDate_idx" ON "inventory_sales"("status", "saleDate");

-- CreateIndex
CREATE INDEX "inventory_sale_lines_saleId_idx" ON "inventory_sale_lines"("saleId");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_charges_saleId_key" ON "inventory_charges"("saleId");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_charges_invoiceItemId_key" ON "inventory_charges"("invoiceItemId");

-- CreateIndex
CREATE INDEX "inventory_charges_enrollmentId_status_idx" ON "inventory_charges"("enrollmentId", "status");

-- CreateIndex
CREATE INDEX "inventory_charges_status_createdAt_idx" ON "inventory_charges"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "inventory_item_variants" ADD CONSTRAINT "inventory_item_variants_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "inventory_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "inventory_item_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "inventory_sales"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "inventory_purchases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_purchases" ADD CONSTRAINT "inventory_purchases_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_purchase_lines" ADD CONSTRAINT "inventory_purchase_lines_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "inventory_purchases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_purchase_lines" ADD CONSTRAINT "inventory_purchase_lines_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "inventory_item_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_sales" ADD CONSTRAINT "inventory_sales_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_sales" ADD CONSTRAINT "inventory_sales_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_sales" ADD CONSTRAINT "inventory_sales_academicYearId_fkey" FOREIGN KEY ("academicYearId") REFERENCES "academic_years"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_sale_lines" ADD CONSTRAINT "inventory_sale_lines_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "inventory_sales"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_sale_lines" ADD CONSTRAINT "inventory_sale_lines_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "inventory_item_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_charges" ADD CONSTRAINT "inventory_charges_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "inventory_sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_charges" ADD CONSTRAINT "inventory_charges_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_charges" ADD CONSTRAINT "inventory_charges_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_charges" ADD CONSTRAINT "inventory_charges_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_charges" ADD CONSTRAINT "inventory_charges_invoiceItemId_fkey" FOREIGN KEY ("invoiceItemId") REFERENCES "invoice_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;
