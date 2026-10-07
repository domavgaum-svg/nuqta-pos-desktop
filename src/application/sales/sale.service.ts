import Database from 'better-sqlite3';
import { generateUuid } from '../../domain/common/id.js';
import { Money } from '../../domain/common/money.js';
import { Quantity } from '../../domain/common/quantity.js';
import { InventoryCost } from '../../domain/common/cost.js';
import { SaleCalculator } from '../../domain/sales/sale-calculator.js';
import { SaleLineInput, CalculatedSaleDocument } from '../../domain/sales/sale-types.js';
import { IdempotencyHelper } from '../../domain/idempotency/idempotency.js';
import { CatalogRepository } from '../../infrastructure/repositories/catalog.repository.js';
import { InventoryRepository } from '../../infrastructure/repositories/inventory.repository.js';
import { ShiftRepository } from '../../infrastructure/repositories/shift.repository.js';
import { SaleRepository, SaleWithDetails } from '../../infrastructure/repositories/sale.repository.js';
import { SequenceRepository } from '../../infrastructure/repositories/sequence.repository.js';
import { FiscalRepository } from '../../infrastructure/repositories/fiscal.repository.js';
import { IdempotencyRepository } from '../../infrastructure/repositories/idempotency.repository.js';
import { AuditRepository } from '../../infrastructure/repositories/audit.repository.js';
import { OrganizationRepository } from '../../infrastructure/repositories/organization.repository.js';
import { CustomerRepository } from '../../infrastructure/repositories/customer.repository.js';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

export interface CompleteSaleItemInput {
  packagingId: string;
  quantitySelling: number; // in selling unit scale
  lineDiscountMinor?: number;
  unitPriceMinor?: number;
}

export interface PaymentInput {
  paymentMethodId: string;
  amountAppliedMinor: number;
  amountReceivedMinor?: number;
  referenceNumber?: string;
  lastFour?: string;
}

export interface CompleteSaleDto {
  requestId: string;
  organizationId: string;
  branchId: string;
  deviceId: string;
  userId: string;
  shiftId: string;
  customerId?: string;
  documentDiscountMinor?: number;
  items: CompleteSaleItemInput[];
  payments: PaymentInput[];
}

export interface ProcessReturnItemInput {
  originalSaleItemId: string;
  quantityReturn: number;
}

export interface ProcessReturnDto {
  requestId: string;
  originalSaleId: string;
  organizationId: string;
  branchId: string;
  deviceId: string;
  userId: string;
  shiftId: string;
  items: ProcessReturnItemInput[];
  refundPayments?: PaymentInput[];
}

export class SaleService {
  constructor(
    private readonly db: Database.Database,
    private readonly catalogRepo: CatalogRepository,
    private readonly inventoryRepo: InventoryRepository,
    private readonly shiftRepo: ShiftRepository,
    private readonly saleRepo: SaleRepository,
    private readonly sequenceRepo: SequenceRepository,
    private readonly fiscalRepo: FiscalRepository,
    private readonly idempotencyRepo: IdempotencyRepository,
    private readonly auditRepo: AuditRepository,
    private readonly orgRepo: OrganizationRepository,
    private readonly customerRepo?: CustomerRepository
  ) {}

  /**
   * Executes completeSale transactionally on Host.
   * docs/data-model.md Section 20
   */
  completeSale(dto: CompleteSaleDto): SaleWithDetails {
    const payloadHash = IdempotencyHelper.hashPayload(dto);

    // 1. Idempotency Check
    const existing = this.idempotencyRepo.findAndValidate(dto.requestId, payloadHash);
    if (existing) {
      return JSON.parse(existing.resultPayload) as SaleWithDetails;
    }

    // Run everything inside an immediate database transaction
    const executeTx = this.db.transaction(() => {
      // 1b. Monotonic Clock Verification per Architecture Section 13
      const latestRecord = this.db.prepare(`
        SELECT MAX(latest_time) as max_time FROM (
          SELECT MAX(created_at) as latest_time FROM sales WHERE branch_id = ?
          UNION ALL
          SELECT MAX(created_at) as latest_time FROM audit_logs WHERE branch_id = ?
        )
      `).get(dto.branchId, dto.branchId) as { max_time: string | null } | undefined;

      const currentTimeIso = new Date().toISOString();
      if (latestRecord?.max_time && latestRecord.max_time > currentTimeIso) {
        throw new AppError(
          `Clock regression detected! System time (${currentTimeIso}) is behind previous recorded transaction (${latestRecord.max_time}). Selling is blocked until clock is synchronized.`,
          ErrorCodes.CLOCK_REGRESSION_DETECTED,
          409,
          { currentTime: currentTimeIso, lastRecordedTime: latestRecord.max_time }
        );
      }

      // 2. Validate shift
      const shift = this.shiftRepo.getShiftById(dto.shiftId);
      if (!shift || shift.status !== 'OPEN') {
        throw new AppError('An open shift is required to complete a sale', ErrorCodes.VALIDATION_ERROR);
      }


      // 3. Resolve line inputs and catalog details
      const lineInputs: SaleLineInput[] = dto.items.map((item, idx) => {
        const details = this.catalogRepo.getPackagingDetails(item.packagingId);
        if (!details) {
          throw new AppError(`Packaging not found: ${item.packagingId}`, ErrorCodes.VALIDATION_ERROR);
        }
        if (!details.packaging.is_active || !details.variant.is_active || !details.product.is_active) {
          throw new AppError(`Item '${details.product.name}' is inactive`, ErrorCodes.VALIDATION_ERROR);
        }

        return {
          lineId: generateUuid(),
          variantId: details.variant.id,
          packagingId: details.packaging.id,
          productName: details.product.name,
          variantName: details.variant.name,
          sku: details.variant.sku,
          barcode: details.packaging.barcode,
          unitId: details.unit.id,
          unitName: details.unit.name,
          unitScale: details.unit.scale,
          baseScale: details.baseUnit.scale,
          factorToBase: details.packaging.factor_to_base,
          quantitySelling: Quantity.fromScaled(item.quantitySelling, details.unit.scale),
          unitPrice: item.unitPriceMinor !== undefined ? new Money(item.unitPriceMinor) : new Money(details.packaging.price),
          lineDiscount: item.lineDiscountMinor ? new Money(item.lineDiscountMinor) : Money.zero(),
          taxComponents: details.taxes
        };
      });

      // 4. Calculate authoritative sale amounts
      const docDiscount = dto.documentDiscountMinor ? new Money(dto.documentDiscountMinor) : Money.zero();
      const calculation = SaleCalculator.calculateSale(lineInputs, docDiscount);

      // 5. Validate payment coverage
      const totalAppliedMinor = dto.payments.reduce((sum, p) => sum + p.amountAppliedMinor, 0);
      if (totalAppliedMinor !== calculation.grandTotal.minorUnits) {
        throw new AppError(
          `Payment amount applied (${totalAppliedMinor}) must exactly equal sale grand total (${calculation.grandTotal.minorUnits})`,
          ErrorCodes.VALIDATION_ERROR
        );
      }

      const processedPayments = dto.payments.map((p) => {
        const method = this.orgRepo.getPaymentMethodById(p.paymentMethodId);
        if (!method) {
          throw new AppError(`Payment method not found: ${p.paymentMethodId}`, ErrorCodes.VALIDATION_ERROR);
        }

        const isCash = method.method_type === 'CASH';
        const isCredit = method.method_type === 'CREDIT';
        const applied = new Money(p.amountAppliedMinor);
        let received: Money | null = null;
        let change: Money | null = null;
        let netCash: Money = Money.zero();

        if (isCash) {
          const rMinor = p.amountReceivedMinor !== undefined ? p.amountReceivedMinor : p.amountAppliedMinor;
          if (rMinor < p.amountAppliedMinor) {
            throw new AppError('Cash received cannot be less than amount applied', ErrorCodes.VALIDATION_ERROR);
          }
          received = new Money(rMinor);
          change = received.subtract(applied);
          netCash = applied; // net cash to drawer is amount applied, not amount received!
        } else if (isCredit) {
          if (!dto.customerId) {
            throw new AppError('Customer must be specified for credit payment method', ErrorCodes.VALIDATION_ERROR);
          }
          const cRepo = this.customerRepo || new CustomerRepository(this.db);
          const customer = cRepo.getCustomerById(dto.customerId);
          if (!customer) {
            throw new AppError(`Customer not found: ${dto.customerId}`, ErrorCodes.VALIDATION_ERROR);
          }
          if (customer.is_active !== 1) {
            throw new AppError('Customer account is disabled', ErrorCodes.VALIDATION_ERROR);
          }
          if (customer.allow_credit !== 1) {
            throw new AppError('Customer is not allowed to purchase on credit', ErrorCodes.VALIDATION_ERROR);
          }
          if (customer.credit_limit > 0 && customer.current_balance + p.amountAppliedMinor > customer.credit_limit) {
            throw new AppError(
              `Credit limit exceeded. Current balance: ${(customer.current_balance / 100).toFixed(2)} EGP, Limit: ${(customer.credit_limit / 100).toFixed(2)} EGP`,
              ErrorCodes.VALIDATION_ERROR
            );
          }
          netCash = Money.zero();
        }

        return {
          paymentMethodId: p.paymentMethodId,
          direction: 'IN' as const,
          amountApplied: applied,
          amountReceived: received,
          changeGiven: change,
          netCashToDrawer: netCash,
          referenceNumber: p.referenceNumber,
          lastFour: p.lastFour
        };
      });

      // 6. Deduct stock & assign historical COGS
      const cogsAssignments = new Map<string, { unitCostScaled: number; totalCostScaled: number }>();

      for (const line of calculation.lines) {
        const details = this.catalogRepo.getPackagingDetails(line.packagingId)!;
        if (details.variant.track_stock === 1) {
          const negStockPolicy = details.variant.negative_stock_policy;
          const { movementId, newBalance } = this.inventoryRepo.recordMovement({
            organizationId: dto.organizationId,
            branchId: dto.branchId,
            variantId: line.variantId,
            movementType: 'SALE',
            quantityBase: line.quantityBase.multiply(-1), // negative outbound
            sourceType: 'SALE_LINE',
            sourceId: line.lineId,
            requestId: dto.requestId,
            createdBy: dto.userId,
            policy: negStockPolicy
          });

          // Compute COGS assigned to this line
          const balance = this.inventoryRepo.getBalance(dto.branchId, line.variantId);
          const avgCostScaled = balance?.average_cost_scaled || 0;
          const totalCogsScaled = avgCostScaled * line.quantityBase.scaledValue;

          cogsAssignments.set(line.lineId, {
            unitCostScaled: avgCostScaled,
            totalCostScaled: totalCogsScaled
          });
        }
      }

      // 7. Record cash movements for cash payments
      for (const p of processedPayments) {
        if (p.netCashToDrawer.isPositive()) {
          this.shiftRepo.recordCashMovement({
            branchId: dto.branchId,
            deviceId: dto.deviceId,
            shiftId: dto.shiftId,
            userId: dto.userId,
            movementType: 'SALE',
            amount: p.netCashToDrawer,
            sourceType: 'SALE',
            sourceId: dto.requestId,
            createdBy: dto.userId
          });
        }
      }

      // 8. Allocate official document number
      const { formattedDocumentNumber } = this.sequenceRepo.allocateNextNumber(dto.branchId, 'SALE', 'INV');

      // 9. Persist closed sale
      const saleId = generateUuid();
      const org = this.orgRepo.getOrganizationById(dto.organizationId);
      const receiptProfile = {
        organizationName: org?.name || 'Store',
        taxNumber: org?.tax_number || null,
        address: org?.address || null,
        phone: org?.phone || null,
        currency: org?.currency_code || 'EGP'
      };

      const saleWithDetails = this.saleRepo.insertClosedSale({
        id: saleId,
        organizationId: dto.organizationId,
        branchId: dto.branchId,
        deviceId: dto.deviceId,
        userId: dto.userId,
        shiftId: dto.shiftId,
        requestId: dto.requestId,
        documentNumber: formattedDocumentNumber,
        saleType: 'SALE',
        customerId: dto.customerId || null,
        calculation,
        businessDate: shift.business_date,
        receiptProfileSnapshot: receiptProfile,
        payments: processedPayments,
        cogsAssignments
      });

      // 9b. Record credit ledger entries for credit payments
      for (const p of dto.payments) {
        const method = this.orgRepo.getPaymentMethodById(p.paymentMethodId);
        if (method?.method_type === 'CREDIT' && dto.customerId) {
          const cRepo = this.customerRepo || new CustomerRepository(this.db);
          cRepo.recordLedgerEntry({
            organizationId: dto.organizationId,
            customerId: dto.customerId,
            entryType: 'SALE_CHARGE',
            direction: 'DEBIT',
            amount: p.amountAppliedMinor,
            sourceType: 'SALE',
            sourceId: saleId,
            notes: `Sale #${formattedDocumentNumber}`,
            createdBy: dto.userId
          });
        }
      }

      // 10. Fiscal document (if fiscal_mode != 'OFF')
      if (org && org.fiscal_mode !== 'OFF') {
        const fiscalItems = saleWithDetails.items.map((it, idx) => {
          const calcLine = calculation.lines[idx];
          const itemTaxes = (calcLine?.taxes || []).map(t => ({
            taxCode: t.taxCodeSnapshot,
            taxName: t.taxNameSnapshot,
            rateBasisPoints: t.rateBasisPoints,
            taxBase: t.taxBase.minorUnits,
            taxAmount: t.taxAmount.minorUnits,
            calculationOrder: t.calculationOrder
          }));

          return {
            saleItemId: it.id,
            lineNumber: it.line_number,
            productCode: it.sku_snapshot || null,
            productName: it.product_name_snapshot,
            unitCode: it.unit_name_snapshot || 'EA',
            quantity: it.quantity,
            unitPrice: it.unit_price,
            discountAmount: it.discount_amount,
            netAmount: it.taxable_amount,
            taxAmount: it.tax_total,
            grossAmount: it.line_total,
            taxes: itemTaxes
          };
        });

        const fiscalDoc = this.fiscalRepo.createFiscalDocument({
          organizationId: dto.organizationId,
          branchId: dto.branchId,
          saleId,
          channel: org.fiscal_mode === 'E_INVOICE' ? 'E_INVOICE' : 'E_RECEIPT',
          documentKind: 'SALE',
          sellerSnapshot: receiptProfile,
          buyerSnapshot: { customerType: 'B2C' },
          subtotal: calculation.subtotal.minorUnits,
          discountTotal: calculation.discountTotal.minorUnits,
          taxTotal: calculation.taxTotal.minorUnits,
          grandTotal: calculation.grandTotal.minorUnits,
          roundingMode: calculation.roundingMode,
          roundingDelta: calculation.roundingDelta.minorUnits,
          items: fiscalItems
        });

        this.fiscalRepo.enqueueFiscalSubmission(fiscalDoc.id, saleId);
      }

      // 11. Outbox Event
      this.db.prepare(`
        INSERT INTO outbox_events (id, event_type, aggregate_type, aggregate_id, payload, status, available_at, created_at)
        VALUES (?, ?, ?, ?, ?, 'PENDING', ?, ?)
      `).run(
        generateUuid(),
        'RECEIPT_PRINT',
        'SALE',
        saleId,
        JSON.stringify({ documentNumber: formattedDocumentNumber, grandTotal: calculation.grandTotal.minorUnits }),
        new Date().toISOString(),
        new Date().toISOString()
      );

      // 12. Audit Log
      this.auditRepo.append({
        organizationId: dto.organizationId,
        branchId: dto.branchId,
        deviceId: dto.deviceId,
        userId: dto.userId,
        action: 'SALE_COMPLETED',
        entityType: 'SALE',
        entityId: saleId,
        afterData: {
          documentNumber: formattedDocumentNumber,
          grandTotal: calculation.grandTotal.minorUnits
        }
      });

      // 13. Save Idempotency Record
      this.idempotencyRepo.save({
        requestId: dto.requestId,
        deviceId: dto.deviceId,
        commandName: 'completeSale',
        payloadHash,
        resultStatus: 'COMPLETED',
        resultReferenceType: 'SALE',
        resultReferenceId: saleId,
        resultPayload: saleWithDetails
      });

      return saleWithDetails;
    });

    return executeTx.immediate();
  }


  /**
   * Processes a return transaction against an original closed sale.
   * docs/data-model.md Section 16 & 19.7
   */
  processReturn(dto: ProcessReturnDto): SaleWithDetails {
    const payloadHash = IdempotencyHelper.hashPayload(dto);

    // 1. Idempotency Check
    const existing = this.idempotencyRepo.findAndValidate(dto.requestId, payloadHash);
    if (existing) {
      return JSON.parse(existing.resultPayload) as SaleWithDetails;
    }

    const executeTx = this.db.transaction(() => {
      // 2. Validate original sale
      const origDetails = this.saleRepo.getSaleWithDetails(dto.originalSaleId);
      if (!origDetails) {
        throw new AppError('Original sale must exist', ErrorCodes.VALIDATION_ERROR, 400);
      }
      if (origDetails.sale.status === 'VOIDED') {
        throw new AppError('A voided sale cannot be returned', ErrorCodes.VALIDATION_ERROR, 400);
      }
      if (origDetails.sale.status !== 'CLOSED') {
        throw new AppError('Original sale must exist and be CLOSED', ErrorCodes.VALIDATION_ERROR, 400);
      }
      if (origDetails.sale.sale_type !== 'SALE') {
        throw new AppError('Only standard sales can be returned', ErrorCodes.VALIDATION_ERROR, 400);
      }

      const shift = this.shiftRepo.getShiftById(dto.shiftId);
      if (!shift || shift.status !== 'OPEN') {
        throw new AppError('An open shift is required to process a return', ErrorCodes.VALIDATION_ERROR, 400);
      }

      // Check remaining returnable quantities
      const returnableMap = this.saleRepo.getRemainingReturnableQuantities(dto.originalSaleId);

      const returnLines: SaleLineInput[] = [];
      const cogsAssignments = new Map<string, { unitCostScaled: number; totalCostScaled: number }>();

      for (const item of dto.items) {
        if (!item.quantityReturn || item.quantityReturn <= 0) {
          throw new AppError('Return quantity must be greater than zero', ErrorCodes.VALIDATION_ERROR, 400);
        }
        const origItem = origDetails.items.find((i) => i.id === item.originalSaleItemId);
        if (!origItem) {
          throw new AppError(`Item '${item.originalSaleItemId}' not found in original sale`, ErrorCodes.VALIDATION_ERROR, 400);
        }

        const maxReturnable = returnableMap.get(item.originalSaleItemId) || 0;
        if (item.quantityReturn > maxReturnable) {
          throw new AppError(
            `Requested return quantity (${item.quantityReturn}) exceeds remaining returnable quantity (${maxReturnable})`,
            ErrorCodes.VALIDATION_ERROR,
            400
          );
        }
        returnableMap.set(item.originalSaleItemId, maxReturnable - item.quantityReturn);

        const pkgDetails = this.catalogRepo.getPackagingDetails(origItem.packaging_id)!;
        const returnLineId = generateUuid();

        returnLines.push({
          lineId: returnLineId,
          variantId: origItem.variant_id,
          packagingId: origItem.packaging_id,
          productName: origItem.product_name_snapshot,
          variantName: origItem.variant_name_snapshot,
          sku: origItem.sku_snapshot,
          barcode: origItem.barcode_snapshot,
          unitId: origItem.unit_id_snapshot,
          unitName: origItem.unit_name_snapshot,
          unitScale: pkgDetails.unit.scale,
          baseScale: pkgDetails.baseUnit.scale,
          factorToBase: pkgDetails.packaging.factor_to_base,
          quantitySelling: Quantity.fromScaled(item.quantityReturn, pkgDetails.unit.scale),
          unitPrice: new Money(origItem.unit_price),
          lineDiscount: Money.zero(),
          taxComponents: pkgDetails.taxes,
          originalSaleItemId: origItem.id
        });

        // Historical COGS assigned to returned units (reversing original COGS)
        const origUnitCost = origItem.cogs_unit_cost_scaled || 0;
        const returnBaseQty = Quantity.fromScaled(item.quantityReturn, pkgDetails.unit.scale).convertToBase(
          pkgDetails.packaging.factor_to_base,
          pkgDetails.baseUnit.scale
        );
        cogsAssignments.set(returnLineId, {
          unitCostScaled: origUnitCost,
          totalCostScaled: origUnitCost * returnBaseQty.scaledValue
        });
      }

      // Calculate return commercial amounts
      const calculation = SaleCalculator.calculateSale(returnLines, Money.zero());

      // 1. Gather original payment breakdown (incoming payments)
      const origPaymentsByMethod = new Map<string, number>();
      let origTotalApplied = 0;
      let origCashTotal = 0;
      for (const p of origDetails.payments) {
        if (p.direction === 'IN') {
          const prev = origPaymentsByMethod.get(p.payment_method_id) || 0;
          origPaymentsByMethod.set(p.payment_method_id, prev + p.amount_applied);
          origTotalApplied += p.amount_applied;
          const pm = this.orgRepo.getPaymentMethodById(p.payment_method_id);
          if (pm?.method_type === 'CASH') {
            origCashTotal += p.amount_applied;
          }
        }
      }

      const returnGrandTotal = calculation.grandTotal.minorUnits;
      const isSplitPayment = origPaymentsByMethod.size > 1;

      // 2. Compute proportional refund target per payment method for this return
      // Using largest remainder method so integer sum strictly equals returnGrandTotal
      const proportionalTargets = new Map<string, number>();
      if (origTotalApplied > 0) {
        let allocatedSum = 0;
        const remainders: Array<{ methodId: string; remainder: number }> = [];

        for (const [methodId, origAmount] of origPaymentsByMethod.entries()) {
          const exact = (returnGrandTotal * origAmount) / origTotalApplied;
          const floorVal = Math.floor(exact);
          proportionalTargets.set(methodId, floorVal);
          allocatedSum += floorVal;
          remainders.push({ methodId, remainder: exact - floorVal });
        }

        const diff = returnGrandTotal - allocatedSum;
        remainders.sort((a, b) => b.remainder - a.remainder);
        for (let i = 0; i < diff; i++) {
          const mId = remainders[i % remainders.length].methodId;
          proportionalTargets.set(mId, (proportionalTargets.get(mId) || 0) + 1);
        }
      }

      // If caller did not provide refundPayments, auto-populate with exact proportional refund
      let refundPayments = dto.refundPayments;
      if (!refundPayments || refundPayments.length === 0) {
        refundPayments = Array.from(proportionalTargets.entries())
          .filter(([_, amount]) => amount > 0)
          .map(([methodId, amount]) => ({
            paymentMethodId: methodId,
            amountAppliedMinor: amount,
            amountReceivedMinor: amount
          }));
      }

      // Validate total refund equals return grand total
      const totalRefundMinor = refundPayments.reduce((sum, p) => sum + p.amountAppliedMinor, 0);
      if (totalRefundMinor !== returnGrandTotal) {
        throw new AppError(
          `Refund payments (${totalRefundMinor}) must equal return grand total (${returnGrandTotal})`,
          ErrorCodes.VALIDATION_ERROR,
          400
        );
      }

      // Invariant: If original sale had no cash, refund CANNOT use cash drawer (never pay card from cash drawer)
      const refundCashTotal = refundPayments.reduce((sum, p) => {
        const pm = this.orgRepo.getPaymentMethodById(p.paymentMethodId);
        return pm?.method_type === 'CASH' ? sum + p.amountAppliedMinor : sum;
      }, 0);

      if (origCashTotal === 0 && refundCashTotal > 0) {
        throw new AppError('Cannot refund card or non-cash payment methods from cash drawer', ErrorCodes.VALIDATION_ERROR, 400);
      }

      // Invariant: For split-payment sales, each payment method must be refunded proportionally
      if (isSplitPayment) {
        for (const [methodId, targetAmount] of proportionalTargets.entries()) {
          const refundMethodSum = refundPayments
            .filter((p) => p.paymentMethodId === methodId)
            .reduce((sum, p) => sum + p.amountAppliedMinor, 0);

          if (refundMethodSum !== targetAmount) {
            throw new AppError(
              `A return on a split-payment sale must refund each payment method proportionally. Method ${methodId} expects ${targetAmount}, received ${refundMethodSum}.`,
              ErrorCodes.VALIDATION_ERROR,
              400
            );
          }
        }
      } else {
        if (origCashTotal > 0 && refundCashTotal > origCashTotal) {
          throw new AppError('Refund cash amount cannot exceed cash received in original sale', ErrorCodes.VALIDATION_ERROR, 400);
        }
      }

      const processedRefunds = refundPayments.map((p) => {
        const method = this.orgRepo.getPaymentMethodById(p.paymentMethodId);
        if (!method) {
          throw new AppError('Payment method not found', ErrorCodes.VALIDATION_ERROR);
        }
        const isCash = method.method_type === 'CASH';
        const applied = new Money(p.amountAppliedMinor);
        const netCash = isCash ? applied.negate() : Money.zero(); // cash refund reduces cash drawer

        return {
          paymentMethodId: p.paymentMethodId,
          direction: 'OUT' as const,
          amountApplied: applied,
          amountReceived: null,
          changeGiven: null,
          netCashToDrawer: netCash,
          referenceNumber: p.referenceNumber,
          lastFour: p.lastFour
        };
      });

      // Restore stock using original COGS
      for (const line of calculation.lines) {
        const cogs = cogsAssignments.get(line.lineId);
        this.inventoryRepo.recordMovement({
          organizationId: dto.organizationId,
          branchId: dto.branchId,
          variantId: line.variantId,
          movementType: 'RETURN',
          quantityBase: line.quantityBase, // positive inbound
          unitCostScaled: cogs ? new InventoryCost(BigInt(cogs.unitCostScaled)) : null,
          costTotalScaled: cogs ? new InventoryCost(BigInt(cogs.totalCostScaled)) : null,
          sourceType: 'RETURN_LINE',
          sourceId: line.lineId,
          requestId: dto.requestId,
          createdBy: dto.userId
        });
      }

      // Record cash refund movement in cash drawer
      for (const ref of processedRefunds) {
        if (ref.netCashToDrawer.isNegative()) {
          this.shiftRepo.recordCashMovement({
            branchId: dto.branchId,
            deviceId: dto.deviceId,
            shiftId: dto.shiftId,
            userId: dto.userId,
            movementType: 'REFUND',
            amount: ref.netCashToDrawer,
            sourceType: 'RETURN',
            sourceId: dto.requestId,
            createdBy: dto.userId
          });
        }
      }

      // Allocate official return number
      const { formattedDocumentNumber } = this.sequenceRepo.allocateNextNumber(dto.branchId, 'RETURN', 'RET');
      const returnSaleId = generateUuid();
      const org = this.orgRepo.getOrganizationById(dto.organizationId);

      const returnWithDetails = this.saleRepo.insertClosedSale({
        id: returnSaleId,
        organizationId: dto.organizationId,
        branchId: dto.branchId,
        deviceId: dto.deviceId,
        userId: dto.userId,
        shiftId: dto.shiftId,
        requestId: dto.requestId,
        documentNumber: formattedDocumentNumber,
        saleType: 'RETURN',
        originalSaleId: dto.originalSaleId,
        customerId: origDetails.sale.customer_id || null,
        calculation,
        businessDate: shift.business_date,
        receiptProfileSnapshot: { returnDocument: formattedDocumentNumber, originalDocument: origDetails.sale.document_number },
        payments: processedRefunds,
        cogsAssignments
      });

      // Record credit ledger entries for returns credited back to customer account
      for (const p of refundPayments) {
        const method = this.orgRepo.getPaymentMethodById(p.paymentMethodId);
        if (method?.method_type === 'CREDIT' && origDetails.sale.customer_id) {
          const cRepo = this.customerRepo || new CustomerRepository(this.db);
          cRepo.recordLedgerEntry({
            organizationId: dto.organizationId,
            customerId: origDetails.sale.customer_id,
            entryType: 'RETURN_CREDIT',
            direction: 'CREDIT',
            amount: p.amountAppliedMinor,
            sourceType: 'RETURN',
            sourceId: returnSaleId,
            notes: `Return #${formattedDocumentNumber}`,
            createdBy: dto.userId
          });
        }
      }

      // Fiscal document for Return (CREDIT_NOTE)
      if (org && org.fiscal_mode !== 'OFF') {
        const origFiscal = this.fiscalRepo.getBySaleId(dto.originalSaleId);
        const fiscalItems = returnWithDetails.items.map((it, idx) => {
          const calcLine = calculation.lines[idx];
          const itemTaxes = (calcLine?.taxes || []).map(t => ({
            taxCode: t.taxCodeSnapshot,
            taxName: t.taxNameSnapshot,
            rateBasisPoints: t.rateBasisPoints,
            taxBase: t.taxBase.minorUnits,
            taxAmount: t.taxAmount.minorUnits,
            calculationOrder: t.calculationOrder
          }));

          return {
            saleItemId: it.id,
            lineNumber: it.line_number,
            productCode: it.sku_snapshot || null,
            productName: it.product_name_snapshot,
            unitCode: it.unit_name_snapshot || 'EA',
            quantity: it.quantity,
            unitPrice: it.unit_price,
            discountAmount: it.discount_amount,
            netAmount: it.taxable_amount,
            taxAmount: it.tax_total,
            grossAmount: it.line_total,
            taxes: itemTaxes
          };
        });

        const fiscalDoc = this.fiscalRepo.createFiscalDocument({
          organizationId: dto.organizationId,
          branchId: dto.branchId,
          saleId: returnSaleId,
          channel: org.fiscal_mode === 'E_INVOICE' ? 'E_INVOICE' : 'E_RECEIPT',
          documentKind: 'CREDIT_NOTE',
          originalFiscalDocumentId: origFiscal?.id || null,
          sellerSnapshot: { returnDocument: formattedDocumentNumber, originalDocument: origDetails.sale.document_number },
          buyerSnapshot: { customerType: 'B2C' },
          subtotal: calculation.subtotal.minorUnits,
          discountTotal: calculation.discountTotal.minorUnits,
          taxTotal: calculation.taxTotal.minorUnits,
          grandTotal: calculation.grandTotal.minorUnits,
          roundingMode: calculation.roundingMode,
          roundingDelta: calculation.roundingDelta.minorUnits,
          items: fiscalItems
        });

        this.fiscalRepo.enqueueFiscalSubmission(fiscalDoc.id, returnSaleId);
      }

      // Audit Log
      this.auditRepo.append({
        organizationId: dto.organizationId,
        branchId: dto.branchId,
        deviceId: dto.deviceId,
        userId: dto.userId,
        action: 'RETURN_PROCESSED',
        entityType: 'SALE',
        entityId: returnSaleId,
        afterData: {
          originalSaleId: dto.originalSaleId,
          returnDocumentNumber: formattedDocumentNumber,
          refundTotal: calculation.grandTotal.minorUnits
        }
      });

      // Save Idempotency Record
      this.idempotencyRepo.save({
        requestId: dto.requestId,
        deviceId: dto.deviceId,
        commandName: 'processReturn',
        payloadHash,
        resultStatus: 'COMPLETED',
        resultReferenceType: 'SALE',
        resultReferenceId: returnSaleId,
        resultPayload: returnWithDetails
      });

      return returnWithDetails;
    });

    return executeTx.immediate();
  }

  /**
   * Voids a sale in the current shift.
   * docs/data-model.md Section 17 & 23
   */
  voidSale(params: {
    requestId: string;
    saleId: string;
    userId: string;
    deviceId: string;
    reason: string;
  }): void {
    const payloadHash = IdempotencyHelper.hashPayload(params);
    const existing = this.idempotencyRepo.findAndValidate(params.requestId, payloadHash);
    if (existing) return;

    const executeTx = this.db.transaction(() => {
      const details = this.saleRepo.getSaleWithDetails(params.saleId);
      if (!details || details.sale.status !== 'CLOSED') {
        throw new AppError('Sale must exist and be in CLOSED status to be voided', ErrorCodes.VALIDATION_ERROR, 400);
      }

      if (details.sale.sale_type !== 'SALE') {
        throw new AppError('Only standard sales can be voided', ErrorCodes.VALIDATION_ERROR, 400);
      }

      if (this.saleRepo.hasReturns(params.saleId)) {
        throw new AppError('A sale with returns cannot be voided', ErrorCodes.VALIDATION_ERROR, 400);
      }

      // Check current shift
      const activeShift = this.shiftRepo.getActiveShift(params.deviceId);
      if (!activeShift || details.sale.shift_id !== activeShift.id) {
        throw new AppError('Sale can only be voided within the active current shift', ErrorCodes.VALIDATION_ERROR, 400);
      }

      // Reverse stock movements
      for (const item of details.items) {
        const pkg = this.catalogRepo.getPackagingDetails(item.packaging_id);
        if (pkg && pkg.variant.track_stock === 1) {
          const qtyBase = Quantity.fromScaled(item.quantity_in_base_units, pkg.baseUnit.scale);
          this.inventoryRepo.recordMovement({
            organizationId: details.sale.organization_id,
            branchId: details.sale.branch_id,
            variantId: item.variant_id,
            movementType: 'ADJUSTMENT',
            quantityBase: qtyBase, // positive inbound reversal
            sourceType: 'SALE_VOID',
            sourceId: params.saleId,
            createdBy: params.userId
          });
        }
      }

      // Reverse cash movements
      for (const payment of details.payments) {
        if (payment.net_cash_to_drawer > 0) {
          this.shiftRepo.recordCashMovement({
            branchId: details.sale.branch_id,
            deviceId: params.deviceId,
            shiftId: activeShift.id,
            userId: params.userId,
            movementType: 'ADJUSTMENT',
            amount: new Money(-payment.net_cash_to_drawer),
            notes: `Reversal for voided sale ${details.sale.document_number}`,
            createdBy: params.userId
          });
        }
      }

      const now = new Date().toISOString();
      this.saleRepo.voidSale(params.saleId, now);

      this.auditRepo.append({
        organizationId: details.sale.organization_id,
        branchId: details.sale.branch_id,
        deviceId: params.deviceId,
        userId: params.userId,
        action: 'SALE_VOIDED',
        entityType: 'SALE',
        entityId: params.saleId,
        reason: params.reason
      });

      this.idempotencyRepo.save({
        requestId: params.requestId,
        deviceId: params.deviceId,
        commandName: 'voidSale',
        payloadHash,
        resultStatus: 'COMPLETED',
        resultReferenceType: 'SALE',
        resultReferenceId: params.saleId,
        resultPayload: { success: true }
      });
    });

    executeTx.immediate();
  }
}
