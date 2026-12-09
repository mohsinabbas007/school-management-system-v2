# Module 8 — Inventory (Books & Uniforms)

Books and uniforms: items with size/edition variants, purchases from
vendors, sales/issues to students, and the charge-to-fee-invoice flow.
Stock is **derived from an append-only movement ledger, never stored
as a mutable counter**, so it can never drift; issuing more than the
stock on hand is rejected, never silently allowed. Money is kept in
integer minor units (hundredths of the configured currency)
throughout; totals are derived, never stored. Inventory, purchase and
sale records are never hard-deleted — purchases are cancelled, sales
are voided (with a compensating movement), and every create / update /
void is audit-logged.

## What this module adds

- **Items and variants**: an item (book / uniform / other) with a
  category and one or more variants. Every variant has its own SKU,
  selling price, low-stock threshold and last purchase cost, and holds
  its own stock. Books get a single "Standard" variant; uniforms get
  one variant per size. There is exactly **one stock model** — stock
  always lives on variants; an item's stock is the sum of its
  variants. No item-level counter, no second stock model.
- **Stock movements**: every stock change is a row (`PURCHASE`,
  `ISSUE`, `RETURN`, `ADJUSTMENT` — the `SALE` type exists for
  compatibility but issues use `ISSUE`), with quantity (signed),
  unit cost, reason, and links to the purchase / sale / student it
  came from. Stock on hand = sum of a variant's movements.
- **Purchases** from a Module 7 vendor (no second vendor model):
  `PENDING → RECEIVED` or `PENDING → CANCELLED`. Stock increases
  **only when received**; a pending purchase changes nothing. A
  received purchase cannot be cancelled — correct the stock with an
  adjustment instead. Receiving updates each variant's last purchase
  cost, which drives valuation.
- **Sales / issues** to a student: `COMPLETED` or `VOID`. Issuing
  deducts stock in the same transaction; unit prices are snapshotted
  on the sale lines, so later price changes never rewrite history.
  A sale requires an ACTIVE enrolment in the current academic year.
- **Invoice charges** (`InventoryCharge`): an invoiced sale adds an
  `INVENTORY` line item to the student's fee invoice (Module 4's
  reserved source type) — immediately when an open invoice exists
  for the sale's month, otherwise as a PENDING charge that the next
  invoice generation attaches automatically.
- **Low-stock alerts**: a variant is low when its derived stock is at
  or below its threshold. A dedicated `/inventory/low-stock` endpoint
  (the same list Module 11's dashboard will consume) and a page.
- **Reports**: valuation (stock on hand × last purchase cost) and
  sales (by item, by class, by month) with Excel/CSV export.
- **Web pages**: inventory list, item detail (variants, movements,
  valuation, adjust stock), purchases, sales, low-stock, reports —
  all with **Print** where paper is needed, reusing the shared
  PrintButton + print stylesheet.

## Data model (migrations `20261208174318_module8_inventory` and `20261208175627_module8_inventory_line_created_at`)

| Table | Notes |
| --- | --- |
| `inventory_items` | `name`, `type` (`BOOK / UNIFORM / OTHER`), `category`, `description`, `isActive`, `createdById`. No price or stock here — both live on variants. |
| `inventory_item_variants` | `itemId` FK (Restrict), `name`, `sku` unique, `unitPriceMinor` (selling price), `lowStockThreshold`, `lastUnitCostMinor` (updated on purchase receipt), `isActive`. |
| `stock_movements` | `variantId` FK (Restrict), `type` (`PURCHASE / SALE / ISSUE / RETURN / ADJUSTMENT`), `quantity` (signed — negative for issues), `unitCostMinor`, `studentId` / `saleId` / `purchaseId` (nullable, SetNull), `reason`, `createdById`. Append-only: nothing ever edits or deletes a row. |
| `inventory_purchases` | `purchaseNo` (`PUR-<startYear>-NNNN`, advisory lock 202609), `vendorId` FK → Module 7 `vendors` (Restrict), `purchaseDate` (`@db.Date`), `status` (`PENDING / RECEIVED / CANCELLED`), `reference`, `notes`, `totalMinor` (derived from lines), `receivedAt` / `receivedById`, `cancelReason` / `cancelledAt`, `createdById`. |
| `inventory_purchase_lines` | `purchaseId` FK (Cascade), `variantId` FK (Restrict), `quantity`, `unitCostMinor`, `amountMinor` (= qty × cost), `createdAt`. |
| `inventory_sales` | `saleNo` (`SAL-<startYear>-NNNN`, advisory lock 202610), `studentId` / `enrollmentId` / `academicYearId` FKs, `saleDate` (`@db.Date`), `billingType` (`DIRECT / INVOICE`), `paymentMethod` (DIRECT only), `status` (`COMPLETED / VOID`), `totalMinor` (derived from lines), `voidReason` / `voidedAt`, `issuedById`, `createdById`. |
| `inventory_sale_lines` | `saleId` FK (Cascade), `variantId` FK (Restrict), `quantity`, `unitPriceMinor` (**snapshot** of the variant price at sale time), `amountMinor`, `createdAt`. |
| `inventory_charges` | `saleId` FK unique (Restrict), `studentId` / `enrollmentId` FKs, `amountMinor`, `status` (`PENDING / APPLIED / REVERSED`), `invoiceId` / `invoiceItemId` (unique, nullable, SetNull), `appliedAt`, `reversedAt`. |

Back-relations were added on `students` (`inventorySales`,
`inventoryCharges`), `enrollments` (same), `vendors`
(`inventoryPurchases`), `academic_years` (same), `invoices`
(`inventoryCharges`) and `invoice_items` (`inventoryCharge`).

The second migration exists because the two line models were created
without `createdAt`, and the service orders lines by it — the column
was added rather than editing the applied migration.

### Stock, charge and void rules

1. **Stock is derived** (`inventory.stock.ts`, unit-tested): `stock =
   Σ signed movements`; `canIssue(qty)` is `stock >= qty`;
   `isLowStock` is `stock <= threshold`; valuation is
   `Σ stock × lastUnitCostMinor` over variants with stock > 0.
   Stock may never go negative — an over-issue is a 400, and a
   negative adjustment that would take stock below zero is a 400.
2. **Charge flow**: an `INVOICE` sale creates an `InventoryCharge`
   in the same transaction as the stock deduction. If the student has
   an open (ISSUED / PARTIALLY_PAID) invoice, the charge is APPLIED
   at once: an `INVENTORY` line item is added to that invoice (via
   `FeesService.addInventoryChargeLineInTx`, same transaction) and
   the invoice total is recomputed. Which invoice: the open invoice
   **for the sale's own billing month** (`YYYY-MM` of the sale date)
   first — a December issue is never charged to a January invoice
   that happens to exist already — else the latest open invoice on
   or before that month, else the earliest open invoice after it.
   If no invoice is open, the charge stays PENDING; the next
   `generateInvoices` run attaches it to the new invoice
   (`FeesService.attachPendingChargesInTx`, called inside the
   generation transaction) and the charge becomes APPLIED. The
   charge description is built from the sale lines, e.g.
   `"School Shirt — White (M) × 1, Mathematics Textbook — Grade 1 (Standard) × 1"`.
3. **Voiding a sale**: a compensating `RETURN` movement (+qty)
   restores stock — history is never edited. An APPLIED charge's
   `INVENTORY` line is removed and the invoice total recomputed
   (`FeesService.removeInventoryChargeLineInTx`), unless the invoice
   is PAID (void refused — refund through Fees) or posted payments
   would exceed the reduced total; a VOID invoice keeps its line as
   history. A PENDING charge is just marked REVERSED. Everything
   happens in one transaction, so a failed reversal leaves the sale
   untouched.
4. **Purchases**: PENDING creates no movements and no stock; RECEIVED
   creates `PURCHASE` movements and updates last purchase costs;
   RECEIVED purchases cannot be cancelled; PENDING ones can (reason
   required). Future purchase/sale dates are rejected (400).
5. **Adjustments**: manual ± with a required reason; zero is
   rejected; a negative adjustment cannot drive stock below zero.
6. **No hard deletes anywhere**: items/variants are deactivated
   (`isActive=false`); purchases are cancelled; sales are voided.
   Verified documents in Module 2 set the precedent — history is
   kept, and the audit log records every change.
7. **No item images**: the architecture does not require them, so
   none were added (Module 2's file handling was not needed).

## API endpoints (base `/api/v1/inventory`)

Static routes (`items/export`, `reports/...`) are declared before the
`:id` routes in the controller (Module 3 route-ordering lesson).

### Items & variants

| Method | Route | Roles | Notes |
| --- | --- | --- | --- |
| `POST` | `/inventory/items` | Super Admin, Admin, Accountant | Variants required (≥1); duplicate SKU inside the request → 400, clashing with an existing SKU → 409. |
| `GET` | `/inventory/items` | Staff + Teacher | Filters: `search`, `type`, `category`, `lowStockOnly`, `includeInactive`; sort `name` / `createdAt` / `stock`; paginated. Each item carries `totalStock`, `valuationMinor`, `isLowStock`. |
| `GET` | `/inventory/items/export` | Staff + Teacher | Excel (`.xlsx`) or CSV (`?format=csv`) of the filtered list. |
| `GET` | `/inventory/items/:id` | Staff + Teacher | Item with variants (each with derived `stock` + `isLowStock`) and valuation. |
| `PATCH` | `/inventory/items/:id` | Super Admin, Admin, Accountant | Name/type/category/description/`isActive`. |
| `POST` | `/inventory/items/:id/variants` | Super Admin, Admin, Accountant | Adds a variant; SKU must be unique → 409. Returns the full item. |
| `PATCH` | `/inventory/variants/:id` | Super Admin, Admin, Accountant | Price / threshold / `isActive` / rename / SKU. Price changes never touch past sales (prices are snapshotted). |

### Stock

| Method | Route | Roles | Notes |
| --- | --- | --- | --- |
| `GET` | `/inventory/movements` | Staff + Teacher | Filters: `itemId`, `variantId`, `type`, `saleId`, `purchaseId`, `from`, `to`; paginated, newest first. |
| `GET` | `/inventory/low-stock` | Staff + Teacher | Every variant at or below threshold, with stock, threshold, prices. Also the Module 11 dashboard source. |
| `POST` | `/inventory/adjustments` | Super Admin, Admin, Accountant | Body: `variantId`, `quantityDelta` (non-zero), `reason`. Cannot take stock below zero. Returns the created movement. |

### Purchases

| Method | Route | Roles | Notes |
| --- | --- | --- | --- |
| `POST` | `/inventory/purchases` | Super Admin, Admin, Accountant | Vendor (Module 7) required; duplicate variant in one purchase → 400; future date → 400; unknown vendor → 404. Creates PENDING with the computed total. |
| `GET` | `/inventory/purchases` | Staff + Teacher | Filters: `vendorId`, `status`, `from`, `to`; paginated. |
| `GET` | `/inventory/purchases/:id` | Staff + Teacher | Purchase with lines and vendor. |
| `POST` | `/inventory/purchases/:id/receive` | Super Admin, Admin, Accountant | PENDING → RECEIVED; creates PURCHASE movements, updates last costs. Re-receive → 400. |
| `POST` | `/inventory/purchases/:id/cancel` | Super Admin, Admin, Accountant | Body: `reason`. PENDING → CANCELLED. Cancelling a RECEIVED purchase → 400. |

### Sales

| Method | Route | Roles | Notes |
| --- | --- | --- | --- |
| `POST` | `/inventory/sales` | Super Admin, Admin, Accountant | Student must have an ACTIVE enrolment in the current year (400 otherwise). DIRECT needs a payment method; INVOICE forbids one. Over-issue → 400. Prices snapshotted from the variants. Returns the sale with its charge (APPLIED with invoice no., or PENDING). |
| `GET` | `/inventory/sales` | Staff; Student/Parent scoped to own | Filters: `studentId`, `classId`, `billingType`, `status`, `from`, `to`; paginated. Teachers get 403. |
| `GET` | `/inventory/sales/:id` | Staff; Student/Parent own only | Out-of-scope → 404, not 403. |
| `POST` | `/inventory/sales/:id/void` | Super Admin, Admin, Accountant | Body: `reason`. Restores stock via a RETURN movement and reverses the charge (see § rules). Voiding twice → 400; voiding a sale on a PAID invoice → 400. |

### Reports

| Method | Route | Roles | Notes |
| --- | --- | --- | --- |
| `GET` | `/inventory/reports/valuation` | Staff | `totalMinor`, `totalUnits`, per-item/per-variant breakdown (stock > 0 only). |
| `GET` | `/inventory/reports/sales?from=&to=&classId=` | Staff | Completed sales only: totals, `directMinor` / `invoicedMinor`, by item / by class / by month. Defaults to the current month. |
| `GET` | `/inventory/reports/sales/export` | Staff | Excel or CSV (`?format=csv`) of the sales report. |

## RBAC (enforced in the service layer, and by `RolesGuard` on the routes)

Architecture §12 matrix, "Inventory": Super Admin / Admin /
Accountant **Full**; Teacher **R — stock levels**; Student / Parent
**own purchases only** ("—" in the matrix, read as own-scope per the
brief).

- **Super Admin / Admin / Accountant**: full — items, variants,
  purchases, sales, adjustments, reports, exports.
- **Teacher**: read-only stock levels — items list/detail, movements,
  low-stock, purchases list/detail, valuation and sales reports.
  Cannot create, receive, sell, adjust or void (403); cannot read
  individual sales (403).
- **Student / Parent**: only their own sales (list is scoped; another
  student's sale is 404, not 403). No access to the catalogue,
  purchases, movements, low-stock or reports (403).
- Every create / update / receive / cancel / void / adjustment is
  written to the audit log (after commit, same as Modules 2–7).

## Web UI

- **`/inventory`** — list: search / type / category / low-stock-only
  filters, totals cards (items, stock value, low-stock count), table
  with type badges and low-stock badges, pagination, Excel/CSV export,
  links to purchases / sales / low-stock / reports. "New item" only
  for managers.
- **`/inventory/new`** — create form (name, type, category,
  description, dynamic variant rows with SKU, selling price,
  low-stock threshold).
- **`/inventory/[id]`** — detail: type/stock/value cards, variants
  table with inline price + threshold editing, add-variant form,
  adjust-stock form (variant, ±quantity, reason), movements history
  (paginated). Deactivate/reactivate for managers.
- **`/inventory/purchases`** — list (vendor/status/date filters) and
  **`/inventory/purchases/new`** — purchase form (vendor picker,
  date, reference, lines with variant + quantity + unit cost, live
  total). **`/inventory/purchases/[id]`** — detail with Receive
  ("add to stock") and Cancel (reason required) for pending purchases.
- **`/inventory/sales`** — list (class/billing/status/date filters)
  with charge badges (invoice no. or "No invoice yet"). **`/inventory/sales/new`** —
  sale form: student search + picker, variant lines with on-hand
  stock and snapshotted prices, billing toggle (DIRECT with payment
  method, or INVOICE — which shows the exact invoice effect: the
  student's open invoice for the sale month with its outstanding
  before/after, or "no open invoice — charge held as pending").
  **`/inventory/sales/[id]`** — detail with charge status and Void
  (reason required, with the paid-invoice warning).
- **`/inventory/low-stock`** — alert list with reorder shortcut.
- **`/inventory/reports`** — valuation by item, sales by item/class/
  month with share bars, period + class filters, Excel/CSV export,
  **Print** button reusing the shared PrintButton + print stylesheet.
  No chart library is installed in the web app, so the breakdowns are
  tables with CSS share bars (same as Module 7).
- Inventory entry added to the sidebar (Package icon) for Super Admin,
  Admin, Accountant and Teacher.

## Seed data (idempotent, `prisma/seed.ts` — `seedModule8`)

Fixed to **December 2026** (not "today") so the demo state stays
stable on re-runs:

- Items (5, 12 variants): Mathematics Textbook — Grade 1
  (BK-MATH-G1, 1500, threshold 5), English Textbook — Grade 2
  (BK-ENG-G2, 1200, threshold 5), School Shirt — White (S/M/L/XL,
  2000–2300, threshold 5), School Trousers — Navy (S/M/L/XL,
  1800–2100, threshold 5), School Sweater — Navy (M/L, 3000, threshold 3).
- Vendor "Classic Uniforms Ltd." is seeded here; books use Module 7's
  Al-Noor Stationery.
- Purchases: PUR-2026-0001 (Al-Noor, 2026-12-01, RECEIVED, 26500:
  BK-MATH-G1 ×20 @1100, BK-ENG-G2 ×5 @900), PUR-2026-0002 (Classic
  Uniforms, 2026-12-02, RECEIVED, 158600: all 10 uniform variants),
  PUR-2026-0003 (Al-Noor, 2026-12-05, PENDING, 5500).
- Sales: SAL-2026-0001 (Ayesha Khan ADM-2026-0001, 2026-12-08,
  INVOICE, 3700: shirt M + maths book — charge APPLIED to her
  December invoice INV-2026-0002, which goes from 11200 to **14900**,
  still PARTIALLY_PAID — see the note added to
  `docs/module-4-fees.md`), SAL-2026-0002 (Omar Ali ADM-2026-0002,
  2026-12-07, DIRECT CASH, 3600: 3× BK-ENG-G2). Both charge paths
  are demonstrable.
- Low stock: exactly one variant — BK-ENG-G2, stock 2 ≤ threshold 5
  (5 received, 3 sold = 2 on hand).

## Files

| Area | Files |
| --- | --- |
| Schema | `prisma/schema.prisma` (enums `InventoryItemType`, `StockMovementType`, `PurchaseStatus`, `InventoryBillingType`, `InventorySaleStatus`, `InventoryChargeStatus`; models `InventoryItem`, `InventoryItemVariant`, `StockMovement`, `InventoryPurchase`, `InventoryPurchaseLine`, `InventorySale`, `InventorySaleLine`, `InventoryCharge`), `prisma/migrations/20261208174318_module8_inventory/`, `prisma/migrations/20261208175627_module8_inventory_line_created_at/` |
| API | `apps/api/src/modules/inventory/inventory.module.ts`, `inventory.controller.ts`, `inventory.service.ts` (1528 lines), `inventory.stock.ts` (pure maths), `inventory.stock.spec.ts`, `inventory.service.spec.ts`, `dto/inventory.dto.ts`; registered in `app.module.ts`. Fees glue: `fees.service.ts` (`addInventoryChargeLineInTx`, `removeInventoryChargeLineInTx`, `attachPendingChargesInTx` called from `generateInvoices`) with a `forwardRef` between `FeesModule` and `InventoryModule` |
| Shared | `packages/shared/src/index.ts` (inventory enums/labels, `INVENTORY_MANAGERS`, `INVENTORY_STOCK_READERS`, Zod schemas, public interfaces incl. `PublicInventoryItem`, `PublicPurchase`, `PublicInventorySale`, `PublicInventoryCharge`, `LowStockRow`, `InventoryValuationReport`, `InventorySalesReport`) |
| Web | `apps/web/src/lib/api-client.ts` (inventory methods), `apps/web/src/lib/inventory.ts` (status badge helpers), `apps/web/src/app/(app)/inventory/page.tsx`, `inventory/new/page.tsx`, `inventory/[id]/page.tsx`, `inventory/purchases/page.tsx`, `inventory/purchases/new/page.tsx`, `inventory/purchases/[id]/page.tsx`, `inventory/sales/page.tsx`, `inventory/sales/new/page.tsx`, `inventory/sales/[id]/page.tsx`, `inventory/low-stock/page.tsx`, `inventory/reports/page.tsx`; sidebar entry in `apps/web/src/components/layout/sidebar.tsx` |
| Seed | `prisma/seed.ts` (`seedModule8`) |
| Tests | `apps/api/src/modules/inventory/*.spec.ts`, `apps/api/test/inventory.e2e-spec.ts` |
| Docs | `docs/module-8-inventory.md` (this file) |

## Decisions

1. **One stock model (variants only)**: the brief offered two
   models (variants hold stock, or items without variants hold stock
   directly) and required picking one. Stock always lives on
   variants; a book gets a single "Standard" variant. This keeps
   every stock query, movement and report on one shape.
2. **Stock derived, never negative**: the brief requires it; the
   ledger is append-only and `canIssue` is checked inside the same
   transaction as the deduction, so concurrent issues cannot race
   stock below zero.
3. **Valuation at last purchase cost**: `lastUnitCostMinor` is
   updated when a purchase is received; valuation = Σ stock ×
   lastUnitCostMinor, variants with stock > 0 only.
4. **Charge attaches to the sale month's invoice** (not the latest
   open invoice — see bug 1 below): a December issue belongs on the
   December invoice. PENDING charges attach at the next generation.
5. **Void removes the invoice line** (rather than crediting): the
   `INVENTORY` line is deleted and the invoice total recomputed, so
   the invoice reads exactly as if the issue never happened — except
   a PAID invoice, which blocks the void entirely (refund through
   Fees instead), and a VOID invoice, which keeps its line as
   history.
6. **Received purchases cannot be cancelled**: once stock has
   moved in, cancelling would rewrite history; the correction path
   is a stock adjustment with a reason.
7. **Teacher = read-only stock levels**: the §12 matrix grants
   Teacher "R — stock levels" for inventory, so teachers read the
   catalogue, movements, low-stock and reports, but cannot sell or
   see individual sales.
8. **Sale requires an ACTIVE enrolment in the current year**: the
   brief requires an enrolled student; the check uses Module 2
   enrolments (status ACTIVE, current academic year).
9. **No item images**: the architecture does not require them, so
   Module 2's file handling was not reused here.
10. **No Recharts on the reports page**: the web app has no chart
    library installed, so breakdowns are tables with CSS share bars
    (same as Module 7). The sales report's by-month series is what
    the Module 11 dashboard chart will consume.

## How to run

```bash
# from the repo root; first copy .env.example to .env and edit secrets
npm run prisma:generate   # sandbox: use the engine env vars from docs/module-1-authentication.md
npm run prisma:migrate
npm run prisma:seed       # includes 5 items / 12 variants, 3 purchases, 2 sales, 1 low-stock variant
npm run dev:api           # :3001
npm run dev:web           # :3000 — /inventory, /inventory/purchases, /inventory/sales,
                          # /inventory/low-stock, /inventory/reports
```

Log in as the seed Super Admin (`admin@school.local` / `Admin@123456`)
or as the seed Accountant — see `docs/module-1-authentication.md` for
the seeded accounts. The seeded teacher (`teacher@school.local`) sees
stock levels but cannot sell; the seeded parent
(`ahmed.khan@example.com`) sees only Ayesha Khan's sales.

## Verification (2026-12-08)

- Root typecheck (`npm run typecheck`, all workspaces): **pass**.
- API unit tests: **196/196 pass** (17 suites) — inventory contributes
  32 (`inventory.stock.spec.ts` 6: derived stock, `canIssue`,
  low-stock threshold, last-cost valuation; `inventory.service.spec.ts`
  26: item SKU rules, purchase rules, receive/cancel refusals, sale
  rules incl. over-issue and no-enrolment, charge attach (open invoice
  vs PENDING, and the sale-month preference), price snapshotting, void
  restores stock and reverses the charge, zero/negative adjustments,
  `attachPendingChargesInTx` skipping voided sales, low-stock,
  valuation 4×1800 + 2×2000 = 11200).
- API e2e tests: **131/131 pass** (9 suites: auth 13, rate-limit 2,
  students 18, attendance 11, fees 17, results 18, teachers 23,
  expenses 15, **inventory 14**) — inventory covers items (create,
  duplicate SKU 409, teacher read-only, student 403), purchases
  (PENDING creates no stock, receive increases it, re-receive/cancel
  400, future date 400, unknown vendor 404), sales (direct cash,
  over-issue 400, no-enrolment 400, DIRECT without payment method
  400, INVOICE with one 400, unknown student 404, teacher 403),
  the charge flow (immediate attach to the open invoice with the
  exact line description and new total, PENDING with no open invoice
  then attached by the next generation with the January invoice
  12000 + 1500 = 13500, generation re-run attaches nothing twice),
  void (restores stock, reverses the charge, invoice back to its
  original total, RETURN movement on the ledger, void twice 400,
  void-after-paid 400 with stock and sale untouched), low-stock
  (exact rows), adjustments (+/−, zero 400, below-zero 400), reports
  with exact totals (valuation 45900 / 35 units; sales 18700, 4 sales,
  10 units, direct 15000, invoiced 3700; by-item and by-class
  breakdowns), exports (xlsx + csv), and RBAC (teacher sales 403,
  student own 200 / other 404, parent own 200 / other 404,
  anonymous 401, unknown id 404).
- Migrations `20261208174318_module8_inventory` and
  `20261208175627_module8_inventory_line_created_at` applied (9
  migrations in total); seed run twice (idempotent); counts verified
  by psql: 5 items, 12 variants, 3 purchases, 2 sales, 15 movements,
  1 INVENTORY invoice line; Ayesha Khan's December invoice
  INV-2026-0002 is 14900; BK-ENG-G2 stock 2 ≤ threshold 5 (the only
  low-stock variant).
- `nest build` and `next build`: **pass** (all 11 inventory routes in
  the build output: `/inventory`, `/inventory/[id]`, `/inventory/new`,
  `/inventory/low-stock`, `/inventory/purchases`,
  `/inventory/purchases/[id]`, `/inventory/purchases/new`,
  `/inventory/reports`, `/inventory/sales`, `/inventory/sales/[id]`,
  `/inventory/sales/new`).
- Boot smoke test of the built API (`node dist/main.js`, from
  `apps/api`): health/live 200, health/ready 200, login 200,
  `GET /inventory/items` 200, `GET /inventory/low-stock` 200
  (BK-ENG-G2, stock 2), `GET /inventory/reports/valuation` 200
  (179600, 102 units), Swagger 200 (with `SWAGGER_ENABLED=true`).
- Docker Compose is **not** verified in this sandbox (Docker unavailable).

### Bugs found and fixed during Module 8 verification

1. **Invoice charge attached to the wrong month's invoice** (real
   service bug, found by the e2e suite): `findOpenInvoice` picked
   the latest open invoice by period, so once a January invoice
   existed a December sale was charged to January — the e2e
   void-after-paid test then failed paying the December invoice
   (12200 against a 10000 outstanding → overpayment 400).
   Fixed by making the lookup period-aware: prefer the open invoice
   for the sale's own month, else the latest open invoice on or
   before that month, else the earliest after it. A new unit test
   pins it (December sale with both a December and a January invoice
   open attaches to December).
2. **Unit-spec mock gap — purchase create**: the mocked
   `inventoryPurchase.create` returned lines without the `variant`
   include the real Prisma query provides, so `toPublicPurchase`
   crashed reading `l.variant.name`. Fixed the mock to include the
   variant + item shape. (Test bug, not a service bug.)
3. **Unit-spec mock gap — invoice lookup**: after fix 1 the service
   calls `tx.invoice.findMany` instead of `findFirst`; the tx mock
   only had `findFirst`. The first edit accidentally added `findMany`
   to the Prisma mock instead of the tx mock (both lines looked
   identical) — fixed by targeting the tx mock. (Test bug.)
4. **Web typecheck error**: `result.variants[0].id` in the item
   detail page tripped `noUncheckedIndexedAccess`. Fixed with an
   explicit `firstVariant` guard.
5. **Smoke-test process handling** (lesson, not a code bug): killing
   the smoke server by the PID file killed the shell wrapper, not
   the node process — the first server stayed on port 3001 and the
   second run died with EADDRINUSE. Kill the node PID itself
   (found via `ss -ltnp` / `ps`). Also: the health probes are
   `/api/v1/health/live` and `/api/v1/health/ready` (bare
   `/api/v1/health` is 404), and Swagger is disabled in production
   unless `SWAGGER_ENABLED=true`.
6. **Earlier in the module** (recorded from the build handoff):
   the two line models were created without `createdAt`, which the
   service needs to order lines — fixed with the second migration
   rather than editing the applied one; a splice during editing
   dropped `adjustStock`'s closing brace (typecheck caught it);
   the seed's low-stock fixture needed fixing so exactly one variant
   sits at/below threshold; and the VM was replaced during Module 8
   work, so PostgreSQL 16 was reinstalled from cached debs, the
   `sms` role and both databases recreated from `.env`, and all
   migrations re-applied with the seed re-run before continuing.

## Open follow-ups (not built in this module)

- The inventory pages have not had a live browser click-through yet
  (built and typechecked only — same standing note as the fees,
  teachers and expenses pages).
- Recharts is still not installed; the dashboard (Module 11) will
  need it for charts. The sales report's by-month series and the
  low-stock endpoint are the dashboard's inputs.
- Item images were not built (architecture does not require them).
