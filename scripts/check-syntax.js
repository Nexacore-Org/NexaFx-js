/** Parse-only pass over src/ that catches bad merges in seconds. */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

let failures = 0;
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (full.endsWith('.ts')) {
      const { diagnostics = [] } = ts.transpileModule(fs.readFileSync(full, 'utf8'), {
        fileName: full,
        reportDiagnostics: true,
        compilerOptions: { experimentalDecorators: true, target: ts.ScriptTarget.ES2022 },
      });
      for (const d of diagnostics) {
        failures += 1;
        console.error(`${full}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`);
      }
    }
  }
}

walk(path.join(__dirname, '..', 'src'));
if (failures > 0) process.exit(1);
console.log('No syntax errors in src/.');
