import fs from 'node:fs';
import path from 'node:path';

function scanDir(dir) {
  let files = [];
  for (const item of fs.readdirSync(dir)) {
    const full = path.join(dir, item);
    if (fs.statSync(full).isDirectory()) {
      files = files.concat(scanDir(full));
    } else if (full.endsWith('.js')) {
      files.push(full);
    }
  }
  return files;
}

const devDeps = ['vite', 'vitest', '@vitejs/plugin-react', 'typescript', 'concurrently', 'cross-env', 'rimraf'];
const jsFiles = scanDir('dist');
const violations = [];

for (const f of jsFiles) {
  const content = fs.readFileSync(f, 'utf8');
  for (const dep of devDeps) {
    const regex = new RegExp(`(?:from|import|require)\\s*\\(?['"]${dep}['"]`, 'g');
    if (regex.test(content)) {
      violations.push({ file: f, dep });
    }
  }
}

console.log(`Scanned ${jsFiles.length} JS files in dist. DevDep violations: ${violations.length}`);
if (violations.length > 0) {
  console.error('VIOLATIONS FOUND:', violations);
  process.exit(1);
} else {
  console.log('CLEAN: Zero devDependencies are imported by production dist code.');
}
