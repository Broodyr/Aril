import { describe, it, expect, vi } from 'vitest';
import {
  getExposedKeys,
  isKeyExposed,
  recordExposedKey,
} from '@/libs/exposed-keys';
import {
  dappAccountKey,
  getDappAccount,
  isDappAccount,
  setDappAccount,
} from '@/libs/dapp-accounts';
import { ProviderName } from '@/types/provider';

vi.mock('@/libs/common/browser-storage', () => ({
  default: class {
    vals: Record<string, unknown> = {};
    async get(key: string) {
      return this.vals[key] ?? null;
    }
    async set(key: string, val: unknown) {
      this.vals[key] = JSON.parse(JSON.stringify(val));
    }
    async remove(key: string) {
      delete this.vals[key];
    }
  },
}));

describe('exposed-key record (WP12)', () => {
  it('records an address once, lowercase, keeping how the key got out first', async () => {
    await recordExposedKey('BC1QSHOWN', 'site-key', 'app.example');
    await recordExposedKey('bc1qshown', 'message');
    expect(await isKeyExposed('bc1qShown')).toBe(true);
    expect((await getExposedKeys())['bc1qshown']).toMatchObject({
      via: 'site-key',
      domain: 'app.example',
    });
  });

  it('keeps every address when writes overlap', async () => {
    await Promise.all(
      ['0xa1', '0xa2', '0xa3'].map(a => recordExposedKey(a, 'typed-data')),
    );
    const all = await getExposedKeys();
    expect(['0xa1', '0xa2', '0xa3'].every(a => a in all)).toBe(true);
    expect(all['0xa1']).not.toHaveProperty('domain');
  });

  it('ignores an empty address', async () => {
    const before = Object.keys(await getExposedKeys()).length;
    await recordExposedKey('', 'psbt');
    expect(Object.keys(await getExposedKeys())).toHaveLength(before);
  });
});

describe('dApp account (WP12)', () => {
  it('is one for all EVM chains and one per Bitcoin-family network', () => {
    expect(
      dappAccountKey({ provider: ProviderName.ethereum, name: 'BASE' as any }),
    ).toBe('ethereum');
    expect(
      dappAccountKey({ provider: ProviderName.bitcoin, name: 'BTC' as any }),
    ).toBe('BTC');
    expect(
      dappAccountKey({ provider: ProviderName.polkadot, name: 'DOT' as any }),
    ).toBeNull();
  });

  it('is stored lowercase, matched without case, and can be cleared', async () => {
    await setDappAccount('ethereum', '0xAbC');
    const stored = await getDappAccount('ethereum');
    expect(isDappAccount(stored, '0xabc')).toBe(true);
    expect(isDappAccount(stored, '0xABC')).toBe(true);
    expect(isDappAccount(stored, '0xdef')).toBe(false);
    await setDappAccount('ethereum', null);
    expect(await getDappAccount('ethereum')).toBeNull();
    expect(isDappAccount(null, '0xabc')).toBe(false);
  });
});
