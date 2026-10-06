import Database from 'better-sqlite3';

export interface DailySalesBreakdownRow {
  business_date: string;
  transaction_count: number;
  sales_count: number;
  returns_count: number;
  subtotal_minor: number;
  discount_total_minor: number;
  tax_total_minor: number;
  grand_total_minor: number;
  return_amount_minor: number;
}

export interface SalesPeriodTotalsRow {
  transaction_count: number;
  sales_count: number;
  returns_count: number;
  subtotal_minor: number;
  discount_total_minor: number;
  tax_total_minor: number;
  grand_total_minor: number;
  return_amount_minor: number;
}

export interface PaymentMethodSummaryRow {
  payment_method_id: string;
  code: string;
  name: string;
  method_type: string;
  transaction_count: number;
  total_in_minor: number;
  total_out_minor: number;
}

export interface CashierSalesRow {
  user_id: string;
  username: string;
  display_name: string;
  transaction_count: number;
  sales_count: number;
  returns_count: number;
  subtotal_minor: number;
  discount_total_minor: number;
  tax_total_minor: number;
  grand_total_minor: number;
}

export interface ShiftReportRow {
  shift_id: string;
  branch_id: string;
  branch_name: string;
  device_id: string;
  user_id: string;
  cashier_name: string;
  business_date: string;
  opened_at: string;
  closed_at: string | null;
  status: 'OPEN' | 'CLOSED';
  opening_cash_minor: number;
  expected_cash_minor: number | null;
  actual_cash_minor: number | null;
  difference_minor: number | null;
  sales_cash_minor: number;
  refunds_cash_minor: number;
  cash_in_minor: number;
  cash_out_minor: number;
}

export interface ShiftMovementRow {
  id: string;
  shift_id: string;
  movement_type: string;
  amount: number;
  source_type: string | null;
  source_id: string | null;
  notes: string | null;
  created_at: string;
  creator_name: string;
}

export interface InventoryReportRow {
  variant_id: string;
  product_id: string;
  product_name: string;
  variant_name: string;
  sku: string | null;
  barcode: string | null;
  category_name: string | null;
  unit_code: string;
  unit_name: string;
  unit_scale: number;
  track_stock: number;
  branch_id: string;
  branch_name: string;
  quantity_base: number;
  average_cost_scaled: number | null;
  balance_updated_at: string | null;
}

export interface TaxSummaryRow {
  tax_code: string;
  tax_name: string;
  rate_basis_points: number;
  is_inclusive: number;
  sale_tax_base_minor: number;
  sale_tax_amount_minor: number;
  return_tax_base_minor: number;
  return_tax_amount_minor: number;
}

export interface GrossProfitItemRow {
  variant_id: string;
  product_name: string;
  variant_name: string;
  sku: string | null;
  category_name: string | null;
  net_quantity: number;
  gross_sales_minor: number;
  discount_amount_minor: number;
  net_revenue_minor: number;
  total_cogs_scaled: number;
}

export class ReportingRepository {
  constructor(private readonly db: Database.Database) {}

  /**
   * 1. Daily Sales & Sales by Period
   */
  getSalesPeriodReport(params: {
    organizationId: string;
    branchId?: string;
    startDate: string;
    endDate: string;
  }): { totals: SalesPeriodTotalsRow; daily: DailySalesBreakdownRow[] } {
    const branchFilter = params.branchId ? 'AND s.branch_id = ?' : '';
    const queryParams = params.branchId
      ? [params.organizationId, params.startDate, params.endDate, params.branchId]
      : [params.organizationId, params.startDate, params.endDate];

    // Aggregated totals
    const totalsQuery = `
      SELECT
        COUNT(*) as transaction_count,
        COALESCE(SUM(CASE WHEN s.sale_type = 'SALE' THEN 1 ELSE 0 END), 0) as sales_count,
        COALESCE(SUM(CASE WHEN s.sale_type = 'RETURN' THEN 1 ELSE 0 END), 0) as returns_count,
        COALESCE(SUM(s.subtotal), 0) as subtotal_minor,
        COALESCE(SUM(s.discount_total), 0) as discount_total_minor,
        COALESCE(SUM(s.tax_total), 0) as tax_total_minor,
        COALESCE(SUM(s.grand_total), 0) as grand_total_minor,
        COALESCE(SUM(CASE WHEN s.sale_type = 'RETURN' THEN s.grand_total ELSE 0 END), 0) as return_amount_minor
      FROM sales s
      WHERE s.organization_id = ?
        AND s.status = 'CLOSED'
        AND s.business_date >= ?
        AND s.business_date <= ?
        ${branchFilter}
    `;
    const totals = this.db.prepare(totalsQuery).get(...queryParams) as SalesPeriodTotalsRow;

    // Daily breakdown
    const dailyQuery = `
      SELECT
        s.business_date,
        COUNT(*) as transaction_count,
        COALESCE(SUM(CASE WHEN s.sale_type = 'SALE' THEN 1 ELSE 0 END), 0) as sales_count,
        COALESCE(SUM(CASE WHEN s.sale_type = 'RETURN' THEN 1 ELSE 0 END), 0) as returns_count,
        COALESCE(SUM(s.subtotal), 0) as subtotal_minor,
        COALESCE(SUM(s.discount_total), 0) as discount_total_minor,
        COALESCE(SUM(s.tax_total), 0) as tax_total_minor,
        COALESCE(SUM(s.grand_total), 0) as grand_total_minor,
        COALESCE(SUM(CASE WHEN s.sale_type = 'RETURN' THEN s.grand_total ELSE 0 END), 0) as return_amount_minor
      FROM sales s
      WHERE s.organization_id = ?
        AND s.status = 'CLOSED'
        AND s.business_date >= ?
        AND s.business_date <= ?
        ${branchFilter}
      GROUP BY s.business_date
      ORDER BY s.business_date ASC
    `;
    const daily = this.db.prepare(dailyQuery).all(...queryParams) as DailySalesBreakdownRow[];

    return { totals: totals || {
      transaction_count: 0,
      sales_count: 0,
      returns_count: 0,
      subtotal_minor: 0,
      discount_total_minor: 0,
      tax_total_minor: 0,
      grand_total_minor: 0,
      return_amount_minor: 0
    }, daily };
  }

  /**
   * 2. Payment Methods Summary
   */
  getPaymentMethodsReport(params: {
    organizationId: string;
    branchId?: string;
    startDate: string;
    endDate: string;
  }): PaymentMethodSummaryRow[] {
    const branchFilter = params.branchId ? 'AND s.branch_id = ?' : '';
    const query = `
      SELECT
        pm.id as payment_method_id,
        pm.code,
        pm.name,
        pm.method_type,
        COUNT(p.id) as transaction_count,
        COALESCE(SUM(CASE WHEN p.direction = 'IN' THEN p.amount_applied ELSE 0 END), 0) as total_in_minor,
        COALESCE(SUM(CASE WHEN p.direction = 'OUT' THEN p.amount_applied ELSE 0 END), 0) as total_out_minor
      FROM payment_methods pm
      LEFT JOIN payments p ON p.payment_method_id = pm.id
      LEFT JOIN sales s ON p.sale_id = s.id 
        AND s.status = 'CLOSED'
        AND s.business_date >= ?
        AND s.business_date <= ?
        ${branchFilter}
      WHERE pm.organization_id = ? AND pm.is_active = 1
      GROUP BY pm.id, pm.code, pm.name, pm.method_type
      ORDER BY total_in_minor DESC
    `;
    const queryParams = params.branchId
      ? [params.startDate, params.endDate, params.branchId, params.organizationId]
      : [params.startDate, params.endDate, params.organizationId];

    return this.db.prepare(query).all(...queryParams) as PaymentMethodSummaryRow[];
  }

  /**
   * 3. Cashier Sales Report
   */
  getCashierSalesReport(params: {
    organizationId: string;
    branchId?: string;
    startDate: string;
    endDate: string;
  }): CashierSalesRow[] {
    const branchFilter = params.branchId ? 'AND s.branch_id = ?' : '';
    const query = `
      SELECT
        u.id as user_id,
        u.username,
        u.display_name,
        COUNT(s.id) as transaction_count,
        COALESCE(SUM(CASE WHEN s.sale_type = 'SALE' THEN 1 ELSE 0 END), 0) as sales_count,
        COALESCE(SUM(CASE WHEN s.sale_type = 'RETURN' THEN 1 ELSE 0 END), 0) as returns_count,
        COALESCE(SUM(s.subtotal), 0) as subtotal_minor,
        COALESCE(SUM(s.discount_total), 0) as discount_total_minor,
        COALESCE(SUM(s.tax_total), 0) as tax_total_minor,
        COALESCE(SUM(s.grand_total), 0) as grand_total_minor
      FROM users u
      JOIN sales s ON s.user_id = u.id
      WHERE s.organization_id = ?
        AND s.status = 'CLOSED'
        AND s.business_date >= ?
        AND s.business_date <= ?
        ${branchFilter}
      GROUP BY u.id, u.username, u.display_name
      ORDER BY grand_total_minor DESC
    `;
    const queryParams = params.branchId
      ? [params.organizationId, params.startDate, params.endDate, params.branchId]
      : [params.organizationId, params.startDate, params.endDate];

    return this.db.prepare(query).all(...queryParams) as CashierSalesRow[];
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
  }): ShiftReportRow[] {
    const conditions: string[] = ['b.organization_id = ?'];
    const queryParams: any[] = [params.organizationId];

    if (params.branchId) {
      conditions.push('sh.branch_id = ?');
      queryParams.push(params.branchId);
    }
    if (params.shiftId) {
      conditions.push('sh.id = ?');
      queryParams.push(params.shiftId);
    }
    if (params.startDate) {
      conditions.push('sh.business_date >= ?');
      queryParams.push(params.startDate);
    }
    if (params.endDate) {
      conditions.push('sh.business_date <= ?');
      queryParams.push(params.endDate);
    }

    const query = `
      SELECT
        sh.id as shift_id,
        sh.branch_id,
        b.name as branch_name,
        sh.device_id,
        sh.user_id,
        u.display_name as cashier_name,
        sh.opening_cash as opening_cash_minor,
        sh.expected_cash as expected_cash_minor,
        sh.actual_cash as actual_cash_minor,
        sh.difference as difference_minor,
        sh.status,
        sh.opened_at,
        sh.closed_at,
        sh.business_date,
        COALESCE((
          SELECT SUM(cm.amount)
          FROM cash_movements cm
          WHERE cm.shift_id = sh.id AND cm.movement_type = 'SALE'
        ), 0) as sales_cash_minor,
        COALESCE((
          SELECT SUM(cm.amount)
          FROM cash_movements cm
          WHERE cm.shift_id = sh.id AND cm.movement_type = 'REFUND'
        ), 0) as refunds_cash_minor,
        COALESCE((
          SELECT SUM(cm.amount)
          FROM cash_movements cm
          WHERE cm.shift_id = sh.id AND cm.movement_type IN ('CASH_IN', 'ADJUSTMENT') AND cm.amount > 0
        ), 0) as cash_in_minor,
        COALESCE((
          SELECT SUM(cm.amount)
          FROM cash_movements cm
          WHERE cm.shift_id = sh.id AND cm.movement_type IN ('CASH_OUT', 'EXPENSE') AND cm.amount > 0
        ), 0) as cash_out_minor
      FROM shifts sh
      JOIN branches b ON sh.branch_id = b.id
      JOIN users u ON sh.user_id = u.id
      WHERE ${conditions.join(' AND ')}
      ORDER BY sh.opened_at DESC
      LIMIT 100
    `;

    return this.db.prepare(query).all(...queryParams) as ShiftReportRow[];
  }

  getShiftMovements(shiftId: string): ShiftMovementRow[] {
    const query = `
      SELECT
        cm.id,
        cm.shift_id,
        cm.movement_type,
        cm.amount,
        cm.source_type,
        cm.source_id,
        cm.notes,
        cm.created_at,
        u.display_name as creator_name
      FROM cash_movements cm
      JOIN users u ON cm.created_by = u.id
      WHERE cm.shift_id = ?
      ORDER BY cm.created_at ASC
    `;
    return this.db.prepare(query).all(shiftId) as ShiftMovementRow[];
  }

  /**
   * 5. Inventory & Low Stock Report
   */
  getInventoryReport(params: {
    organizationId: string;
    branchId?: string;
    categoryId?: string;
    lowStockOnly?: boolean;
  }): InventoryReportRow[] {
    const conditions: string[] = [
      'p.organization_id = ?',
      'p.is_active = 1',
      'pv.is_active = 1',
      'b.status = \'ACTIVE\''
    ];
    const queryParams: any[] = [params.organizationId];

    if (params.branchId) {
      conditions.push('b.id = ?');
      queryParams.push(params.branchId);
    }
    if (params.categoryId) {
      conditions.push('p.category_id = ?');
      queryParams.push(params.categoryId);
    }

    const query = `
      SELECT
        pv.id as variant_id,
        p.id as product_id,
        p.name as product_name,
        pv.name as variant_name,
        pv.sku,
        (SELECT vp.barcode FROM variant_packagings vp WHERE vp.variant_id = pv.id AND vp.is_active = 1 LIMIT 1) as barcode,
        c.name as category_name,
        u.code as unit_code,
        u.name as unit_name,
        u.scale as unit_scale,
        pv.track_stock,
        b.id as branch_id,
        b.name as branch_name,
        COALESCE(sb.quantity_base, 0) as quantity_base,
        sb.average_cost_scaled,
        sb.updated_at as balance_updated_at
      FROM product_variants pv
      JOIN products p ON pv.product_id = p.id
      LEFT JOIN categories c ON p.category_id = c.id
      JOIN units u ON pv.base_unit_id = u.id
      CROSS JOIN branches b ON b.organization_id = p.organization_id
      LEFT JOIN stock_balances sb ON sb.variant_id = pv.id AND sb.branch_id = b.id
      WHERE ${conditions.join(' AND ')}
      ORDER BY p.name ASC, pv.name ASC
    `;

    return this.db.prepare(query).all(...queryParams) as InventoryReportRow[];
  }

  /**
   * 6. Tax Summary Report
   */
  getTaxSummaryReport(params: {
    organizationId: string;
    branchId?: string;
    startDate: string;
    endDate: string;
  }): TaxSummaryRow[] {
    const branchFilter = params.branchId ? 'AND s.branch_id = ?' : '';
    const query = `
      SELECT
        sit.tax_code_snapshot as tax_code,
        sit.tax_name_snapshot as tax_name,
        sit.rate_basis_points,
        sit.is_inclusive,
        COALESCE(SUM(CASE WHEN s.sale_type = 'SALE' THEN sit.tax_base ELSE 0 END), 0) as sale_tax_base_minor,
        COALESCE(SUM(CASE WHEN s.sale_type = 'SALE' THEN sit.tax_amount ELSE 0 END), 0) as sale_tax_amount_minor,
        COALESCE(SUM(CASE WHEN s.sale_type = 'RETURN' THEN sit.tax_base ELSE 0 END), 0) as return_tax_base_minor,
        COALESCE(SUM(CASE WHEN s.sale_type = 'RETURN' THEN sit.tax_amount ELSE 0 END), 0) as return_tax_amount_minor
      FROM sale_item_taxes sit
      JOIN sale_items si ON sit.sale_item_id = si.id
      JOIN sales s ON si.sale_id = s.id
      WHERE s.organization_id = ?
        AND s.status = 'CLOSED'
        AND s.business_date >= ?
        AND s.business_date <= ?
        ${branchFilter}
      GROUP BY sit.tax_code_snapshot, sit.tax_name_snapshot, sit.rate_basis_points, sit.is_inclusive
      ORDER BY sit.rate_basis_points DESC
    `;
    const queryParams = params.branchId
      ? [params.organizationId, params.startDate, params.endDate, params.branchId]
      : [params.organizationId, params.startDate, params.endDate];

    return this.db.prepare(query).all(...queryParams) as TaxSummaryRow[];
  }

  /**
   * 7. Gross Profit Report (using Phase 1 historical WAC costing)
   */
  getGrossProfitReport(params: {
    organizationId: string;
    branchId?: string;
    startDate: string;
    endDate: string;
  }): GrossProfitItemRow[] {
    const branchFilter = params.branchId ? 'AND s.branch_id = ?' : '';
    const query = `
      SELECT
        si.variant_id,
        si.product_name_snapshot as product_name,
        si.variant_name_snapshot as variant_name,
        si.sku_snapshot as sku,
        c.name as category_name,
        COALESCE(SUM(CASE WHEN s.sale_type = 'SALE' THEN si.quantity ELSE -si.quantity END), 0) as net_quantity,
        COALESCE(SUM(CASE WHEN s.sale_type = 'SALE' THEN si.gross_line_amount ELSE -si.gross_line_amount END), 0) as gross_sales_minor,
        COALESCE(SUM(CASE WHEN s.sale_type = 'SALE' THEN si.discount_amount ELSE -si.discount_amount END), 0) as discount_amount_minor,
        COALESCE(SUM(CASE WHEN s.sale_type = 'SALE' THEN (si.gross_line_amount - si.discount_amount) ELSE -(si.gross_line_amount - si.discount_amount) END), 0) as net_revenue_minor,
        COALESCE(SUM(CASE WHEN s.sale_type = 'SALE' THEN COALESCE(si.cogs_total_scaled, 0) ELSE -COALESCE(si.cogs_total_scaled, 0) END), 0) as total_cogs_scaled
      FROM sale_items si
      JOIN sales s ON si.sale_id = s.id
      LEFT JOIN product_variants pv ON si.variant_id = pv.id
      LEFT JOIN products p ON pv.product_id = p.id
      LEFT JOIN categories c ON p.category_id = c.id
      WHERE s.organization_id = ?
        AND s.status = 'CLOSED'
        AND s.business_date >= ?
        AND s.business_date <= ?
        ${branchFilter}
      GROUP BY si.variant_id, si.product_name_snapshot, si.variant_name_snapshot, si.sku_snapshot, c.name
      ORDER BY net_revenue_minor DESC
    `;
    const queryParams = params.branchId
      ? [params.organizationId, params.startDate, params.endDate, params.branchId]
      : [params.organizationId, params.startDate, params.endDate];

    return this.db.prepare(query).all(...queryParams) as GrossProfitItemRow[];
  }
}
