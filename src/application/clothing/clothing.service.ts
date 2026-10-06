import {
  ClothingModuleRepository,
  ClothingAttributeDefinitionRow,
  ClothingAttributeValueRow,
  ResolvedVariantAttribute
} from '../../infrastructure/repositories/clothing.repository.js';

export interface CreateAttributeDefinitionCommand {
  organizationId: string;
  name: string;
  displayNameAr: string;
  sortOrder?: number;
}

export interface CreateAttributeValueCommand {
  attributeId: string;
  value: string;
  displayNameAr: string;
  sortOrder?: number;
}

export interface SetVariantAttributeCommand {
  variantId: string;
  attributeId: string;
  attributeValueId: string;
}

export class ClothingService {
  constructor(private readonly clothingRepo: ClothingModuleRepository) {}

  // ── Attribute Definitions ─────────────────────────────────────────────────

  listAttributeDefinitions(organizationId: string): ClothingAttributeDefinitionRow[] {
    return this.clothingRepo.listAttributeDefinitions(organizationId);
  }

  createAttributeDefinition(cmd: CreateAttributeDefinitionCommand): ClothingAttributeDefinitionRow {
    if (!cmd.name.trim()) {
      throw new Error('Attribute name is required');
    }
    if (!cmd.displayNameAr.trim()) {
      throw new Error('Arabic display name is required');
    }
    return this.clothingRepo.createAttributeDefinition({
      organizationId: cmd.organizationId,
      name: cmd.name.trim(),
      displayNameAr: cmd.displayNameAr.trim(),
      sortOrder: cmd.sortOrder ?? 0
    });
  }

  updateAttributeDefinition(id: string, params: Partial<{
    name: string;
    displayNameAr: string;
    sortOrder: number;
    isActive: boolean;
  }>): ClothingAttributeDefinitionRow {
    return this.clothingRepo.updateAttributeDefinition(id, params);
  }

  // ── Attribute Values ──────────────────────────────────────────────────────

  listAttributeValues(attributeId: string): ClothingAttributeValueRow[] {
    return this.clothingRepo.listAttributeValues(attributeId);
  }

  createAttributeValue(cmd: CreateAttributeValueCommand): ClothingAttributeValueRow {
    if (!cmd.value.trim()) {
      throw new Error('Attribute value is required');
    }
    if (!cmd.displayNameAr.trim()) {
      throw new Error('Arabic display name is required');
    }
    return this.clothingRepo.createAttributeValue({
      attributeId: cmd.attributeId,
      value: cmd.value.trim(),
      displayNameAr: cmd.displayNameAr.trim(),
      sortOrder: cmd.sortOrder ?? 0
    });
  }

  updateAttributeValue(id: string, params: Partial<{
    value: string;
    displayNameAr: string;
    sortOrder: number;
    isActive: boolean;
  }>): ClothingAttributeValueRow {
    return this.clothingRepo.updateAttributeValue(id, params);
  }

  // ── Variant Attribute Links ───────────────────────────────────────────────

  getVariantAttributes(variantId: string): ResolvedVariantAttribute[] {
    return this.clothingRepo.getVariantAttributes(variantId);
  }

  setVariantAttribute(cmd: SetVariantAttributeCommand): void {
    this.clothingRepo.setVariantAttribute({
      variantId: cmd.variantId,
      attributeId: cmd.attributeId,
      attributeValueId: cmd.attributeValueId
    });
  }

  removeVariantAttribute(variantId: string, attributeId: string): void {
    this.clothingRepo.removeVariantAttribute(variantId, attributeId);
  }

  /**
   * Returns all variants for a product with their clothing attributes.
   * Used by the POS variant picker when a generic product button is selected.
   */
  listVariantsWithAttributes(productId: string): Array<{
    variantId: string;
    variantName: string;
    attributes: ResolvedVariantAttribute[];
  }> {
    return this.clothingRepo.listVariantsWithAttributes(productId);
  }

  /**
   * Returns full attribute definition + value lists for a given organization.
   * Used by the Admin UI to populate dropdowns in the variant attribute editor.
   */
  getAttributeMatrix(organizationId: string): Array<{
    definition: ClothingAttributeDefinitionRow;
    values: ClothingAttributeValueRow[];
  }> {
    const definitions = this.clothingRepo.listAttributeDefinitions(organizationId);
    return definitions.map(def => ({
      definition: def,
      values: this.clothingRepo.listAttributeValues(def.id)
    }));
  }
}
