import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// Text that is drawn as a cut-out of its background can't be seen without one:
// the title of Ethereum's confirm screen was there, but invisible.

it('transparent text has a background to show', () => {
  const src = join(__dirname, '../..');
  const invisible = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter(file => /\.(vue|less)$/.test(file))
    .filter(file =>
      (readFileSync(join(src, file), 'utf8').match(/\{[^{}]*/g) ?? []).some(
        block =>
          /-webkit-text-fill-color:\s*transparent/.test(block) &&
          !/background(-image)?:/.test(block),
      ),
    );
  expect(invisible).toEqual([]);
});
