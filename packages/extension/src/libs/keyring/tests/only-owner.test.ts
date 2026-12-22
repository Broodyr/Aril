// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Only the background may have a keyring that can change the wallet. A page
// with its own would write behind the background's back, and keep going after
// a reset. Pages use libs/keyring/client and PublicKeyRing.

const SRC = path.resolve(__dirname, '../../..');
const KEYRING = 'libs/keyring/keyring.ts';
const PAGES = [
  'ui/action/main.ts',
  'ui/onboard/main.ts',
  'ui/provider-pages/main.ts',
  'scripts/contentscript.ts',
  'scripts/inject.ts',
];

const read = (file: string) => fs.readFileSync(path.join(SRC, file), 'utf8');
const resolve = (from: string, name: string): string | null => {
  const base = name.startsWith('@/')
    ? name.slice(2)
    : name.startsWith('@action/')
      ? `ui/action/${name.slice(8)}`
      : name.startsWith('.')
        ? path.posix.join(path.posix.dirname(from), name)
        : null;
  if (base === null) return null;
  const file = ['', '.ts', '.vue', '.js', '/index.ts', '/index.vue']
    .map(end => base + end)
    .concat(base.replace(/\.js$/, '.ts'))
    .find(candidate => {
      const full = path.join(SRC, candidate);
      return fs.existsSync(full) && fs.statSync(full).isFile();
    });
  if (!file) throw new Error(`${from} imports ${name}, which was not found`);
  return /\.(ts|vue)$/.test(file) ? file : null;
};
/** `import x from 'y'`, `export * from 'y'`, `import 'y'` and `import('y')`,
 * without those for types only */
const IMPORT =
  /(?:^|\n)\s*(?:import|export)\s(?!type\s)[^'";]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]|\bimport\(\s*(?:\/\*.*?\*\/\s*)?['"]([^'"]+)['"]/g;
const imports = (file: string) =>
  [...read(file).matchAll(IMPORT)].map(m => m[1] ?? m[2] ?? m[3]);

/** every file that a page loads, with one that imports it */
const reachable = (entry: string) => {
  const seen = new Map<string, string>([[entry, '']]);
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop()!;
    for (const name of imports(file)) {
      const target = resolve(file, name);
      if (!target || seen.has(target)) continue;
      seen.set(target, file);
      queue.push(target);
    }
  }
  return seen;
};
const pathTo = (seen: Map<string, string>, file: string) => {
  const steps = [file];
  while (seen.get(steps[0])) steps.unshift(seen.get(steps[0])!);
  return steps.join(' > ');
};

describe('The keyring', () => {
  it('is found by this check in the background', () => {
    const seen = reachable('scripts/firefox/background.ts');
    expect(seen.has(KEYRING)).toBe(true);
    expect(seen.size).toBeGreaterThan(100);
  });

  it.each(PAGES)('is not loaded by %s', entry => {
    const seen = reachable(entry);
    if (seen.has(KEYRING)) expect.fail(pathTo(seen, KEYRING));
  });

  it('and what it stores are only opened in libs/keyring', () => {
    const files = fs
      .readdirSync(SRC, { recursive: true, encoding: 'utf8' })
      .map(file => file.replace(/\\/g, '/'))
      .filter(file => /\.(ts|vue)$/.test(file) && !/test|harness/.test(file));
    const uses = (pattern: RegExp) =>
      files.filter(file => pattern.test(read(file))).sort();
    expect(
      uses(/import\s+(?!type\b|\{)[^;]*from '@enkryptcom\/keyring'/),
    ).toEqual(['libs/keyring/keyring.ts']);
    expect(uses(/InternalStorageNamespace\.keyring\b/)).toEqual([
      'libs/background/reset.ts',
      'libs/keyring/keyring.ts',
      'libs/keyring/public-keyring.ts',
    ]);
    expect(uses(/new KeyRing(Base)?\(/)).toEqual([
      'libs/background/index.ts',
      'libs/keyring/keyring.ts',
    ]);
  });
});
