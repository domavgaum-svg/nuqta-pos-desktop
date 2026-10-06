import { describe, it, expect } from 'vitest';
import { ReportingService } from '../../src/application/reporting/reporting.service.js';
import { ReportingRepository } from '../../src/infrastructure/repositories/reporting.repository.js';

describe('Unit: ReportingService (Phase 8)', () => {
  const createMockRepo = (overrides: Partial<ReportingRepository> = {}): ReportingRepository => {
    return {
      getSalesPeriodReport: overrides.getSalesPeriodReport || (() => ({
        totals: {
          transaction_count: 0,
          sales_count: 0,
          returns_count: 0,
          subtotal_minor: 0,
          discount_total_minor: 0,
          tax_total_minor: 0,
          grand_total_minor: 0,
          return_amount_minor: 0
        },
        daily: []
      })),
      getPaymentMethodsReport: overrides.getPaymentMethodsReport || (() => []),
      getCashierSalesReport: overrides.getCashierSalesReport || (() => []),
      getShiftsReport: overrides.getShiftsReport || (() => []),
      getShiftMovements: overrides.getShiftMovements || (() => []),
      getInventoryReport: overrides.getInventoryReport || (() => []),
      getTaxSummaryReport: overrides.getTaxSummaryReport || (() => []),
      getGrossProfitReport: overrides.getGrossProfitReport || (() => []),
      ...overrides
    } as unknown as ReportingRepository;
  };

  describe('Sales Summary & ATV calculations', () => {
    it('correctly calculates average ticket value (ATV) without financial drift', () => {
      const mockRepo = createMockRepo({
        getSalesPeriodReport: () => ({
          totals: {
            transaction_count: 5,
            sales_count: 5,
            returns_count: 0,
            subtotal_minor: 100000,
            discount_total_minor: 10000,
            tax_total_minor: 12000,
            grand_total_minor: 90000, // 900.00 EGP
            return_amount_minor: 0
          },
          daily: [
            {
              business_date: '2026-10-01',
              transaction_count: 5,
              sales_count: 5,
              returns_count: 0,
              subtotal_minor: 100000,
              discount_total_minor: 10000,
              tax_total_minor: 12000,
              grand_total_minor: 90000,
              return_amount_minor: 0
            }
          ]
        })
      });

      const service = new ReportingService(mockRepo);
      const report = service.getSalesSummary({ organizationId: 'org_1', startDate: '2026-10-01', endDate: '2026-10-01' });

      // 90000 grand_total / 5 tickets = 18000 minor units (180.00 EGP)
      expect(report.totals.averageTransactionValueMinor).toBe(18000);
      expect(report.totals.grandTotalMinor).toBe(90000);
      expect(report.totals.transactionCount).toBe(5);
      expect(report.daily[0].date).toBe('2026-10-01');
    });

    it('handles 0 tickets safely without division by zero', () => {
      const mockRepo = createMockRepo();
      const service = new ReportingService(mockRepo);
      const report = service.getSalesSummary({ organizationId: 'org_1', startDate: '2026-10-01', endDate: '2026-10-01' });

      expect(report.totals.transactionCount).toBe(0);
      expect(report.totals.averageTransactionValueMinor).toBe(0);
    });
  });

  describe('Payment Methods breakdown & percentages', () => {
    it('calculates correct percentages for multiple payment methods', () => {
      const mockRepo = createMockRepo({
        getPaymentMethodsReport: () => [
          {
            payment_method_id: 'pm_1',
            code: 'CASH',
            name: 'Cash',
            method_type: 'CASH',
            transaction_count: 6,
            total_in_minor: 60000,
            total_out_minor: 0
          },
          {
            payment_method_id: 'pm_2',
            code: 'CARD',
            name: 'Card',
            method_type: 'CARD',
            transaction_count: 4,
            total_in_minor: 40000,
            total_out_minor: 0
          }
        ]
      });

      const service = new ReportingService(mockRepo);
      const report = service.getPaymentMethodsSummary({ organizationId: 'org_1', startDate: '2026-10-01', endDate: '2026-10-01' });

      expect(report.totalInMinor).toBe(100000);
      expect(report.netTotalMinor).toBe(100000);
      expect(report.methods[0].percentage).toBe(60);
      expect(report.methods[1].percentage).toBe(40);
    });
  });

  describe('Inventory Valuation & WAC Costing', () => {
    it('accurately converts scaled WAC costs and calculates inventory valuation', () => {
      const mockRepo = createMockRepo({
        getInventoryReport: () => [
          {
            variant_id: 'var_1',
            product_id: 'prod_1',
            product_name: 'Milk 1L',
            variant_name: '1L',
            sku: 'SKU001',
            barcode: '622001',
            category_name: 'Dairy',
            unit_code: 'PCS',
            unit_name: 'Pieces',
            unit_scale: 0,
            track_stock: 1,
            branch_id: 'br_1',
            branch_name: 'Main',
            quantity_base: 10,
            average_cost_scaled: 2500000, // 25.00 EGP = 2500 piastres * 1000
            balance_updated_at: '2026-10-01'
          },
          {
            variant_id: 'var_2',
            product_id: 'prod_2',
            product_name: 'Bread',
            variant_name: 'Standard',
            sku: 'SKU002',
            barcode: '622002',
            category_name: 'Bakery',
            unit_code: 'PCS',
            unit_name: 'Pieces',
            unit_scale: 0,
            track_stock: 1,
            branch_id: 'br_1',
            branch_name: 'Main',
            quantity_base: 20,
            average_cost_scaled: 500000, // 5.00 EGP = 500 piastres * 1000
            balance_updated_at: '2026-10-01'
          }
        ]
      });

      const service = new ReportingService(mockRepo);
      const report = service.getInventoryReport({ organizationId: 'org_1' });

      expect(report.summary.totalItems).toBe(2);
      expect(report.items[0].averageUnitCostMinor).toBe(2500); // 25.00 EGP
      expect(report.items[0].totalValuationMinor).toBe(25000); // 10 * 25.00 = 250.00 EGP (25000 minor)

      expect(report.items[1].averageUnitCostMinor).toBe(500); // 5.00 EGP
      expect(report.items[1].totalValuationMinor).toBe(10000); // 20 * 5.00 = 100.00 EGP (10000 minor)

      expect(report.summary.totalValuationMinor).toBe(35000); // 350.00 EGP total
      expect(report.summary.lowStockCount).toBe(0);
    });

    it('identifies items below or at reorder point', () => {
      const mockRepo = createMockRepo({
        getInventoryReport: () => [
          {
            variant_id: 'var_1',
            product_id: 'prod_1',
            product_name: 'Cheese',
            variant_name: '250g',
            sku: 'SKU001',
            barcode: null,
            category_name: 'Dairy',
            unit_code: 'PCS',
            unit_name: 'Pieces',
            unit_scale: 1,
            track_stock: 1,
            branch_id: 'br_1',
            branch_name: 'Main',
            quantity_base: 3,
            average_cost_scaled: 10000,
            balance_updated_at: '2026-10-01'
          }
        ]
      });

      const service = new ReportingService(mockRepo);
      const report = service.getInventoryReport({ organizationId: 'org_1', lowStockThreshold: 5 });

      expect(report.summary.lowStockCount).toBe(1);
    });
  });

  describe('Gross Profit & Margins', () => {
    it('correctly calculates COGS, Gross Profit and Margin %', () => {
      const mockRepo = createMockRepo({
        getGrossProfitReport: () => [
          {
            variant_id: 'var_1',
            product_name: 'Premium Coffee',
            variant_name: '250g',
            sku: 'SKU_ITEM',
            category_name: 'Beverages',
            net_quantity: 10,
            gross_sales_minor: 110000,
            discount_amount_minor: 10000,
            net_revenue_minor: 100000, // 1000.00 EGP
            total_cogs_scaled: 60000000 // 600.00 EGP scaled by 1000 (unit cost was 60.00 * 10 = 600.00)
          }
        ]
      });

      const service = new ReportingService(mockRepo);
      const report = service.getGrossProfitReport({ organizationId: 'org_1', startDate: '2026-10-01', endDate: '2026-10-01' });

      expect(report.overall.netRevenueMinor).toBe(100000);
      expect(report.overall.totalCogsMinor).toBe(60000); // 600.00 EGP
      expect(report.overall.grossProfitMinor).toBe(40000); // 400.00 EGP
      expect(report.overall.marginPercent).toBe(40); // 40% margin

      expect(report.items[0].netRevenueMinor).toBe(100000);
      expect(report.items[0].cogsMinor).toBe(60000);
      expect(report.items[0].grossProfitMinor).toBe(40000);
      expect(report.items[0].marginPercent).toBe(40);
    });
  });

  describe('Shift & Cash Drawer Report', () => {
    it('correctly computes shift details and cash movements', () => {
      const mockRepo = createMockRepo({
        getShiftsReport: () => [
          {
            shift_id: 'sh_01',
            branch_id: 'br_1',
            branch_name: 'Main Branch',
            device_id: 'dev_1',
            user_id: 'usr_1',
            cashier_name: 'Cashier One',
            business_date: '2026-10-01',
            opened_at: '2026-10-01T08:00:00Z',
            closed_at: '2026-10-01T16:00:00Z',
            status: 'CLOSED',
            opening_cash_minor: 50000,
            expected_cash_minor: 120000,
            actual_cash_minor: 119000,
            difference_minor: -1000,
            sales_cash_minor: 70000,
            refunds_cash_minor: 0,
            cash_in_minor: 0,
            cash_out_minor: 0
          }
        ],
        getShiftMovements: () => [
          {
            id: 'mov_1',
            shift_id: 'sh_01',
            movement_type: 'CASH_IN',
            amount: 10000,
            source_type: 'MANUAL',
            source_id: null,
            notes: 'Petty cash replenishment',
            created_at: '2026-10-01T10:00:00Z',
            creator_name: 'Manager'
          }
        ]
      });

      const service = new ReportingService(mockRepo);
      const shifts = service.getShiftsReport({ organizationId: 'org_1' });
      expect(shifts.length).toBe(1);
      expect(shifts[0].differenceMinor).toBe(-1000); // 10.00 EGP short

      const detail = service.getShiftDetail('sh_01', 'org_1');
      expect(detail).toBeDefined();
      expect(detail?.movements.length).toBe(1);
      expect(detail?.movements[0].amountMinor).toBe(10000);
    });
  });
});
