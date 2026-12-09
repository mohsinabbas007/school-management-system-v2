/**
 * Inventory service (Module 8): books and uniforms — items and variants,
 * purchases from Module 7 vendors, sales/issues to students, stock
 * adjustments, low-stock alerts, valuation and sales reports, and the
 * charge-to-invoice flow (Module 4 INVENTORY line items).
 *
 * Stock rules (architecture §5, §10; see docs/module-8-inventory.md):
 * - Stock is an append-only ledger: every change is a StockMovement row
 *   and stock on hand is DERIVED (sum of movements), never a stored
 *   counter. Stock lives on the VARIANT — every item has at least one
 *   variant, so there is exactly one stock model.
 * - Stock may never go negative: issuing more than the derived stock is
 *   rejected, not silently allowed.
 * - Money is integer minor units throughout. Sale unit prices are
 *   snapshotted on the sale lines; later price changes never rewrite
 *   history. Valuation is stock × last purchase cost (last-cost method).
 * - Financial/inventory records are never hard-deleted: sales are voided
 *   (a compensating RETURN movement restores the stock, and an applied
 *   invoice charge is reversed), purchases are cancelled while pending,
 *   items/variants are deactivated; every create/update/void is
 *   audit-logged (after commit).
 *
 * Access (architecture §12 permission matrix, "Inventory"):
 * - SUPER_ADMIN / ADMIN / ACCOUNTANT manage everything.
 * - TEACHER reads stock levels only (items, variants, low-stock list).
 * - STUDENT / PARENT read only their own sales/issues (404, not 403,
 *   for out-of-scope reads).
 */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import type { AcademicYear, Prisma } from '@prisma/client';
import * as XLSX from 'xlsx';
import {
  INVENTORY_MANAGERS,
  INVENTORY_STOCK_READERS,
  type InventorySalesReport,
  type InventoryValuationReport,
  type LowStockRow,
  type Paginated,
  type PublicInventoryItem,
  type PublicInventorySale,
  type PublicInventoryVariant,
  type PublicPurchase,
  type PublicStockMovement,
} from '@sms/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import { FeesService } from '../fees/fees.service';
import { parseDateString, todayInTimezone } from '../fees/fees.money';
import { SettingsService } from '../settings/settings.service';
import { StudentsService } from '../students/students.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  saleInvoiceNo,
  SaleInvoicePdfService,
  type SaleInvoicePdfData,
} from './sale-invoice-pdf.service';
import { canIssue, deriveStocks, isLowStock } from './inventory.stock';
import type {
  AdjustStockDto,
  CreateInventoryItemDto,
  CreateInventoryVariantDto,
  CreatePurchaseDto,
  CreateSaleDto,
  CreateVariantDto,
  InventoryExportQueryDto,
  InventoryItemQueryDto,
  PurchaseQueryDto,
  SaleQueryDto,
  SalesReportQueryDto,
  UpdateInventoryItemDto,
  UpdateVariantDto,
  VoidSaleDto,
} from './dto/inventory.dto';

type ItemWithVariants = Prisma.InventoryItemGetPayload<{
  include: { variants: true };
}>;

type VariantWithItem = Prisma.InventoryItemVariantGetPayload<{
  include: { item: true };
}>;

type MovementWithRelations = Prisma.StockMovementGetPayload<{
  include: {
    variant: { include: { item: true } };
    student: true;
    sale: true;
    purchase: true;
  };
}>;

type PurchaseWithRelations = Prisma.InventoryPurchaseGetPayload<{
  include: {
    vendor: true;
    lines: { include: { variant: { include: { item: true } } } };
  };
}>;

type SaleWithRelations = Prisma.InventorySaleGetPayload<{
  include: {
    student: true;
    enrollment: { include: { class: true; section: true } };
    lines: { include: { variant: { include: { item: true } } } };
    charge: { include: { invoice: true } };
  };
}>;

const ITEM_INCLUDE = { variants: { orderBy: { createdAt: 'asc' } } } satisfies Prisma.InventoryItemInclude;

const MOVEMENT_INCLUDE = {
  variant: { include: { item: true } },
  student: true,
  sale: true,
  purchase: true,
} satisfies Prisma.StockMovementInclude;

const PURCHASE_INCLUDE = {
  vendor: true,
  lines: { include: { variant: { include: { item: true } } }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.InventoryPurchaseInclude;

const SALE_INCLUDE = {
  student: true,
  enrollment: { include: { class: true, section: true } },
  lines: { include: { variant: { include: { item: true } } }, orderBy: { createdAt: 'asc' } },
  charge: { include: { invoice: true } },
} satisfies Prisma.InventorySaleInclude;

@Injectable()
export class InventoryService {
  private readonly logger = new Logger(InventoryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly students: StudentsService,
    private readonly settings: SettingsService,
    // Circular by design (see FeesModule): sales add INVENTORY lines to
    // invoices (this service), and invoice generation attaches pending
    // charges (fees service). Both modules import each other via
    // forwardRef.
    @Inject(forwardRef(() => FeesService))
    private readonly fees: FeesService,
    private readonly saleInvoices: SaleInvoicePdfService,
  ) {}

  // ── Shared helpers ──────────────────────────────────────────────────────

  private assertInventoryManager(actor: AuthenticatedUser): void {
    if (!INVENTORY_MANAGERS.includes(actor.role)) {
      throw new ForbiddenException('Only Super Admin, Admin and Accountant manage inventory');
    }
  }

  private assertStockReader(actor: AuthenticatedUser): void {
    if (!INVENTORY_STOCK_READERS.includes(actor.role)) {
      throw new ForbiddenException('Only staff and teachers read stock levels');
    }
  }

  /** Student ids the caller may see, or null for unrestricted staff. */
  private async ownStudentIds(actor: AuthenticatedUser): Promise<string[] | null> {
    if (actor.role === 'STUDENT') {
      const row = await this.prisma.student.findFirst({
        where: { userId: actor.id, deletedAt: null },
        select: { id: true },
      });
      return row ? [row.id] : [];
    }
    if (actor.role === 'PARENT') {
      const guardian = await this.prisma.guardian.findFirst({
        where: { userId: actor.id, deletedAt: null },
        select: { id: true },
      });
      if (!guardian) return [];
      const links = await this.prisma.studentGuardian.findMany({
        where: { guardianId: guardian.id },
        select: { studentId: true },
      });
      return links.map((l) => l.studentId);
    }
    return null;
  }

  private async todayInSchoolTimezone(): Promise<string> {
    const settings = await this.settings.getFull();
    return todayInTimezone(settings.timezone);
  }

  private personName(user: { firstName: string; lastName: string } | null): string | null {
    return user ? `${user.firstName} ${user.lastName}` : null;
  }

  private async userNames(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    const names = new Map<string, string>();
    if (unique.length === 0) return names;
    const users = await this.prisma.user.findMany({
      where: { id: { in: unique } },
      select: { id: true, firstName: true, lastName: true },
    });
    for (const u of users) names.set(u.id, `${u.firstName} ${u.lastName}`);
    return names;
  }

  /**
   * Next sequential purchase number for a year: PUR-<startYear>-NNNN.
   * Runs inside a transaction under a per-year advisory lock, so two
   * concurrent purchases can never receive the same number.
   */
  private async nextPurchaseNo(tx: Prisma.TransactionClient, year: AcademicYear): Promise<string> {
    const startYear = year.startDate.getFullYear();
    const prefix = `PUR-${startYear}-`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(202609, hashtext(${year.id}))`;
    const rows = await tx.inventoryPurchase.findMany({
      where: { purchaseNo: { startsWith: prefix } },
      select: { purchaseNo: true },
    });
    let max = 0;
    for (const row of rows) {
      const n = parseInt(row.purchaseNo.slice(prefix.length), 10);
      if (!Number.isNaN(n) && n > max) max = n;
    }
    return `${prefix}${String(max + 1).padStart(4, '0')}`;
  }

  /** Next sequential sale number for a year: SAL-<startYear>-NNNN. */
  private async nextSaleNo(tx: Prisma.TransactionClient, year: AcademicYear): Promise<string> {
    const startYear = year.startDate.getFullYear();
    const prefix = `SAL-${startYear}-`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(202610, hashtext(${year.id}))`;
    const rows = await tx.inventorySale.findMany({
      where: { saleNo: { startsWith: prefix } },
      select: { saleNo: true },
    });
    let max = 0;
    for (const row of rows) {
      const n = parseInt(row.saleNo.slice(prefix.length), 10);
      if (!Number.isNaN(n) && n > max) max = n;
    }
    return `${prefix}${String(max + 1).padStart(4, '0')}`;
  }

  /** Derived stock per variant id, from the movement ledger. */
  private async variantStocks(
    client: Prisma.TransactionClient | PrismaService,
    variantIds: string[],
  ): Promise<Map<string, number>> {
    if (variantIds.length === 0) return new Map();
    const grouped = await client.stockMovement.groupBy({
      by: ['variantId'],
      where: { variantId: { in: variantIds } },
      _sum: { quantity: true },
    });
    return deriveStocks(
      grouped.map((g) => ({ variantId: g.variantId, quantity: g._sum.quantity ?? 0 })),
    );
  }

  private async variantStock(
    client: Prisma.TransactionClient | PrismaService,
    variantId: string,
  ): Promise<number> {
    const stocks = await this.variantStocks(client, [variantId]);
    return stocks.get(variantId) ?? 0;
  }

  private toPublicVariant(
    variant: ItemWithVariants['variants'][number],
    stock: number,
  ): PublicInventoryVariant {
    return {
      id: variant.id,
      itemId: variant.itemId,
      name: variant.name,
      sku: variant.sku,
      unitPriceMinor: variant.unitPriceMinor,
      lowStockThreshold: variant.lowStockThreshold,
      lastUnitCostMinor: variant.lastUnitCostMinor,
      isActive: variant.isActive,
      stock,
      isLowStock: variant.isActive && isLowStock(stock, variant.lowStockThreshold),
      createdAt: variant.createdAt.toISOString(),
      updatedAt: variant.updatedAt.toISOString(),
    };
  }

  private toPublicItem(item: ItemWithVariants, stocks: Map<string, number>): PublicInventoryItem {
    const variants = item.variants.map((v) => this.toPublicVariant(v, stocks.get(v.id) ?? 0));
    const totalStock = variants.reduce((sum, v) => sum + v.stock, 0);
    const valuationMinor = variants.reduce((sum, v) => sum + v.stock * v.lastUnitCostMinor, 0);
    return {
      id: item.id,
      name: item.name,
      type: item.type,
      category: item.category,
      description: item.description,
      isActive: item.isActive,
      totalStock,
      valuationMinor,
      isLowStock: variants.some((v) => v.isLowStock),
      variants,
      createdAt: item.createdAt.toISOString(),
      updatedAt: item.updatedAt.toISOString(),
    };
  }

  private toPublicMovement(row: MovementWithRelations, names: Map<string, string>): PublicStockMovement {
    return {
      id: row.id,
      variantId: row.variantId,
      variantName: row.variant.name,
      variantSku: row.variant.sku,
      itemId: row.variant.itemId,
      itemName: row.variant.item.name,
      type: row.type,
      quantity: row.quantity,
      unitCostMinor: row.unitCostMinor,
      studentId: row.studentId,
      studentName: row.student ? this.personName(row.student) : null,
      saleId: row.saleId,
      saleNo: row.sale ? row.sale.saleNo : null,
      purchaseId: row.purchaseId,
      purchaseNo: row.purchase ? row.purchase.purchaseNo : null,
      reason: row.reason,
      createdByName: row.createdById ? (names.get(row.createdById) ?? null) : null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private toPublicPurchase(row: PurchaseWithRelations, names: Map<string, string>): PublicPurchase {
    return {
      id: row.id,
      purchaseNo: row.purchaseNo,
      vendorId: row.vendorId,
      vendorName: row.vendor.name,
      purchaseDate: row.purchaseDate.toISOString().slice(0, 10),
      status: row.status,
      reference: row.reference,
      notes: row.notes,
      totalMinor: row.totalMinor,
      receivedAt: row.receivedAt ? row.receivedAt.toISOString() : null,
      receivedByName: row.receivedById ? (names.get(row.receivedById) ?? null) : null,
      lines: row.lines.map((l) => ({
        id: l.id,
        variantId: l.variantId,
        variantName: l.variant.name,
        variantSku: l.variant.sku,
        itemId: l.variant.itemId,
        itemName: l.variant.item.name,
        quantity: l.quantity,
        unitCostMinor: l.unitCostMinor,
        amountMinor: l.amountMinor,
      })),
      createdByName: row.createdById ? (names.get(row.createdById) ?? null) : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private toPublicSale(row: SaleWithRelations, names: Map<string, string>): PublicInventorySale {
    return {
      id: row.id,
      saleNo: row.saleNo,
      invoiceNo: saleInvoiceNo(row.saleNo),
      studentId: row.studentId,
      studentName: `${row.student.firstName} ${row.student.lastName}`,
      admissionNo: row.student.admissionNo,
      className: row.enrollment.class ? row.enrollment.class.name : null,
      sectionName: row.enrollment.section ? row.enrollment.section.name : null,
      saleDate: row.saleDate.toISOString().slice(0, 10),
      billingType: row.billingType,
      paymentMethod: row.paymentMethod,
      status: row.status,
      totalMinor: row.totalMinor,
      voidReason: row.voidReason,
      voidedAt: row.voidedAt ? row.voidedAt.toISOString() : null,
      issuedByName: names.get(row.issuedById) ?? null,
      charge: row.charge
        ? {
            id: row.charge.id,
            saleId: row.charge.saleId,
            amountMinor: row.charge.amountMinor,
            status: row.charge.status,
            invoiceId: row.charge.invoiceId,
            invoiceNo: row.charge.invoice ? row.charge.invoice.invoiceNo : null,
            invoiceItemId: row.charge.invoiceItemId,
            appliedAt: row.charge.appliedAt ? row.charge.appliedAt.toISOString() : null,
            reversedAt: row.charge.reversedAt ? row.charge.reversedAt.toISOString() : null,
          }
        : null,
      lines: row.lines.map((l) => ({
        id: l.id,
        variantId: l.variantId,
        variantName: l.variant.name,
        variantSku: l.variant.sku,
        itemId: l.variant.itemId,
        itemName: l.variant.item.name,
        quantity: l.quantity,
        unitPriceMinor: l.unitPriceMinor,
        amountMinor: l.amountMinor,
      })),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async requireVariant(id: string) {
    const variant = await this.prisma.inventoryItemVariant.findUnique({
      where: { id },
      include: { item: true },
    });
    if (!variant) throw new NotFoundException('Variant not found');
    return variant;
  }

  private async requireItem(id: string): Promise<ItemWithVariants> {
    const item = await this.prisma.inventoryItem.findUnique({
      where: { id },
      include: ITEM_INCLUDE,
    });
    if (!item) throw new NotFoundException('Item not found');
    return item;
  }

  /** The student's ACTIVE enrolment in the current academic year (sales need one). */
  private async requireCurrentEnrollment(studentId: string) {
    const year = await this.students.currentAcademicYear();
    const enrollment = await this.prisma.enrollment.findFirst({
      where: { studentId, academicYearId: year.id, status: 'ACTIVE' },
      include: { student: true },
    });
    if (!enrollment) {
      throw new BadRequestException('Student has no active enrolment in the current academic year');
    }
    return { year, enrollment };
  }

  /**
   * The open (ISSUED / PARTIALLY_PAID) invoice a charge belongs on.
   * Prefer the invoice for the sale's own billing month (YYYY-MM), so a
   * December issue is never charged to a January invoice that happens to
   * exist already; otherwise take the latest open invoice on or before
   * that month, else the earliest open invoice after it.
   */
  private async findOpenInvoice(tx: Prisma.TransactionClient, enrollmentId: string, saleDate: Date) {
    const period = saleDate.toISOString().slice(0, 7);
    const invoices = await tx.invoice.findMany({
      where: { enrollmentId, status: { in: ['ISSUED', 'PARTIALLY_PAID'] } },
      orderBy: { periodLabel: 'desc' },
    });
    return (
      invoices.find((i) => i.periodLabel === period) ??
      invoices.find((i) => i.periodLabel < period) ??
      invoices[0] ??
      null
    );
  }

  /** Human-readable charge line, e.g. "School Shirt (M) × 2, Maths Textbook (Standard) × 1". */
  private chargeDescription(
    lines: { itemName: string; variantName: string; quantity: number }[],
  ): string {
    return lines.map((l) => `${l.itemName} (${l.variantName}) × ${l.quantity}`).join(', ');
  }

  // ── Items & variants ────────────────────────────────────────────────────

  async createItem(actor: AuthenticatedUser, dto: CreateInventoryItemDto): Promise<PublicInventoryItem> {
    this.assertInventoryManager(actor);
    const skus = dto.variants.map((v) => v.sku);
    if (new Set(skus).size !== skus.length) {
      throw new BadRequestException('Variant SKUs must be unique within the item');
    }
    const clash = await this.prisma.inventoryItemVariant.findFirst({
      where: { sku: { in: skus } },
      select: { sku: true },
    });
    if (clash) throw new ConflictException(`SKU already exists: ${clash.sku}`);
    const item = await this.prisma.inventoryItem.create({
      data: {
        name: dto.name,
        type: dto.type,
        category: dto.category ?? null,
        description: dto.description ?? null,
        createdById: actor.id,
        variants: {
          create: dto.variants.map((v) => ({
            name: v.name,
            sku: v.sku,
            unitPriceMinor: v.unitPriceMinor,
            lowStockThreshold: v.lowStockThreshold ?? 0,
            createdById: actor.id,
          })),
        },
      },
      include: ITEM_INCLUDE,
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'INVENTORY_ITEM_CREATED',
      entityType: 'InventoryItem',
      entityId: item.id,
      after: { name: item.name, type: item.type, variants: item.variants.length },
    });
    const stocks = await this.variantStocks(this.prisma, item.variants.map((v) => v.id));
    return this.toPublicItem(item, stocks);
  }

  async listItems(actor: AuthenticatedUser, query: InventoryItemQueryDto): Promise<Paginated<PublicInventoryItem>> {
    this.assertStockReader(actor);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: Prisma.InventoryItemWhereInput = {};
    if (!query.includeInactive) where.isActive = true;
    if (query.type) where.type = query.type;
    if (query.category) where.category = query.category;
    if (query.search) {
      const s = query.search.trim();
      if (s) {
        where.OR = [
          { name: { contains: s, mode: 'insensitive' } },
          { variants: { some: { sku: { contains: s, mode: 'insensitive' } } } },
        ];
      }
    }
    // Low-stock filtering and stock sorting need the derived stocks, so
    // those two paths read the (small) matching set and paginate in
    // memory; everything else paginates in the database.
    const needsMemory = query.lowStockOnly || query.sort === 'stock';
    if (needsMemory) {
      const all = await this.prisma.inventoryItem.findMany({
        where,
        include: ITEM_INCLUDE,
        orderBy: { name: 'asc' },
      });
      const variantIds = all.flatMap((i) => i.variants.map((v) => v.id));
      const stocks = await this.variantStocks(this.prisma, variantIds);
      let items = all.map((i) => this.toPublicItem(i, stocks));
      if (query.lowStockOnly) items = items.filter((i) => i.isLowStock);
      if (query.sort === 'stock') {
        items.sort((a, b) =>
          query.order === 'desc' ? b.totalStock - a.totalStock : a.totalStock - b.totalStock,
        );
      }
      const total = items.length;
      const data = items.slice((page - 1) * pageSize, page * pageSize);
      return { data, meta: { total, page, pageSize } };
    }
    const [total, rows] = await Promise.all([
      this.prisma.inventoryItem.count({ where }),
      this.prisma.inventoryItem.findMany({
        where,
        include: ITEM_INCLUDE,
        orderBy:
          query.sort === 'createdAt' ? { createdAt: query.order ?? 'desc' } : { name: query.order ?? 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    const stocks = await this.variantStocks(
      this.prisma,
      rows.flatMap((i) => i.variants.map((v) => v.id)),
    );
    return { data: rows.map((i) => this.toPublicItem(i, stocks)), meta: { total, page, pageSize } };
  }

  async getItem(actor: AuthenticatedUser, id: string): Promise<PublicInventoryItem> {
    this.assertStockReader(actor);
    const item = await this.requireItem(id);
    const stocks = await this.variantStocks(this.prisma, item.variants.map((v) => v.id));
    return this.toPublicItem(item, stocks);
  }

  async updateItem(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateInventoryItemDto,
  ): Promise<PublicInventoryItem> {
    this.assertInventoryManager(actor);
    const item = await this.requireItem(id);
    const updated = await this.prisma.inventoryItem.update({
      where: { id },
      data: {
        name: dto.name,
        type: dto.type,
        category: dto.category === undefined ? undefined : dto.category,
        description: dto.description === undefined ? undefined : dto.description,
        isActive: dto.isActive,
      },
      include: ITEM_INCLUDE,
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'INVENTORY_ITEM_UPDATED',
      entityType: 'InventoryItem',
      entityId: id,
      before: { name: item.name, type: item.type, isActive: item.isActive },
      after: { name: updated.name, type: updated.type, isActive: updated.isActive },
    });
    const stocks = await this.variantStocks(this.prisma, updated.variants.map((v) => v.id));
    return this.toPublicItem(updated, stocks);
  }

  async createVariant(
    actor: AuthenticatedUser,
    itemId: string,
    dto: CreateVariantDto,
  ): Promise<PublicInventoryVariant> {
    this.assertInventoryManager(actor);
    await this.requireItem(itemId);
    const clash = await this.prisma.inventoryItemVariant.findFirst({
      where: { sku: dto.sku },
      select: { id: true },
    });
    if (clash) throw new ConflictException(`SKU already exists: ${dto.sku}`);
    const variant = await this.prisma.inventoryItemVariant.create({
      data: {
        itemId,
        name: dto.name,
        sku: dto.sku,
        unitPriceMinor: dto.unitPriceMinor,
        lowStockThreshold: dto.lowStockThreshold ?? 0,
        createdById: actor.id,
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'INVENTORY_VARIANT_CREATED',
      entityType: 'InventoryItemVariant',
      entityId: variant.id,
      after: { itemId, name: variant.name, sku: variant.sku },
    });
    return this.toPublicVariant(variant, 0);
  }

  async updateVariant(
    actor: AuthenticatedUser,
    variantId: string,
    dto: UpdateVariantDto,
  ): Promise<PublicInventoryVariant> {
    this.assertInventoryManager(actor);
    const variant = await this.requireVariant(variantId);
    if (dto.sku && dto.sku !== variant.sku) {
      const clash = await this.prisma.inventoryItemVariant.findFirst({
        where: { sku: dto.sku },
        select: { id: true },
      });
      if (clash) throw new ConflictException(`SKU already exists: ${dto.sku}`);
    }
    const updated = await this.prisma.inventoryItemVariant.update({
      where: { id: variantId },
      data: {
        name: dto.name,
        sku: dto.sku,
        unitPriceMinor: dto.unitPriceMinor,
        lowStockThreshold: dto.lowStockThreshold,
        isActive: dto.isActive,
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'INVENTORY_VARIANT_UPDATED',
      entityType: 'InventoryItemVariant',
      entityId: variantId,
      before: { name: variant.name, sku: variant.sku, unitPriceMinor: variant.unitPriceMinor },
      after: { name: updated.name, sku: updated.sku, unitPriceMinor: updated.unitPriceMinor },
    });
    const stock = await this.variantStock(this.prisma, variantId);
    return this.toPublicVariant(updated, stock);
  }

  // ── Stock movements & low stock ─────────────────────────────────────────

  async listMovements(
    actor: AuthenticatedUser,
    query: {
      page?: number;
      pageSize?: number;
      variantId?: string;
      itemId?: string;
      type?: 'PURCHASE' | 'SALE' | 'ISSUE' | 'RETURN' | 'ADJUSTMENT';
      from?: string;
      to?: string;
    },
  ): Promise<Paginated<PublicStockMovement>> {
    this.assertStockReader(actor);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: Prisma.StockMovementWhereInput = {};
    if (query.variantId) where.variantId = query.variantId;
    if (query.itemId) where.variant = { itemId: query.itemId };
    if (query.type) where.type = query.type;
    if (query.from || query.to) {
      where.createdAt = {};
      if (query.from) where.createdAt.gte = parseDateString(query.from);
      if (query.to) {
        const end = parseDateString(query.to);
        end.setUTCDate(end.getUTCDate() + 1);
        where.createdAt.lt = end;
      }
    }
    const [total, rows] = await Promise.all([
      this.prisma.stockMovement.count({ where }),
      this.prisma.stockMovement.findMany({
        where,
        include: MOVEMENT_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    const names = await this.userNames(rows.map((r) => r.createdById));
    return { data: rows.map((r) => this.toPublicMovement(r, names)), meta: { total, page, pageSize } };
  }

  async lowStock(actor: AuthenticatedUser): Promise<LowStockRow[]> {
    this.assertStockReader(actor);
    const variants = await this.prisma.inventoryItemVariant.findMany({
      where: { isActive: true, item: { isActive: true } },
      include: { item: true },
      orderBy: [{ item: { name: 'asc' } }, { name: 'asc' }],
    });
    const stocks = await this.variantStocks(this.prisma, variants.map((v) => v.id));
    return variants
      .map((v) => ({ variant: v, stock: stocks.get(v.id) ?? 0 }))
      .filter(({ variant, stock }) => isLowStock(stock, variant.lowStockThreshold))
      .map(({ variant, stock }) => ({
        variantId: variant.id,
        variantName: variant.name,
        variantSku: variant.sku,
        itemId: variant.itemId,
        itemName: variant.item.name,
        itemType: variant.item.type,
        stock,
        lowStockThreshold: variant.lowStockThreshold,
        unitPriceMinor: variant.unitPriceMinor,
        lastUnitCostMinor: variant.lastUnitCostMinor,
      }));
  }

  async adjustStock(actor: AuthenticatedUser, dto: AdjustStockDto): Promise<PublicStockMovement> {
    this.assertInventoryManager(actor);
    if (dto.quantityDelta === 0) {
      throw new BadRequestException('Quantity change cannot be zero');
    }
    const variant = await this.requireVariant(dto.variantId);
    if (!variant.isActive || !variant.item.isActive) {
      throw new BadRequestException('Cannot adjust stock of an inactive item or variant');
    }
    const movement = await this.prisma.$transaction(async (tx) => {
      const stock = await this.variantStock(tx, dto.variantId);
      const newStock = stock + dto.quantityDelta;
      if (newStock < 0) {
        throw new BadRequestException(
          `Adjustment would take stock below zero (current ${stock}, change ${dto.quantityDelta})`,
        );
      }
      return tx.stockMovement.create({
        data: {
          variantId: dto.variantId,
          type: 'ADJUSTMENT',
          quantity: dto.quantityDelta,
          unitCostMinor: variant.lastUnitCostMinor,
          reason: dto.reason,
          createdById: actor.id,
        },
        include: MOVEMENT_INCLUDE,
      });
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'INVENTORY_STOCK_ADJUSTED',
      entityType: 'InventoryItemVariant',
      entityId: dto.variantId,
      after: { quantityDelta: dto.quantityDelta },
      reason: dto.reason,
    });
    const names = await this.userNames([movement.createdById]);
    return this.toPublicMovement(movement, names);
  }

  // ── Purchases ───────────────────────────────────────────────────────────

  async createPurchase(actor: AuthenticatedUser, dto: CreatePurchaseDto): Promise<PublicPurchase> {
    this.assertInventoryManager(actor);
    const today = await this.todayInSchoolTimezone();
    if (dto.purchaseDate > today) {
      throw new BadRequestException('Purchase date cannot be in the future');
    }
    let purchaseDate: Date;
    try {
      purchaseDate = parseDateString(dto.purchaseDate);
    } catch {
      throw new BadRequestException('purchaseDate is not a real calendar date');
    }
    const variantIds = dto.lines.map((l) => l.variantId);
    if (new Set(variantIds).size !== variantIds.length) {
      throw new BadRequestException('A variant can appear only once per purchase — combine the quantities');
    }
    const vendor = await this.prisma.vendor.findUnique({ where: { id: dto.vendorId } });
    if (!vendor) throw new NotFoundException('Vendor not found');
    if (!vendor.isActive) throw new BadRequestException('Vendor is inactive');
    const variants = await this.prisma.inventoryItemVariant.findMany({
      where: { id: { in: variantIds } },
      include: { item: true },
    });
    if (variants.length !== variantIds.length) {
      throw new NotFoundException('One of the variants was not found');
    }
    const inactive = variants.find((v) => !v.isActive || !v.item.isActive);
    if (inactive) {
      throw new BadRequestException(`Variant is inactive: ${inactive.item.name} (${inactive.name})`);
    }
    const totalMinor = dto.lines.reduce((sum, l) => sum + l.quantity * l.unitCostMinor, 0);
    const year = await this.students.currentAcademicYear();
    const purchase = await this.prisma.$transaction(async (tx) => {
      const purchaseNo = await this.nextPurchaseNo(tx, year);
      return tx.inventoryPurchase.create({
        data: {
          purchaseNo,
          vendorId: dto.vendorId,
          purchaseDate,
          reference: dto.reference ?? null,
          notes: dto.notes ?? null,
          totalMinor,
          createdById: actor.id,
          lines: {
            create: dto.lines.map((l) => ({
              variantId: l.variantId,
              quantity: l.quantity,
              unitCostMinor: l.unitCostMinor,
              amountMinor: l.quantity * l.unitCostMinor,
            })),
          },
        },
        include: PURCHASE_INCLUDE,
      });
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'INVENTORY_PURCHASE_CREATED',
      entityType: 'InventoryPurchase',
      entityId: purchase.id,
      after: { purchaseNo: purchase.purchaseNo, vendorId: dto.vendorId, totalMinor },
    });
    const names = await this.userNames([purchase.createdById]);
    return this.toPublicPurchase(purchase, names);
  }

  async listPurchases(actor: AuthenticatedUser, query: PurchaseQueryDto): Promise<Paginated<PublicPurchase>> {
    this.assertInventoryManager(actor);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: Prisma.InventoryPurchaseWhereInput = {};
    if (query.vendorId) where.vendorId = query.vendorId;
    if (query.status) where.status = query.status;
    if (query.from || query.to) {
      where.purchaseDate = {};
      if (query.from) where.purchaseDate.gte = parseDateString(query.from);
      if (query.to) where.purchaseDate.lte = parseDateString(query.to);
    }
    const [total, rows] = await Promise.all([
      this.prisma.inventoryPurchase.count({ where }),
      this.prisma.inventoryPurchase.findMany({
        where,
        include: PURCHASE_INCLUDE,
        orderBy:
          query.sort === 'totalMinor'
            ? { totalMinor: query.order ?? 'desc' }
            : query.sort === 'createdAt'
              ? { createdAt: query.order ?? 'desc' }
              : { purchaseDate: query.order ?? 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    const names = await this.userNames([
      ...rows.map((r) => r.createdById),
      ...rows.map((r) => r.receivedById),
    ]);
    return { data: rows.map((r) => this.toPublicPurchase(r, names)), meta: { total, page, pageSize } };
  }

  async getPurchase(actor: AuthenticatedUser, id: string): Promise<PublicPurchase> {
    this.assertInventoryManager(actor);
    const purchase = await this.prisma.inventoryPurchase.findUnique({
      where: { id },
      include: PURCHASE_INCLUDE,
    });
    if (!purchase) throw new NotFoundException('Purchase not found');
    const names = await this.userNames([purchase.createdById, purchase.receivedById]);
    return this.toPublicPurchase(purchase, names);
  }

  /**
   * Receive a pending purchase: creates a PURCHASE movement per line
   * (this is the moment stock increases) and records each line's unit
   * cost as the variant's last purchase cost (the valuation basis).
   */
  async receivePurchase(actor: AuthenticatedUser, id: string): Promise<PublicPurchase> {
    this.assertInventoryManager(actor);
    const purchase = await this.prisma.inventoryPurchase.findUnique({
      where: { id },
      include: PURCHASE_INCLUDE,
    });
    if (!purchase) throw new NotFoundException('Purchase not found');
    if (purchase.status === 'RECEIVED') {
      throw new BadRequestException('Purchase is already received');
    }
    if (purchase.status === 'CANCELLED') {
      throw new BadRequestException('Purchase was cancelled');
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.stockMovement.createMany({
        data: purchase.lines.map((l) => ({
          variantId: l.variantId,
          type: 'PURCHASE' as const,
          quantity: l.quantity,
          unitCostMinor: l.unitCostMinor,
          purchaseId: purchase.id,
          createdById: actor.id,
        })),
      });
      for (const line of purchase.lines) {
        await tx.inventoryItemVariant.update({
          where: { id: line.variantId },
          data: { lastUnitCostMinor: line.unitCostMinor },
        });
      }
      return tx.inventoryPurchase.update({
        where: { id },
        data: { status: 'RECEIVED', receivedAt: new Date(), receivedById: actor.id },
        include: PURCHASE_INCLUDE,
      });
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'INVENTORY_PURCHASE_RECEIVED',
      entityType: 'InventoryPurchase',
      entityId: id,
      before: { status: 'PENDING' },
      after: { status: 'RECEIVED', totalMinor: purchase.totalMinor },
    });
    const names = await this.userNames([updated.createdById, updated.receivedById]);
    return this.toPublicPurchase(updated, names);
  }

  /**
   * Cancel a pending purchase. A received purchase cannot be cancelled
   * — stock it added is corrected with an ADJUSTMENT movement instead,
   * so the ledger never loses history.
   */
  async cancelPurchase(actor: AuthenticatedUser, id: string): Promise<PublicPurchase> {
    this.assertInventoryManager(actor);
    const purchase = await this.prisma.inventoryPurchase.findUnique({
      where: { id },
      include: PURCHASE_INCLUDE,
    });
    if (!purchase) throw new NotFoundException('Purchase not found');
    if (purchase.status === 'RECEIVED') {
      throw new BadRequestException(
        'A received purchase cannot be cancelled — correct the stock with an adjustment instead',
      );
    }
    if (purchase.status === 'CANCELLED') {
      throw new BadRequestException('Purchase is already cancelled');
    }
    const updated = await this.prisma.inventoryPurchase.update({
      where: { id },
      data: { status: 'CANCELLED' },
      include: PURCHASE_INCLUDE,
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'INVENTORY_PURCHASE_CANCELLED',
      entityType: 'InventoryPurchase',
      entityId: id,
      before: { status: 'PENDING' },
      after: { status: 'CANCELLED' },
    });
    const names = await this.userNames([updated.createdById, updated.receivedById]);
    return this.toPublicPurchase(updated, names);
  }

  // ── Sales / issues ──────────────────────────────────────────────────────

  async createSale(actor: AuthenticatedUser, dto: CreateSaleDto): Promise<PublicInventorySale> {
    this.assertInventoryManager(actor);
    const today = await this.todayInSchoolTimezone();
    if (dto.saleDate > today) {
      throw new BadRequestException('Sale date cannot be in the future');
    }
    let saleDate: Date;
    try {
      saleDate = parseDateString(dto.saleDate);
    } catch {
      throw new BadRequestException('saleDate is not a real calendar date');
    }
    if (dto.billingType === 'DIRECT' && !dto.paymentMethod) {
      throw new BadRequestException('paymentMethod is required for a direct (counter) sale');
    }
    if (dto.billingType === 'INVOICE' && dto.paymentMethod) {
      throw new BadRequestException('paymentMethod does not apply to an invoice-charged issue');
    }
    const variantIds = dto.lines.map((l) => l.variantId);
    if (new Set(variantIds).size !== variantIds.length) {
      throw new BadRequestException('A variant can appear only once per sale — combine the quantities');
    }
    const student = await this.prisma.student.findFirst({
      where: { id: dto.studentId, deletedAt: null },
    });
    if (!student) throw new NotFoundException('Student not found');
    const { year, enrollment } = await this.requireCurrentEnrollment(dto.studentId);
    const variants = await this.prisma.inventoryItemVariant.findMany({
      where: { id: { in: variantIds } },
      include: { item: true },
    });
    if (variants.length !== variantIds.length) {
      throw new NotFoundException('One of the variants was not found');
    }
    const inactive = variants.find((v) => !v.isActive || !v.item.isActive);
    if (inactive) {
      throw new BadRequestException(`Variant is inactive: ${inactive.item.name} (${inactive.name})`);
    }
    const byVariant = new Map(variants.map((v) => [v.id, v]));
    // Stock check BEFORE writing anything: stock may never go negative.
    const stocks = await this.variantStocks(this.prisma, variantIds);
    for (const line of dto.lines) {
      const stock = stocks.get(line.variantId) ?? 0;
      if (!canIssue(stock, line.quantity)) {
        const v = byVariant.get(line.variantId)!;
        throw new BadRequestException(
          `Not enough stock for ${v.item.name} (${v.name}): ${stock} on hand, ${line.quantity} requested`,
        );
      }
    }
    const lineRows = dto.lines.map((l) => {
      const v = byVariant.get(l.variantId)!;
      return {
        variantId: l.variantId,
        quantity: l.quantity,
        unitPriceMinor: v.unitPriceMinor,
        amountMinor: l.quantity * v.unitPriceMinor,
        itemName: v.item.name,
        variantName: v.name,
      };
    });
    const totalMinor = lineRows.reduce((sum, l) => sum + l.amountMinor, 0);
    const movementType = dto.billingType === 'DIRECT' ? 'SALE' : 'ISSUE';
    const sale = await this.prisma.$transaction(async (tx) => {
      const saleNo = await this.nextSaleNo(tx, year);
      const created = await tx.inventorySale.create({
        data: {
          saleNo,
          studentId: dto.studentId,
          enrollmentId: enrollment.id,
          academicYearId: year.id,
          saleDate,
          billingType: dto.billingType,
          paymentMethod: dto.paymentMethod ?? null,
          totalMinor,
          issuedById: actor.id,
          createdById: actor.id,
          lines: {
            create: lineRows.map((l) => ({
              variantId: l.variantId,
              quantity: l.quantity,
              unitPriceMinor: l.unitPriceMinor,
              amountMinor: l.amountMinor,
            })),
          },
        },
        include: SALE_INCLUDE,
      });
      await tx.stockMovement.createMany({
        data: lineRows.map((l) => ({
          variantId: l.variantId,
          type: movementType,
          quantity: -l.quantity,
          unitCostMinor: 0,
          studentId: dto.studentId,
          saleId: created.id,
          createdById: actor.id,
        })),
      });
      if (dto.billingType === 'INVOICE') {
        const charge = await tx.inventoryCharge.create({
          data: {
            saleId: created.id,
            studentId: dto.studentId,
            enrollmentId: enrollment.id,
            amountMinor: totalMinor,
            status: 'PENDING',
          },
        });
        // Attach immediately when the student has an open invoice;
        // otherwise the charge stays PENDING for the next generation.
        const openInvoice = await this.findOpenInvoice(tx, enrollment.id, saleDate);
        if (openInvoice) {
          const description = this.chargeDescription(lineRows);
          const { lineId } = await this.fees.addInventoryChargeLineInTx(
            tx,
            openInvoice.id,
            charge.id,
            description,
            totalMinor,
            actor.id,
          );
          await tx.inventoryCharge.update({
            where: { id: charge.id },
            data: {
              status: 'APPLIED',
              invoiceId: openInvoice.id,
              invoiceItemId: lineId,
              appliedAt: new Date(),
            },
          });
        }
      }
      return tx.inventorySale.findUniqueOrThrow({
        where: { id: created.id },
        include: SALE_INCLUDE,
      });
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'INVENTORY_SALE_CREATED',
      entityType: 'InventorySale',
      entityId: sale.id,
      after: {
        saleNo: sale.saleNo,
        studentId: dto.studentId,
        billingType: dto.billingType,
        totalMinor,
        charge: sale.charge ? sale.charge.status : null,
      },
    });
    const names = await this.userNames([sale.issuedById]);
    // Best-effort: a PDF failure must never fail the sale itself — the
    // download endpoint regenerates the invoice on demand.
    await this.generateSaleInvoicePdf(sale, actor.id);
    return this.toPublicSale(sale, names);
  }

  async listSales(actor: AuthenticatedUser, query: SaleQueryDto): Promise<Paginated<PublicInventorySale>> {
    const ownIds = await this.ownStudentIds(actor);
    if (ownIds !== null) {
      // Students/parents see only their own sales (404 on detail, empty
      // list here — same scoping pattern as the fees invoice list).
      if (query.studentId && !ownIds.includes(query.studentId)) {
        return { data: [], meta: { total: 0, page: query.page ?? 1, pageSize: query.pageSize ?? 20 } };
      }
    } else {
      this.assertInventoryManager(actor);
    }
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: Prisma.InventorySaleWhereInput = {};
    if (ownIds !== null) {
      where.studentId = query.studentId ? query.studentId : { in: ownIds };
    } else if (query.studentId) {
      where.studentId = query.studentId;
    }
    if (query.classId) where.enrollment = { classId: query.classId };
    if (query.billingType) where.billingType = query.billingType;
    if (query.status) where.status = query.status;
    if (query.from || query.to) {
      where.saleDate = {};
      if (query.from) where.saleDate.gte = parseDateString(query.from);
      if (query.to) where.saleDate.lte = parseDateString(query.to);
    }
    const [total, rows] = await Promise.all([
      this.prisma.inventorySale.count({ where }),
      this.prisma.inventorySale.findMany({
        where,
        include: SALE_INCLUDE,
        orderBy:
          query.sort === 'totalMinor'
            ? { totalMinor: query.order ?? 'desc' }
            : query.sort === 'createdAt'
              ? { createdAt: query.order ?? 'desc' }
              : { saleDate: query.order ?? 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    const names = await this.userNames(rows.map((r) => r.issuedById));
    return { data: rows.map((r) => this.toPublicSale(r, names)), meta: { total, page, pageSize } };
  }

  async getSale(actor: AuthenticatedUser, id: string): Promise<PublicInventorySale> {
    const sale = await this.prisma.inventorySale.findUnique({
      where: { id },
      include: SALE_INCLUDE,
    });
    if (!sale) throw new NotFoundException('Sale not found');
    const ownIds = await this.ownStudentIds(actor);
    if (ownIds !== null) {
      // 404, not 403 — another student's sale must not be confirmed to exist.
      if (!ownIds.includes(sale.studentId)) throw new NotFoundException('Sale not found');
    } else {
      this.assertInventoryManager(actor);
    }
    const names = await this.userNames([sale.issuedById]);
    return this.toPublicSale(sale, names);
  }

  // ── Sale invoice (Phase 2 Step 6) ───────────────────────────────────────

  /**
   * Download a sale's invoice as a real PDF. Read rules are the same as
   * getSale (managers, or the student/parent the sale belongs to). A
   * stored PDF is served when present; otherwise the invoice is generated
   * on demand and stored, so a sale always has a real PDF behind it.
   */
  async downloadSaleInvoice(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const sale = await this.prisma.inventorySale.findUnique({
      where: { id },
      include: SALE_INCLUDE,
    });
    if (!sale) throw new NotFoundException('Sale not found');
    const ownIds = await this.ownStudentIds(actor);
    if (ownIds !== null) {
      if (!ownIds.includes(sale.studentId)) throw new NotFoundException('Sale not found');
    } else {
      this.assertInventoryManager(actor);
    }
    const invoiceNo = saleInvoiceNo(sale.saleNo);
    let buffer: Buffer | null = null;
    if (sale.invoiceFileId) {
      const file = await this.prisma.fileObject.findUnique({ where: { id: sale.invoiceFileId } });
      if (file) buffer = await this.saleInvoices.readFile(file.storageKey);
    }
    if (!buffer) {
      buffer = await this.saleInvoices.generate(await this.saleInvoicePdfData(sale));
      try {
        const fileId = await this.saleInvoices.store(sale.id, invoiceNo, buffer, actor.id);
        await this.prisma.inventorySale.update({ where: { id: sale.id }, data: { invoiceFileId: fileId } });
      } catch (error) {
        this.logger.warn(`Could not store sale invoice ${invoiceNo}: ${String(error)}`);
      }
    }
    return { buffer, filename: `${invoiceNo}.pdf` };
  }

  /** Generate + store a sale's invoice PDF; never throws (best-effort). */
  private async generateSaleInvoicePdf(sale: SaleWithRelations, actorId: string): Promise<void> {
    try {
      const buffer = await this.saleInvoices.generate(await this.saleInvoicePdfData(sale));
      const fileId = await this.saleInvoices.store(sale.id, saleInvoiceNo(sale.saleNo), buffer, actorId);
      await this.prisma.inventorySale.update({ where: { id: sale.id }, data: { invoiceFileId: fileId } });
    } catch (error) {
      this.logger.warn(`Could not generate sale invoice ${sale.saleNo}: ${String(error)}`);
    }
  }

  private async saleInvoicePdfData(sale: SaleWithRelations): Promise<SaleInvoicePdfData> {
    const settings = await this.settings.getFull();
    return {
      schoolName: settings.schoolName,
      schoolAddress: settings.address,
      schoolPhone: settings.phone,
      schoolEmail: settings.email,
      invoiceNo: saleInvoiceNo(sale.saleNo),
      saleNo: sale.saleNo,
      saleDate: sale.saleDate,
      studentName: `${sale.student.firstName} ${sale.student.lastName}`,
      admissionNo: sale.student.admissionNo,
      className: sale.enrollment.class
        ? `${sale.enrollment.class.name}${sale.enrollment.section ? `-${sale.enrollment.section.name}` : ''}`
        : null,
      lines: sale.lines.map((l) => ({
        itemName: l.variant.item.name,
        variantName: l.variant.name,
        quantity: l.quantity,
        unitPriceMinor: l.unitPriceMinor,
        amountMinor: l.amountMinor,
      })),
      totalMinor: sale.totalMinor,
      billingType: sale.billingType,
      paymentMethod: sale.paymentMethod,
      feeInvoiceNo: sale.charge?.invoice?.invoiceNo ?? null,
      chargeStatus: sale.charge ? sale.charge.status : null,
      status: sale.status,
      voidReason: sale.voidReason,
      voidedAt: sale.voidedAt,
      issuedByName: (await this.userNames([sale.issuedById])).get(sale.issuedById) ?? null,
      currency: settings.currency,
      receiptFooter: settings.receiptFooter,
    };
  }

  /**
   * Void a sale: a compensating RETURN movement restores the stock, and
   * an applied invoice charge is reversed (its INVENTORY line is removed
   * and the invoice total recomputed — unless the invoice is already
   * paid, in which case the void is refused and the money is refunded
   * through Fees). Everything happens in one transaction, so a failed
   * reversal leaves the sale untouched.
   */
  async voidSale(actor: AuthenticatedUser, id: string, dto: VoidSaleDto): Promise<PublicInventorySale> {
    this.assertInventoryManager(actor);
    const sale = await this.prisma.inventorySale.findUnique({
      where: { id },
      include: SALE_INCLUDE,
    });
    if (!sale) throw new NotFoundException('Sale not found');
    if (sale.status === 'VOID') {
      throw new BadRequestException('Sale is already void');
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.stockMovement.createMany({
        data: sale.lines.map((l) => ({
          variantId: l.variantId,
          type: 'RETURN' as const,
          quantity: l.quantity,
          unitCostMinor: 0,
          studentId: sale.studentId,
          saleId: sale.id,
          reason: dto.reason,
          createdById: actor.id,
        })),
      });
      if (sale.charge && sale.charge.status === 'APPLIED' && sale.charge.invoiceItemId) {
        // Throws when the invoice is PAID (or the payments exceed the
        // reduced total) — the whole void rolls back, by design.
        await this.fees.removeInventoryChargeLineInTx(tx, sale.charge.invoiceItemId);
        await tx.inventoryCharge.update({
          where: { id: sale.charge.id },
          data: { status: 'REVERSED', reversedAt: new Date() },
        });
      } else if (sale.charge && sale.charge.status === 'PENDING') {
        await tx.inventoryCharge.update({
          where: { id: sale.charge.id },
          data: { status: 'REVERSED', reversedAt: new Date() },
        });
      }
      return tx.inventorySale.update({
        where: { id },
        data: { status: 'VOID', voidReason: dto.reason, voidedAt: new Date() },
        include: SALE_INCLUDE,
      });
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'INVENTORY_SALE_VOIDED',
      entityType: 'InventorySale',
      entityId: id,
      before: { saleNo: sale.saleNo, status: 'COMPLETED', totalMinor: sale.totalMinor },
      after: { status: 'VOID' },
      reason: dto.reason,
    });
    const names = await this.userNames([updated.issuedById]);
    // The stored invoice would still say COMPLETED — regenerate it so the
    // download shows the VOID marking. Best-effort, like creation.
    await this.generateSaleInvoicePdf(updated, actor.id);
    return this.toPublicSale(updated, names);
  }

  // ── Invoice charges (called by the fees module) ─────────────────────────

  /**
   * Attach every PENDING charge for an enrolment to a newly generated
   * invoice (called by FeesService.generateInvoices inside the same
   * transaction, so the charge can never land without its invoice line).
   * Charges of voided sales are never pending, but the sale status is
   * checked anyway — a PENDING charge must belong to a COMPLETED sale.
   */
  async attachPendingChargesInTx(
    tx: Prisma.TransactionClient,
    enrollmentId: string,
    invoiceId: string,
    actorId: string,
  ): Promise<{ attachedCount: number; attachedMinor: number }> {
    const pending = await tx.inventoryCharge.findMany({
      where: { enrollmentId, status: 'PENDING' },
      include: {
        sale: {
          include: {
            lines: { include: { variant: { include: { item: true } } } },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    let attachedCount = 0;
    let attachedMinor = 0;
    for (const charge of pending) {
      if (charge.sale.status !== 'COMPLETED') continue;
      const description = this.chargeDescription(
        charge.sale.lines.map((l) => ({
          itemName: l.variant.item.name,
          variantName: l.variant.name,
          quantity: l.quantity,
        })),
      );
      const { lineId } = await this.fees.addInventoryChargeLineInTx(
        tx,
        invoiceId,
        charge.id,
        description,
        charge.amountMinor,
        actorId,
      );
      await tx.inventoryCharge.update({
        where: { id: charge.id },
        data: {
          status: 'APPLIED',
          invoiceId,
          invoiceItemId: lineId,
          appliedAt: new Date(),
        },
      });
      attachedCount += 1;
      attachedMinor += charge.amountMinor;
    }
    return { attachedCount, attachedMinor };
  }

  // ── Reports ─────────────────────────────────────────────────────────────

  async valuationReport(actor: AuthenticatedUser): Promise<InventoryValuationReport> {
    this.assertInventoryManager(actor);
    const items = await this.prisma.inventoryItem.findMany({
      where: { isActive: true },
      include: { variants: { where: { isActive: true }, orderBy: { createdAt: 'asc' } } },
      orderBy: { name: 'asc' },
    });
    const variantIds = items.flatMap((i) => i.variants.map((v) => v.id));
    const stocks = await this.variantStocks(this.prisma, variantIds);
    const byItem = items
      .map((item) => {
        const variants = item.variants.map((v) => {
          const stock = stocks.get(v.id) ?? 0;
          return {
            variantId: v.id,
            variantName: v.name,
            variantSku: v.sku,
            stock,
            unitCostMinor: v.lastUnitCostMinor,
            valueMinor: stock * v.lastUnitCostMinor,
          };
        });
        const units = variants.reduce((sum, v) => sum + v.stock, 0);
        const valueMinor = variants.reduce((sum, v) => sum + v.valueMinor, 0);
        return { itemId: item.id, itemName: item.name, itemType: item.type, units, valueMinor, variants };
      })
      .filter((row) => row.units > 0);
    return {
      totalMinor: byItem.reduce((sum, r) => sum + r.valueMinor, 0),
      totalUnits: byItem.reduce((sum, r) => sum + r.units, 0),
      byItem,
    };
  }

  async salesReport(actor: AuthenticatedUser, query: SalesReportQueryDto): Promise<InventorySalesReport> {
    this.assertInventoryManager(actor);
    const today = await this.todayInSchoolTimezone();
    const from = query.from ?? `${today.slice(0, 7)}-01`;
    const to = query.to ?? today;
    if (from > to) throw new BadRequestException('from must not be after to');
    const sales = await this.prisma.inventorySale.findMany({
      where: {
        status: 'COMPLETED',
        saleDate: { gte: parseDateString(from), lte: parseDateString(to) },
        ...(query.classId ? { enrollment: { classId: query.classId } } : {}),
      },
      include: {
        enrollment: { include: { class: true } },
        lines: { include: { variant: { include: { item: true } } } },
      },
      orderBy: { saleDate: 'asc' },
    });
    const byItem = new Map<string, { itemId: string; itemName: string; units: number; totalMinor: number }>();
    const byClass = new Map<string, { classId: string; className: string; units: number; totalMinor: number }>();
    const byMonth = new Map<string, { month: string; units: number; totalMinor: number }>();
    let totalMinor = 0;
    let totalUnits = 0;
    let directMinor = 0;
    let invoicedMinor = 0;
    for (const sale of sales) {
      totalMinor += sale.totalMinor;
      if (sale.billingType === 'DIRECT') directMinor += sale.totalMinor;
      else invoicedMinor += sale.totalMinor;
      const month = sale.saleDate.toISOString().slice(0, 7);
      const monthRow = byMonth.get(month) ?? { month, units: 0, totalMinor: 0 };
      for (const line of sale.lines) {
        totalUnits += line.quantity;
        monthRow.units += line.quantity;
        monthRow.totalMinor += line.amountMinor;
        const itemRow = byItem.get(line.variant.itemId) ?? {
          itemId: line.variant.itemId,
          itemName: line.variant.item.name,
          units: 0,
          totalMinor: 0,
        };
        itemRow.units += line.quantity;
        itemRow.totalMinor += line.amountMinor;
        byItem.set(line.variant.itemId, itemRow);
      }
      byMonth.set(month, monthRow);
      const classRow = byClass.get(sale.enrollment.classId) ?? {
        classId: sale.enrollment.classId,
        className: sale.enrollment.class.name,
        units: 0,
        totalMinor: 0,
      };
      classRow.units += sale.lines.reduce((sum, l) => sum + l.quantity, 0);
      classRow.totalMinor += sale.totalMinor;
      byClass.set(sale.enrollment.classId, classRow);
    }
    return {
      from,
      to,
      totalMinor,
      saleCount: sales.length,
      totalUnits,
      directMinor,
      invoicedMinor,
      byItem: [...byItem.values()].sort((a, b) => b.totalMinor - a.totalMinor),
      byClass: [...byClass.values()].sort((a, b) => b.totalMinor - a.totalMinor),
      byMonth: [...byMonth.values()].sort((a, b) => (a.month < b.month ? -1 : 1)),
    };
  }

  async exportItems(
    actor: AuthenticatedUser,
  ): Promise<{ filename: string; buffer: Buffer; contentType: string }> {
    this.assertInventoryManager(actor);
    const items = await this.prisma.inventoryItem.findMany({
      include: ITEM_INCLUDE,
      orderBy: { name: 'asc' },
    });
    const stocks = await this.variantStocks(
      this.prisma,
      items.flatMap((i) => i.variants.map((v) => v.id)),
    );
    const rows: (string | number)[][] = [
      ['Item', 'Type', 'Category', 'Variant', 'SKU', 'Unit price', 'Stock', 'Threshold', 'Low stock', 'Active'],
      ...items.flatMap((item) =>
        item.variants.map((v) => {
          const stock = stocks.get(v.id) ?? 0;
          return [
            item.name,
            item.type,
            item.category ?? '',
            v.name,
            v.sku,
            v.unitPriceMinor / 100,
            stock,
            v.lowStockThreshold,
            isLowStock(stock, v.lowStockThreshold) ? 'Yes' : 'No',
            item.isActive && v.isActive ? 'Yes' : 'No',
          ];
        }),
      ),
    ];
    return this.toSpreadsheet(rows, 'inventory-items', 'xlsx');
  }

  async exportSalesReport(
    actor: AuthenticatedUser,
    query: InventoryExportQueryDto,
  ): Promise<{ filename: string; buffer: Buffer; contentType: string }> {
    this.assertInventoryManager(actor);
    const report = await this.salesReport(actor, { from: query.from, to: query.to, classId: query.classId });
    const sales = await this.prisma.inventorySale.findMany({
      where: {
        status: 'COMPLETED',
        saleDate: {
          gte: parseDateString(report.from),
          lte: parseDateString(report.to),
        },
        ...(query.classId ? { enrollment: { classId: query.classId } } : {}),
      },
      include: SALE_INCLUDE,
      orderBy: { saleDate: 'asc' },
    });
    const rows: (string | number)[][] = [
      [`Inventory sales report — ${report.from} to ${report.to}`],
      [],
      ['Total', report.totalMinor / 100],
      ['Sales', report.saleCount],
      ['Units', report.totalUnits],
      ['Paid directly', report.directMinor / 100],
      ['Charged to invoices', report.invoicedMinor / 100],
      [],
      ['By item'],
      ['Item', 'Units', 'Total'],
      ...report.byItem.map((r) => [r.itemName, r.units, r.totalMinor / 100]),
      [],
      ['By class'],
      ['Class', 'Units', 'Total'],
      ...report.byClass.map((r) => [r.className, r.units, r.totalMinor / 100]),
      [],
      ['Sales'],
      ['Sale no', 'Date', 'Student', 'Admission no', 'Class', 'Billing', 'Total'],
      ...sales.map((s) => [
        s.saleNo,
        s.saleDate.toISOString().slice(0, 10),
        `${s.student.firstName} ${s.student.lastName}`,
        s.student.admissionNo,
        s.enrollment.class.name,
        s.billingType,
        s.totalMinor / 100,
      ]),
    ];
    return this.toSpreadsheet(rows, `inventory-sales-${report.from}-to-${report.to}`, query.format ?? 'xlsx');
  }

  private toSpreadsheet(
    rows: (string | number)[][],
    baseName: string,
    format: 'xlsx' | 'csv',
  ): { filename: string; buffer: Buffer; contentType: string } {
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    XLSX.utils.book_append_sheet(workbook, sheet, 'Inventory');
    const normalized = format === 'csv' ? 'csv' : 'xlsx';
    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: normalized }) as Buffer;
    return {
      filename: `${baseName}.${normalized}`,
      buffer,
      contentType:
        normalized === 'csv'
          ? 'text/csv'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }
}
