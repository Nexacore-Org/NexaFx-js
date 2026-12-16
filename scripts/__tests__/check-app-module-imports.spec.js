const fs = require('fs');
const os = require('os');
const path = require('path');
const { checkImports } = require('../check-app-module-imports');

function fixture(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'imports-'));
  for (const [name, body] of Object.entries({ 'package.json': '{"dependencies":{}}', ...files })) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), body);
  }
  return root;
}

describe('check-app-module-imports', () => {
  it('resolves files, index.ts and .json', () => {
    const root = fixture({
      'src/main.ts': "import './a';\nimport './dir';\nimport './d.json';",
      'src/a.ts': '',
      'src/dir/index.ts': '',
      'src/d.json': '{}',
    });
    expect(checkImports(root).problems).toEqual([]);
  });

  it.each([
    ['direct', { 'src/main.ts': "import './missing';" }, './missing'],
    ['transitive', { 'src/main.ts': "import './a';", 'src/a.ts': "import './gone';" }, './gone'],
    ['bare specifier', { 'src/main.ts': "import x from 'left-pad';" }, 'left-pad'],
  ])('reports a %s failure', (_name, files, specifier) => {
    expect(checkImports(fixture(files)).problems).toEqual([expect.objectContaining({ specifier })]);
  });
});
