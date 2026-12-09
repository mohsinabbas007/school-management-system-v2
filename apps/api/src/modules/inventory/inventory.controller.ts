import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { InventoryService } from './inventory.service';
import {
  AdjustStockDto,
  CreateInventoryItemDto,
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

const MANAGERS = ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT'] as const;
const STOCK_READERS = ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'TEACHER'] as const;
const ALL_ROLES = ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'TEACHER', 'STUDENT', 'PARENT'] as const;

@ApiTags('Inventory')
@ApiBearerAuth()
@Controller('inventory')
@UseGuards(RolesGuard)
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  // ── Items & variants ────────────────────────────────────────────────────

  @Post('items')
  @Roles(...MANAGERS)
  @ApiOperation({ summary: 'Create an inventory item with at least one variant' })
  async createItem(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateInventoryItemDto) {
    return this.inventory.createItem(user, dto);
  }

  @Get('items/export')
  @Roles(...MANAGERS)
  @ApiOperation({ summary: 'Export the item catalogue (Excel or CSV)' })
  async exportItems(@CurrentUser() user: AuthenticatedUser, @Res() res: Response) {
    const result = await this.inventory.exportItems(user);
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.send(result.buffer);
  }

  @Get('items')
  @Roles(...STOCK_READERS)
  @ApiOperation({ summary: 'List items with derived stock (teachers: stock levels only)' })
  async listItems(@CurrentUser() user: AuthenticatedUser, @Query() query: InventoryItemQueryDto) {
    return this.inventory.listItems(user, query);
  }

  @Get('items/:id')
  @Roles(...STOCK_READERS)
  @ApiOperation({ summary: 'One item with its variants and derived stock' })
  async getItem(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.inventory.getItem(user, id);
  }

  @Patch('items/:id')
  @Roles(...MANAGERS)
  @ApiOperation({ summary: 'Update an item (including deactivation)' })
  async updateItem(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateInventoryItemDto,
  ) {
    return this.inventory.updateItem(user, id, dto);
  }

  @Post('items/:id/variants')
  @Roles(...MANAGERS)
  @ApiOperation({ summary: 'Add a variant (size/edition) to an item' })
  async createVariant(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: CreateVariantDto,
  ) {
    return this.inventory.createVariant(user, id, dto);
  }

  @Patch('variants/:id')
  @Roles(...MANAGERS)
  @ApiOperation({ summary: 'Update a variant (price, threshold, SKU, activation)' })
  async updateVariant(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateVariantDto,
  ) {
    return this.inventory.updateVariant(user, id, dto);
  }

  // ── Stock movements, adjustments & low stock ────────────────────────────

  @Get('movements')
  @Roles(...STOCK_READERS)
  @ApiOperation({ summary: 'Stock-movement ledger (filter by variant, item, type, dates)' })
  async listMovements(
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page?: number,
    @Query('pageSize') pageSize?: number,
    @Query('variantId') variantId?: string,
    @Query('itemId') itemId?: string,
    @Query('type') type?: 'PURCHASE' | 'SALE' | 'ISSUE' | 'RETURN' | 'ADJUSTMENT',
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const MOVEMENT_TYPES = ['PURCHASE', 'SALE', 'ISSUE', 'RETURN', 'ADJUSTMENT'] as const;
    if (type && !MOVEMENT_TYPES.includes(type)) {
      throw new BadRequestException(`Unknown movement type: ${type}`);
    }
    return this.inventory.listMovements(user, {
      page: page === undefined ? undefined : Number(page),
      pageSize: pageSize === undefined ? undefined : Number(pageSize),
      variantId,
      itemId,
      type,
      from,
      to,
    });
  }

  @Get('low-stock')
  @Roles(...STOCK_READERS)
  @ApiOperation({ summary: 'Variants at or below their low-stock threshold (dashboard feed)' })
  async lowStock(@CurrentUser() user: AuthenticatedUser) {
    return this.inventory.lowStock(user);
  }

  @Post('adjustments')
  @Roles(...MANAGERS)
  @ApiOperation({ summary: 'Manual stock adjustment (positive or negative, with a reason)' })
  async adjustStock(@CurrentUser() user: AuthenticatedUser, @Body() dto: AdjustStockDto) {
    return this.inventory.adjustStock(user, dto);
  }

  // ── Purchases ───────────────────────────────────────────────────────────

  @Post('purchases')
  @Roles(...MANAGERS)
  @ApiOperation({ summary: 'Create a purchase order from a vendor (PENDING — no stock yet)' })
  async createPurchase(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreatePurchaseDto) {
    return this.inventory.createPurchase(user, dto);
  }

  @Get('purchases')
  @Roles(...MANAGERS)
  @ApiOperation({ summary: 'List purchase orders' })
  async listPurchases(@CurrentUser() user: AuthenticatedUser, @Query() query: PurchaseQueryDto) {
    return this.inventory.listPurchases(user, query);
  }

  @Get('purchases/:id')
  @Roles(...MANAGERS)
  @ApiOperation({ summary: 'One purchase order with its lines' })
  async getPurchase(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.inventory.getPurchase(user, id);
  }

  @Post('purchases/:id/receive')
  @Roles(...MANAGERS)
  @ApiOperation({ summary: 'Receive a purchase — stock increases and last purchase costs update' })
  async receivePurchase(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.inventory.receivePurchase(user, id);
  }

  @Post('purchases/:id/cancel')
  @Roles(...MANAGERS)
  @ApiOperation({ summary: 'Cancel a pending purchase (received purchases cannot be cancelled)' })
  async cancelPurchase(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.inventory.cancelPurchase(user, id);
  }

  // ── Sales / issues ──────────────────────────────────────────────────────

  @Post('sales')
  @Roles(...MANAGERS)
  @ApiOperation({ summary: 'Sell or issue stock to a student (direct payment or invoice charge)' })
  async createSale(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateSaleDto) {
    return this.inventory.createSale(user, dto);
  }

  @Get('sales')
  @Roles(...ALL_ROLES)
  @ApiOperation({ summary: 'List sales (scoped: students/parents see only their own)' })
  async listSales(@CurrentUser() user: AuthenticatedUser, @Query() query: SaleQueryDto) {
    return this.inventory.listSales(user, query);
  }

  @Get('sales/:id')
  @Roles(...ALL_ROLES)
  @ApiOperation({ summary: 'One sale with its lines and invoice charge' })
  async getSale(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.inventory.getSale(user, id);
  }

  @Get('sales/:id/invoice')
  @Roles(...ALL_ROLES)
  @ApiOperation({ summary: 'Download a sale’s invoice as a real PDF (generated on demand when missing)' })
  async downloadSaleInvoice(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const result = await this.inventory.downloadSaleInvoice(user, id);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${result.filename}"`,
    });
    res.send(result.buffer);
  }

  @Post('sales/:id/void')
  @Roles(...MANAGERS)
  @ApiOperation({ summary: 'Void a sale — stock returns via a RETURN movement, invoice charge reverses' })
  async voidSale(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: VoidSaleDto,
  ) {
    return this.inventory.voidSale(user, id, dto);
  }

  // ── Reports ─────────────────────────────────────────────────────────────

  @Get('reports/valuation')
  @Roles(...MANAGERS)
  @ApiOperation({ summary: 'Inventory valuation: stock on hand × last purchase cost' })
  async valuationReport(@CurrentUser() user: AuthenticatedUser) {
    return this.inventory.valuationReport(user);
  }

  @Get('reports/sales')
  @Roles(...MANAGERS)
  @ApiOperation({ summary: 'Sales report: totals plus by-item, by-class and by-month breakdowns' })
  async salesReport(@CurrentUser() user: AuthenticatedUser, @Query() query: SalesReportQueryDto) {
    return this.inventory.salesReport(user, query);
  }

  @Get('reports/sales/export')
  @Roles(...MANAGERS)
  @ApiOperation({ summary: 'Export the sales report (Excel or CSV)' })
  async exportSalesReport(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: InventoryExportQueryDto,
    @Res() res: Response,
  ) {
    const result = await this.inventory.exportSalesReport(user, query);
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.send(result.buffer);
  }
}
