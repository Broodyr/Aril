// @vitest-environment node
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import chrome from './manifest.chrome';
import firefox from './manifest.firefox';
import opera from './manifest.opera';

const root = resolve(__dirname, '../..');
const pages = ['action.html', 'index.html', 'onboard.html'];
const styles = [
  ...readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' })
    .filter(file => /\.(vue|less|css)$/.test(file))
    .map(file => join('src', file)),
  ...pages,
];
const read = (file: string) => readFileSync(join(root, file), 'utf8');

describe('Styles and fonts of the wallet pages', () => {
  it.each(Object.entries({ firefox, chrome, opera }))(
    'come only from the add-on (%s)',
    (_browser, manifest: any) => {
      const policy: string = manifest.content_security_policy.extension_pages;
      expect(policy.split('; ')).toEqual([
        "script-src 'self' 'wasm-unsafe-eval'",
        "object-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "font-src 'self'",
      ]);
    },
  );

  // reads every style, which takes a while on a busy computer
  it('are not asked for elsewhere', { timeout: 60_000 }, () => {
    const remote = styles.filter(file =>
      /url\(\s*['"]?(https?:)?\/\/|@import[^;]*https?:|<link[^>]*https?:/.test(
        read(file),
      ),
    );
    expect(remote).toEqual([]);
  });

  it('ship Roboto with its licence', () => {
    const css = read('src/ui/action/styles/roboto.less');
    const files = [...css.matchAll(/url\('(.*?)'\)/g)].map(match => match[1]);
    expect(files).toHaveLength(2);
    for (const file of [...files, '/fonts/OFL.txt'])
      expect(existsSync(join(root, 'public', file)), file).toBe(true);
  });
});
