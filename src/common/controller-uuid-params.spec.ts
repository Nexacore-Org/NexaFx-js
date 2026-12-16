import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

const SRC = join(__dirname, '..');
// Invoice ids are not UUIDs; the legacy transactions tree is slated for removal (#1628).
const EXEMPT = ['payments/', 'modules/transactions/'];

function controllers(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return controllers(path);
    return name.endsWith('.controller.ts') ? [path] : [];
  });
}

describe('controller id params', () => {
  it('always validate :id and :userId as UUIDs', () => {
    const offenders = controllers(SRC)
      .map((path) => relative(SRC, path))
      .filter((path) => !EXEMPT.some((prefix) => path.startsWith(prefix)))
      .filter((path) => /@Param\('(id|userId)'\)/.test(readFileSync(join(SRC, path), 'utf8')));

    expect(offenders).toEqual([]);
  });
});
