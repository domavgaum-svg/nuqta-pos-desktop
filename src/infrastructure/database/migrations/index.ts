import { Migration, migration001 } from './001_milestone0_baseline.js';
import { migration002 } from './002_phase1_production_schema.js';
import { migration003 } from './003_phase5_inventory_purchasing.js';
import { migration004 } from './004_phase6_customers_credit.js';
import { migration005 } from './005_phase7_business_modules.js';
import { migration006 } from './006_phase9_fiscal_integration.js';
import { migration007 } from './007_phase1_immutability_triggers.js';

export * from './001_milestone0_baseline.js';
export * from './002_phase1_production_schema.js';
export * from './003_phase5_inventory_purchasing.js';
export * from './004_phase6_customers_credit.js';
export * from './005_phase7_business_modules.js';
export * from './006_phase9_fiscal_integration.js';
export * from './007_phase1_immutability_triggers.js';

export const allMigrations: Migration[] = [
  migration001,
  migration002,
  migration003,
  migration004,
  migration005,
  migration006,
  migration007
];

