/**
 * Follows relative imports transitively from src/main.ts and src/app.module.ts and fails on
 * any that point at a missing file, or on a package that package.json does not declare.
 */
const fs = require('fs');
const path = require('path');
const { builtinModules } = require('module');
const ts = require('typescript');

const builtins = new Set(builtinModules);
const isFile = (file) => fs.existsSync(file) && fs.statSync(file).isFile();

function resolveRelative(from, specifier) {
  const base = path.resolve(path.dirname(from), specifier);
  const candidates = [base, `${base}.ts`, `${base}.tsx`, `${base}.d.ts`, `${base}.js`, `${base}.json`];
  for (const name of ['index.ts', 'index.tsx', 'index.js']) candidates.push(path.join(base, name));
  return candidates.find(isFile);
}

function packageName(specifier) {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

function checkImports(root, entries = ['src/main.ts', 'src/app.module.ts']) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const declared = new Set(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }));
  const queue = entries.map((entry) => path.join(root, entry)).filter(isFile);
  const seen = new Set(queue);
  const problems = [];

  while (queue.length > 0) {
    const file = queue.pop();
    const { importedFiles } = ts.preProcessFile(fs.readFileSync(file, 'utf8'), true, true);
    for (const { fileName: specifier } of importedFiles) {
      const importer = path.relative(root, file);
      // `src/...` is the path alias used by a few files.
      const isAlias = specifier.startsWith('src/');
      if (specifier.startsWith('.') || isAlias) {
        const target = isAlias
          ? resolveRelative(path.join(root, 'package.json'), `./${specifier}`)
          : resolveRelative(file, specifier);
        if (!target) problems.push({ importer, specifier, reason: 'unresolved' });
        else if (/\.tsx?$/.test(target) && !seen.has(target)) {
          seen.add(target);
          queue.push(target);
        }
      } else if (!specifier.startsWith('node:')) {
        const name = packageName(specifier);
        if (!builtins.has(name) && !declared.has(name)) {
          problems.push({ importer, specifier, reason: 'undeclared' });
        }
      }
    }
  }
  return { problems, files: seen.size };
}

if (require.main === module) {
  const { problems, files } = checkImports(path.join(__dirname, '..'));
  if (problems.length > 0) {
    console.error(`Broken imports reachable from the application (${problems.length}):`);
    for (const { importer, specifier, reason } of problems) {
      console.error(`  - ${importer}: ${specifier} (${reason})`);
    }
    process.exit(1);
  }
  console.log(`All imports across ${files} reachable files resolve and are declared.`);
}

module.exports = { checkImports };
