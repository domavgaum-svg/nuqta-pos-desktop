const fs = require('fs');
const content = fs.readFileSync('src/transport/http/server.ts', 'utf-8');
const routeRegex = /app\.(get|post|put|delete|patch)\(\s*['"]([^'"]+)['"]/g;
let match;
const routes = [];
while ((match = routeRegex.exec(content)) !== null) {
  routes.push({ method: match[1].toUpperCase(), path: match[2] });
}
console.log('Total routes found:', routes.length);
const seen = new Map();
const duplicates = [];
for (const r of routes) {
  const key = r.method + ' ' + r.path;
  if (seen.has(key)) {
    duplicates.push(key);
  } else {
    seen.set(key, r);
  }
}
console.log('Duplicate routes:', duplicates);
console.log('Unique routes count:', seen.size);
