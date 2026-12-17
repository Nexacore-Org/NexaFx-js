import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

const SRC = join(__dirname, '..', '..');

const files = (readdirSync(SRC, { recursive: true }) as string[]).filter(
  (f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'),
);
const source = files.map((f) => readFileSync(join(SRC, f), 'utf8')).join('\n');

/** Resolves `NAME` and `Group.KEY` references, keeping groups apart. */
const constants = new Map<string, string>();
for (const m of source.matchAll(/\bconst ([A-Z_]+) = '([\w.-]+)'/g)) {
  constants.set(m[1]!, m[2]!);
}
for (const group of source.matchAll(
  /\b(?:const|enum) (\w+)\s*=?\s*\{([^{}]*)\}/g,
)) {
  for (const m of group[2]!.matchAll(/\b(\w+)\s*[:=]\s*'([\w.-]+)'/g)) {
    constants.set(`${group[1]}.${m[1]}`, m[2]!);
  }
}
const resolve = (token: string) =>
  token.startsWith("'") ? token.slice(1, -1) : constants.get(token);

const names = (pattern: RegExp) =>
  new Set([...source.matchAll(pattern)].map((m) => resolve(m[1]!)));

/** Listened for, but raised only by code that does not exist yet. */
const KNOWN_UNWIRED = new Set(['currency.updated', 'audit.**']);

describe('event wiring', () => {
  it('has an emitter for every @OnEvent name', () => {
    const listened = names(/@OnEvent\(\s*('[^']+'|[\w.]+)/g);
    const emitted = names(/\.emit(?:Async)?\(\s*('[^']+'|[\w.]+)/g);

    const orphans = [...listened].filter(
      (name) => name && !emitted.has(name) && !KNOWN_UNWIRED.has(name),
    );
    expect(orphans).toEqual([]);
  });
});
