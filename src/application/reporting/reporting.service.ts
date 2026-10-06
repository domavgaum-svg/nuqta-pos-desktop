import { ReportingRepository } from '../../infrastructure/repositories/reporting.repository.js';
import { Money } from '../../domain/common/money.js';
import { InventoryCost } from '../../domain/common/cost.js';

export interface SalesReportParams {
  organizationId: string;
  branchId?: string;
  startDate: string;
  endDate: string;
}

export interface SalesSummaryReportDto {
  period: {
    startDate: string;
    endDate: string;
  };
  totals: {
    transactionCount: number;
    salesCount: number;
    returnsCount: number;
    subtotalMinor: number;
    discountTotalMinor: number;
    taxTotalMinor: number;
    grandTotalMinor: number;
    returnAmountMinor: number;
    averageTransactionValueMinor: number;
  };
  daily: Array<{
    date: string;
    transactionCount: number;
    salesCount: number;
    returnsCount: number;
    subtotalMinor: number;
    discountTotalMinor: number;
    taxTotalMinor: number;
    grandTotalMinor: number;
    returnAmountMinor: number;
  }>;
}

export interface PaymentMethodsReportDto {
  period: {
    startDate: string;
    endDate: string;
  };
  totalInMinor: number;
  totalOutMinor: number;
  netTotalMinor: number;
  methods: Array<{
    paymentMethodId: string;
    code: string;
    name: string;
    methodType: string;
    transactionCount: number;
    totalInMinor: number;
    totalOutMinor: number;
    netAmountMinor: number;
    percentage: number;
  }>;
}

export interface CashierSalesReportDto {
  period: {
    startDate: string;
    endDate: string;
  };
  cashiers: Array<{
    userId: string;
    username: string;
    displayName: string;
    transactionCount: number;
    salesCount: number;
    returnsCount: number;
    subtotalMinor: number;
    discountTotalMinor: number;
    taxTotalMinor: number;
    grandTotalMinor: number;
    averageTicketMinor: number;
  }>;
  overall: {
    totalTransactions: number;
    totalGrandMinor: number;
  };
}

export interface ShiftReportItemDto {
  shiftId: string;
  branchId: string;
  branchName: string;
  deviceId: string;
  userId: string;
  cashierName: string;
  businessDate: string;
  openedAt: string;
  closedAt: string | null;
  status: 'OPEN' | 'CLOSED';
  openingCashMinor: number;
  salesCashMinor: number;
  refundsCashMinor: number;
  cashInMinor: number;
  cashOutMinor: number;
  expectedCashMinor: number | null;
  actualCashMinor: number | null;
  differenceMinor: number | null;
}

export interface ShiftDetailDto {
  shift: ShiftReportItemDto;
  movements: Array<{
    id: string;
    movementType: string;
    amountMinor: number;
    sourceType: string | null;
    sourceId: string | null;
    notes: string | null;
    createdAt: string;
    creatorName: string;
  }>;
}

export interface InventoryReportDto {
  summary: {
    totalItems: number;
    lowStockCount: number;
    outOfStockCount: number;
    totalValuationMinor: number;
  };
  items: Array<{
    variantId: string;
    productId: string;
    productName: string;
    variantName: string;
    sku: string | null;
    barcode: string | null;
    categoryName: string | null;
    unitCode: string;
    unitName: string;
    unitScale: number;
    trackStock: boolean;
    branchId: string;
    branchName: string;
    quantityBase: number;
    quantityDisplay: number;
    averageUnitCostMinor: number;
    totalValuationMinor: number;
    isLowStock: boolean;
    isOutOfStock: boolean;
  }>;
}

export interface TaxSummaryReportDto {
  period: {
    startDate: string;
    endDate: string;
  };
  overall: {
    totalTaxableBaseMinor: number;
    totalTaxAmountMinor: number;
    netTaxTotalMinor: number;
  };
  taxes: Array<{
    taxCode: string;
    taxName: string;
    rateBasisPoints: number;
    ratePercent: number;
    isInclusive: boolean;
    saleTaxBaseMinor: number;
    saleTaxAmountMinor: number;
    returnTaxBaseMinor: number;
    returnTaxAmountMinor: number;
    netTaxBaseMinor: number;
    netTaxAmountMinor: number;
  }>;
}

export interface GrossProfitReportDto {
  period: {
    startDate: string;
    endDate: string;
  };
  overall: {
    grossSalesMinor: number;
    discountTotalMinor: number;
    netRevenueMinor: number;
    totalCogsMinor: number;
    grossProfitMinor: number;
    marginPercent: number;
  };
  items: Array<{
    variantId: string;
    productName: string;
    variantName: string;
    sku: string | null;
    categoryName: string | null;
    netQuantity: number;
    grossSalesMinor: number;
    discountAmountMinor: number;
    netRevenueMinor: number;
    cogsMinor: number;
    grossProfitMinor: number;
    marginPercent: number;
  }>;
}

export class ReportingService {
  constructor(private readonly reportingRepo: ReportingRepository) {}

  /**
   * 1. Daily Sales & Sales by Period
   */
  getSalesSummary(params: SalesReportParams): SalesSummaryReportDto {
    const { totals, daily } = this.reportingRepo.getSalesPeriodReport(params);

    const grandTotal = new Money(totals.grand_total_minor);
    const atvMinor = totals.transaction_count > 0
      ? Math.round(grandTotal.minorUnits / totals.transaction_count)
      : 0;

    return {
      period: {
        startDate: params.startDate,
        endDate: params.endDate
      },
      totals: {
        transactionCount: totals.transaction_count,
        salesCount: totals.sales_count,
        returnsCount: totals.returns_count,
        subtotalMinor: totals.subtotal_minor,
        discountTotalMinor: totals.discount_total_minor,
        taxTotalMinor: totals.tax_total_minor,
        grandTotalMinor: totals.grand_total_minor,
        returnAmountMinor: totals.return_amount_minor,
        averageTransactionValueMinor: atvMinor
      },
      daily: daily.map(d => ({
        date: d.business_date,
        transactionCount: d.transaction_count,
        salesCount: d.sales_count,
        returnsCount: d.returns_count,
        subtotalMinor: d.subtotal_minor,
        discountTotalMinor: d.discount_total_minor,
        taxTotalMinor: d.tax_total_minor,
        grandTotalMinor: d.grand_total_minor,
        returnAmountMinor: d.return_amount_minor
      }))
    };
  }

  /**
   * 2. Payment Methods Summary
   */
  getPaymentMethodsSummary(params: SalesReportParams): PaymentMethodsReportDto {
    const rows = this.reportingRepo.getPaymentMethodsReport(params);

    let totalInMinor = 0;
    let totalOutMinor = 0;
    for (const r of rows) {
      totalInMinor += r.total_in_minor;
      totalOutMinor += r.total_out_minor;
    }
    const netTotalMinor = totalInMinor - totalOutMinor;

    const methods = rows.map(r => {
      const net = r.total_in_minor - r.total_out_minor;
      const pct = netTotalMinor > 0 ? Math.round((net / netTotalMinor) * 10000) / 100 : 0;
      return {
        paymentMethodId: r.payment_method_id,
        code: r.code,
        name: r.name,
        methodType: r.method_type,
        transactionCount: r.transaction_count,
        totalInMinor: r.total_in_minor,
        totalOutMinor: r.total_out_minor,
        netAmountMinor: net,
        percentage: pct
      };
    });

    return {
      period: {
        startDate: params.startDate,
        endDate: params.endDate
      },
      totalInMinor,
      totalOutMinor,
      netTotalMinor,
      methods
    };
  }

  /**
   * 3. Cashier Sales Report
   */
  getCashierSalesReport(params: SalesReportParams): CashierSalesReportDto {
    const rows = this.reportingRepo.getCashierSalesReport(params);

    let totalTransactions = 0;
    let totalGrandMinor = 0;

    const cashiers = rows.map(r => {
      totalTransactions += r.transaction_count;
      totalGrandMinor += r.grand_total_minor;
      const atv = r.transaction_count > 0 ? Math.round(r.grand_total_minor / r.transaction_count) : 0;
      return {
        userId: r.user_id,
        username: r.username,
        displayName: r.display_name,
        transactionCount: r.transaction_count,
        salesCount: r.sales_count,
        returnsCount: r.returns_count,
        subtotalMinor: r.subtotal_minor,
        discountTotalMinor: r.discount_total_minor,
        taxTotalMinor: r.tax_total_minor,
        grandTotalMinor: r.grand_total_minor,
        averageTicketMinor: atv
      };
    });

    return {
      period: {
        startDate: params.startDate,
        endDate: params.endDate
      },
      cashiers,
      overall: {
        totalTransactions,
        totalGrandMinor
      }
    };
  }

  /**
   * 4. Shift & Cash Drawer Report
   */
  getShiftsReport(params: {
    organizationId: string;
    branchId?: string;
    shiftId?: string;
    startDate?: string;
    endDate?: string;
  }): ShiftReportItemDto[] {
    const rows = this.reportingRepo.getShiftsReport(params);
    return rows.map(r => ({
      shiftId: r.shift_id,
      branchId: r.branch_id,
      branchName: r.branch_name,
      deviceId: r.device_id,
      userId: r.user_id,
      cashierName: r.cashier_name,
      businessDate: r.business_date,
      openedAt: r.opened_at,
      closedAt: r.closed_at,
      status: r.status,
      openingCashMinor: r.opening_cash_minor,
      salesCashMinor: r.sales_cash_minor,
      refundsCashMinor: r.refunds_cash_minor,
      cashInMinor: r.cash_in_minor,
      cashOutMinor: r.cash_out_minor,
      expectedCashMinor: r.expected_cash_minor,
      actualCashMinor: r.actual_cash_minor,
      differenceMinor: r.difference_minor
    }));
  }

  getShiftDetail(shiftId: string, organizationId: string): ShiftDetailDto | null {
    const shifts = this.getShiftsReport({ organizationId, shiftId });
    if (shifts.length === 0) return null;

    const shift = shifts[0];
    const movements = this.reportingRepo.getShiftMovements(shiftId);

    return {
      shift,
      movements: movements.map(m => ({
        id: m.id,
        movementType: m.movement_type,
        amountMinor: m.amount,
        sourceType: m.source_type,
        sourceId: m.source_id,
        notes: m.notes,
        createdAt: m.created_at,
        creatorName: m.creator_name
      }))
    };
  }

  /**
   * 5. Inventory & Low Stock Report
   */
  getInventoryReport(params: {
    organizationId: string;
    branchId?: string;
    categoryId?: string;
    lowStockOnly?: boolean;
    lowStockThreshold?: number;
  }): InventoryReportDto {
    const rows = this.reportingRepo.getInventoryReport(params);

    const defaultThreshold = params.lowStockThreshold ?? 5;
    let totalValuationMinor = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;

    const items = rows.map(r => {
      const scaleMultiplier = Math.pow(10, r.unit_scale);
      const qtyDisplay = r.quantity_base / scaleMultiplier;

      // Cost calculation using centralized InventoryCost
      let unitCostMinor = 0;
      let lineValuationMinor = 0;

      if (r.average_cost_scaled !== null && r.average_cost_scaled !== undefined) {
        const cost = InventoryCost.fromScaled(r.average_cost_scaled);
        unitCostMinor = cost.toMoney().minorUnits;
        // Total valuation = cost per base unit * quantity in base units
        // Since cost is scaled by COST_SCALE (1000):
        const totalScaledCost = BigInt(Math.trunc(r.average_cost_scaled)) * BigInt(r.quantity_base);
        lineValuationMinor = Math.max(0, InventoryCost.fromScaled(totalScaledCost).toMoney().minorUnits);
      }

      totalValuationMinor += lineValuationMinor;

      const isOutOfStock = r.track_stock === 1 && r.quantity_base <= 0;
      const isLowStock = r.track_stock === 1 && (isOutOfStock || qtyDisplay <= defaultThreshold);

      if (isOutOfStock) outOfStockCount++;
      if (isLowStock) lowStockCount++;

      return {
        variantId: r.variant_id,
        productId: r.product_id,
        productName: r.product_name,
        variantName: r.variant_name,
        sku: r.sku,
        barcode: r.barcode,
        categoryName: r.category_name,
        unitCode: r.unit_code,
        unitName: r.unit_name,
        unitScale: r.unit_scale,
        trackStock: r.track_stock === 1,
        branchId: r.branch_id,
        branchName: r.branch_name,
        quantityBase: r.quantity_base,
        quantityDisplay: qtyDisplay,
        averageUnitCostMinor: unitCostMinor,
        totalValuationMinor: lineValuationMinor,
        isLowStock,
        isOutOfStock
      };
    });

    const filteredItems = params.lowStockOnly ? items.filter(i => i.isLowStock) : items;

    return {
      summary: {
        totalItems: items.length,
        lowStockCount,
        outOfStockCount,
        totalValuationMinor
      },
      items: filteredItems
    };
  }

  /**
   * 6. Tax Summary Report
   */
  getTaxSummaryReport(params: SalesReportParams): TaxSummaryReportDto {
    const rows = this.reportingRepo.getTaxSummaryReport(params);

    let totalTaxableBaseMinor = 0;
    let totalTaxAmountMinor = 0;
    let netTaxTotalMinor = 0;

    const taxes = rows.map(r => {
      const netTaxBase = r.sale_tax_base_minor - r.return_tax_base_minor;
      const netTaxAmount = r.sale_tax_amount_minor - r.return_tax_amount_minor;

      totalTaxableBaseMinor += netTaxBase;
      totalTaxAmountMinor += r.sale_tax_amount_minor;
      netTaxTotalMinor += netTaxAmount;

      return {
        taxCode: r.tax_code,
        taxName: r.tax_name,
        rateBasisPoints: r.rate_basis_points,
        ratePercent: r.rate_basis_points / 100,
        isInclusive: r.is_inclusive === 1,
        saleTaxBaseMinor: r.sale_tax_base_minor,
        saleTaxAmountMinor: r.sale_tax_amount_minor,
        returnTaxBaseMinor: r.return_tax_base_minor,
        returnTaxAmountMinor: r.return_tax_amount_minor,
        netTaxBaseMinor: netTaxBase,
        netTaxAmountMinor: netTaxAmount
      };
    });

    return {
      period: {
        startDate: params.startDate,
        endDate: params.endDate
      },
      overall: {
        totalTaxableBaseMinor,
        totalTaxAmountMinor,
        netTaxTotalMinor
      },
      taxes
    };
  }

  /**
   * 7. Gross Profit Report (using Phase 1 WAC costing)
   */
  getGrossProfitReport(params: SalesReportParams): GrossProfitReportDto {
    const rows = this.reportingRepo.getGrossProfitReport(params);

    let grossSalesMinor = 0;
    let discountTotalMinor = 0;
    let netRevenueMinor = 0;
    let totalCogsMinor = 0;

    const items = rows.map(r => {
      // COGS from immutable WAC snapshot
      const cogsCost = InventoryCost.fromScaled(r.total_cogs_scaled);
      const itemCogsMinor = cogsCost.toMoney().minorUnits;

      const grossProfitMinor = r.net_revenue_minor - itemCogsMinor;
      const marginPct = r.net_revenue_minor > 0
        ? Math.round(((grossProfitMinor / r.net_revenue_minor) * 10000)) / 100
        : 0;

      grossSalesMinor += r.gross_sales_minor;
      discountTotalMinor += r.discount_amount_minor;
      netRevenueMinor += r.net_revenue_minor;
      totalCogsMinor += itemCogsMinor;

      return {
        variantId: r.variant_id,
        productName: r.product_name,
        variantName: r.variant_name,
        sku: r.sku,
        categoryName: r.category_name,
        netQuantity: r.net_quantity,
        grossSalesMinor: r.gross_sales_minor,
        discountAmountMinor: r.discount_amount_minor,
        netRevenueMinor: r.net_revenue_minor,
        cogsMinor: itemCogsMinor,
        grossProfitMinor,
        marginPercent: marginPct
      };
    });

    const totalProfitMinor = netRevenueMinor - totalCogsMinor;
    const overallMarginPct = netRevenueMinor > 0
      ? Math.round(((totalProfitMinor / netRevenueMinor) * 10000)) / 100
      : 0;

    return {
      period: {
        startDate: params.startDate,
        endDate: params.endDate
      },
      overall: {
        grossSalesMinor,
        discountTotalMinor,
        netRevenueMinor,
        totalCogsMinor,
        grossProfitMinor: totalProfitMinor,
        marginPercent: overallMarginPct
      },
      items
    };
  }
}
