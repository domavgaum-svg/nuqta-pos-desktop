import { CatalogRepository, PackagingDetails, ProductRow, ProductVariantRow, VariantPackagingRow } from '../../infrastructure/repositories/catalog.repository.js';
import { Money } from '../../domain/common/money.js';

export class ProductService {
  constructor(private readonly catalogRepo: CatalogRepository) {}

  createCategory(params: { organizationId: string; name: string; parentId?: string | null; sortOrder?: number }) {
    return this.catalogRepo.createCategory(params);
  }

  createProduct(params: { organizationId: string; categoryId?: string | null; name: string; description?: string | null; brand?: string | null }) {
    return this.catalogRepo.createProduct(params);
  }

  createVariant(params: {
    productId: string;
    name: string;
    baseUnitId: string;
    sku?: string | null;
    taxCategoryId?: string | null;
    negativeStockPolicy?: 'BLOCK' | 'WARN' | 'ALLOW';
    trackStock?: boolean;
  }) {
    return this.catalogRepo.createVariant(params);
  }

  createPackaging(params: {
    variantId: string;
    unitId: string;
    factorToBase: number;
    price: Money;
    barcode?: string | null;
    isDefault?: boolean;
  }) {
    return this.catalogRepo.createPackaging({
      variantId: params.variantId,
      unitId: params.unitId,
      factorToBase: params.factorToBase,
      priceMinor: params.price.minorUnits,
      barcode: params.barcode,
      isDefault: params.isDefault
    });
  }

  findByBarcode(barcode: string): PackagingDetails | null {
    return this.catalogRepo.findByBarcode(barcode);
  }

  getPackagingDetails(packagingId: string): PackagingDetails | null {
    return this.catalogRepo.getPackagingDetails(packagingId);
  }

  listCategories(organizationId: string) {
    return this.catalogRepo.listCategories(organizationId);
  }

  listSellableItems(params?: { organizationId?: string; categoryId?: string; search?: string }) {
    return this.catalogRepo.listSellableItems(params);
  }
}
