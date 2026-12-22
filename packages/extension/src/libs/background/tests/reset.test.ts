// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BrowserStorage from '@/libs/common/browser-storage';
import {
  clearStored,
  storedKeys,
} from '@/libs/common/tests/memory-browser-storage';
import { finishReset, resetWallet, WALLET_NAMESPACES } from '../reset';

const { state } = vi.hoisted(() => ({
  state: { steps: [] as string[], onboardings: 0 },
}));
vi.mock('webextension-polyfill', () => ({
  default: { runtime: { reload: () => state.steps.push('restart') } },
}));
vi.mock('@/libs/utils/open-onboard', () => ({
  default: async () => state.onboardings++,
}));
vi.mock(
  '@/libs/common/browser-storage',
  () => import('@/libs/common/tests/memory-browser-storage'),
);

const keyring = (reset = async () => {}) =>
  ({
    lock: () => state.steps.push('lock'),
    reset: async () => {
      state.steps.push('clear the keyring');
      await reset();
    },
  }) as any;
const fill = () =>
  Promise.all(
    WALLET_NAMESPACES.map(name =>
      new BrowserStorage(name).set('key', { from: 'before' }),
    ),
  );

beforeEach(async () => {
  await clearStored();
  state.steps = [];
  state.onboardings = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('A reset', () => {
  it('locks first, then clears everything and restarts', async () => {
    await fill();
    const reset = resetWallet(keyring());
    expect(state.steps).toEqual(['lock']);
    await reset;
    expect(state.steps).toEqual(['lock', 'clear the keyring', 'restart']);
    expect(await storedKeys()).toEqual(['WalletReset/pending']);
  });

  it('clears what was written until the restart, once', async () => {
    await resetWallet(keyring());
    await fill();
    await finishReset();
    expect(await storedKeys()).toEqual([]);
    expect(state.onboardings).toBe(1);
    await fill();
    await finishReset();
    expect(await storedKeys()).toHaveLength(WALLET_NAMESPACES.length);
    expect(state.onboardings).toBe(1);
  });

  it('goes on after a restart when it could not clear everything', async () => {
    await fill();
    await resetWallet(
      keyring(async () => {
        throw new Error('disk');
      }),
    );
    expect(state.steps).toContain('restart');
    await finishReset();
    expect(await storedKeys()).toEqual([]);
  });

  it('knows every namespace there is', () => {
    const src = path.resolve(__dirname, '../../..');
    const names = fs
      .readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter(file => /\.(ts|vue)$/.test(file) && !/test/.test(file))
      .flatMap(file => [
        ...fs
          .readFileSync(path.join(src, file), 'utf8')
          .matchAll(
            /new (?:BrowserStorage|NetworkNameStorage)\(\s*([^,)]+?)\s*[,)]/g,
          ),
      ])
      .map(match => match[1])
      .filter(name => !/^(Internal|Polkadot)StorageNamespace\./.test(name));
    // the note that a reset is due, the loop that clears the others, one over
    // some of them (old-approvals.ts), and libs/network-names/convert.ts, whose
    // types only take one of these
    expect([...new Set(names)].sort()).toEqual([
      "'WalletReset'",
      'name',
      'namespace',
      'store',
    ]);
  });
});
