import { Migration, migration001 } from './001_milestone0_baseline.js';
import { migration002 } from './002_phase1_production_schema.js';

export * from './001_milestone0_baseline.js';
export * from './002_phase1_production_schema.js';

export const allMigrations: Migration[] = [
  migration001,
  migration002
];
