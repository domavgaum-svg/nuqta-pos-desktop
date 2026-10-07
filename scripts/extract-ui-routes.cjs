const fs = require('fs');
const path = require('path');

function getFiles(dir) {
  let results = [];
  const list = fs.readdirSync(dir);
  list.forEach(file => {
    const fullPath = path.join(dir, file);
    const stat = fs.statSync(fullPath);
    if (stat && stat.isDirectory()) {
      results = results.concat(getFiles(fullPath));
    } else if (file.endsWith('.ts') || file.endsWith('.tsx') || file.endsWith('.js') || file.endsWith('.jsx')) {
      results.push(fullPath);
    }
  });
  return results;
}

const uiFiles = getFiles('src/ui');
const routeCalls = new Set();

const regexes = [
  /(?:apiFetch|fetch|doFetch)\s*\(\s*[`'"](?:https?:\/\/[^/]+)?([^`'"?]+)/g,
  /(?:apiFetch|fetch|doFetch)\s*\(\s*`\$\{[^}]+\}([^`'"?]+)/g,
  /['"`](\/api\/v1\/[^'"`?]+)/g
];

for (const file of uiFiles) {
  const content = fs.readFileSync(file, 'utf-8');
  for (const regex of regexes) {
    let match;
    while ((match = regex.exec(content)) !== null) {
      let route = match[1];
      if (route.startsWith('/api/v1')) {
        routeCalls.add(route.trim());
      }
    }
  }
}

console.log('Total UI routes called:', routeCalls.size);
console.log(Array.from(routeCalls).sort());
