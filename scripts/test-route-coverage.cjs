const fs = require('fs');

// 1. Get server routes
const serverContent = fs.readFileSync('src/transport/http/server.ts', 'utf-8');
const serverRouteRegex = /app\.(get|post|put|delete|patch)\(\s*['"]([^'"]+)['"]/g;
const serverRoutes = [];
let smatch;
while ((smatch = serverRouteRegex.exec(serverContent)) !== null) {
  serverRoutes.push({ method: smatch[1].toUpperCase(), path: smatch[2] });
}

// 2. Normalizer function: converts parameterized routes like '/api/v1/users/:id' into regex
function routeToPattern(routePath) {
  const parts = routePath.split('/');
  const patternParts = parts.map(p => {
    if (p.startsWith(':')) return '[^/]+';
    return p;
  });
  return new RegExp('^' + patternParts.join('/') + '$');
}

const serverPatterns = serverRoutes.map(r => ({
  method: r.method,
  path: r.path,
  pattern: routeToPattern(r.path)
}));

// 3. UI routes
const { execSync } = require('child_process');
const uiRoutes = [
  '/api/v1/clothing/attributes',
  '/api/v1/clothing/attributes/attr_123/values',
  '/api/v1/clothing/product/prod_123/variants',
  '/api/v1/customers',
  '/api/v1/customers/cust_123/statement',
  '/api/v1/customers/cust_123',
  '/api/v1/customers/cust_123/adjust',
  '/api/v1/customers/cust_123/payments',
  '/api/v1/devices',
  '/api/v1/devices/pairing-code',
  '/api/v1/devices/status',
  '/api/v1/fiscal/config',
  '/api/v1/fiscal/documents',
  '/api/v1/fiscal/documents/doc_123',
  '/api/v1/fiscal/process',
  '/api/v1/fiscal/queue',
  '/api/v1/fiscal/retry/doc_123',
  '/api/v1/grocery/expiring',
  '/api/v1/grocery/formats',
  '/api/v1/grocery/parse-barcode',
  '/api/v1/hardware/config',
  '/api/v1/hardware/drawer/test',
  '/api/v1/hardware/printer/test',
  '/api/v1/inventory/adjustments',
  '/api/v1/inventory/balances',
  '/api/v1/inventory/counts',
  '/api/v1/inventory/counts/cnt_123',
  '/api/v1/inventory/counts/cnt_123/items',
  '/api/v1/inventory/counts/cnt_123/reconcile',
  '/api/v1/permissions',
  '/api/v1/pos/calculate',
  '/api/v1/pos/categories',
  '/api/v1/pos/lookup-barcode',
  '/api/v1/pos/payment-methods',
  '/api/v1/pos/products',
  '/api/v1/pos/sales/sale_123',
  '/api/v1/pos/sales/complete',
  '/api/v1/pos/sales/held',
  '/api/v1/pos/sales/held/held_123',
  '/api/v1/pos/sales/held/held_123/recall',
  '/api/v1/pos/sales/hold',
  '/api/v1/pos/sales/recent',
  '/api/v1/pos/sales/return',
  '/api/v1/pos/shift/close',
  '/api/v1/pos/shift/current',
  '/api/v1/pos/shift/open',
  '/api/v1/purchases',
  '/api/v1/purchases/po_123/receive',
  '/api/v1/reports/cashier-sales',
  '/api/v1/reports/gross-profit',
  '/api/v1/reports/inventory',
  '/api/v1/reports/payment-methods',
  '/api/v1/reports/sales-summary',
  '/api/v1/reports/shifts',
  '/api/v1/reports/shifts/sh_123',
  '/api/v1/reports/tax-summary',
  '/api/v1/roles',
  '/api/v1/roles/role_123/permissions',
  '/api/v1/sessions',
  '/api/v1/sessions/sess_123/revoke',
  '/api/v1/suppliers',
  '/api/v1/system/backups',
  '/api/v1/system/backups/restore',
  '/api/v1/system/diagnostics',
  '/api/v1/users',
  '/api/v1/users/usr_123/pin',
  '/api/v1/users/usr_123'
];

let missing = [];
for (const u of uiRoutes) {
  const found = serverPatterns.find(s => s.pattern.test(u));
  if (!found) {
    missing.push(u);
  }
}

console.log('Tested UI routes:', uiRoutes.length);
console.log('Missing server routes:', missing);
