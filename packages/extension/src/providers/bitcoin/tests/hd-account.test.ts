// @vitest-environment node
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { stored } from '@/libs/common/tests/memory-browser-storage';
import {
  BitcoinSigner,
  deriveChildPublicKey,
} from '@enkryptcom/signer-bitcoin';
import { EnkryptAccount } from '@enkryptcom/types';
import bitcoinNetworks from '../networks';
import {
  AddressStats,
  GAP_LIMIT,
  getHDAccountScan,
  isHDAccountUsed,
  markHDAddressUsed,
  scanHDAccount,
} from '../libs/hd-account';

vi.mock(
  '@/libs/common/browser-storage',
  () => import('@/libs/common/tests/memory-browser-storage'),
);

const MNEMONIC = {
  mnemonic:
    'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
};
const { networkInfo } = bitcoinNetworks.bitcoin;
let xpub = '';
const addressAt = (change: number, index: number) =>
  bitcoinNetworks.bitcoin.displayAddress(
    deriveChildPublicKey(xpub, change, index),
  );

/** A fake indexer: the given [chain, index] addresses have history and 1000 sats. */
const fakeIndexer = (used: [number, number][]) => {
  const usedSet = new Set(used.map(([c, i]) => addressAt(c, i)));
  const requests: string[][] = [];
  const fetchStats = async (addresses: string[]): Promise<AddressStats[]> => {
    requests.push(addresses);
    return addresses.map(address => ({
      address,
      txCount: usedSet.has(address) ? 1 : 0,
      balance: usedSet.has(address) ? 1000 : 0,
    }));
  };
  return { fetchStats, requests };
};

describe('BIP-84 account scan', () => {
  beforeAll(async () => {
    xpub = await new BitcoinSigner().getExtendedPublicKey(
      MNEMONIC,
      "m/84'/0'/0'",
    );
  });

  it('an unused account checks GAP_LIMIT addresses per chain', async () => {
    const { fetchStats, requests } = fakeIndexer([]);
    const { scan, lastUsed } = await scanHDAccount({
      extendedPublicKey: xpub,
      networkInfo,
      fetchStats,
    });
    expect(requests.map(r => r.length)).toEqual([GAP_LIMIT, GAP_LIMIT]);
    expect(lastUsed).toEqual([-1, -1]);
    expect(scan.nextReceive.address).toBe(
      'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu',
    );
    expect(scan.nextChange.address).toBe(
      'bc1q8c6fshw2dlwun7ekn9qwf37cu2rn755upcp6el',
    );
    expect(scan.addresses).toHaveLength(2);
  });

  it('follows usage past the first window and stops after the gap', async () => {
    // receive 21 is inside the window after receive 1, so the scan extends
    const { fetchStats } = fakeIndexer([
      [0, 0],
      [0, 1],
      [0, 21],
      [1, 0],
      [1, 1],
      [1, 2],
    ]);
    const { scan, lastUsed } = await scanHDAccount({
      extendedPublicKey: xpub,
      networkInfo,
      fetchStats,
    });
    expect(lastUsed).toEqual([21, 2]);
    expect(scan.nextReceive.path).toEqual({ change: 0, index: 22 });
    // receive addresses after the last used one, the next first (WP12)
    expect(scan.unusedReceive[0]).toEqual(scan.nextReceive);
    expect(scan.unusedReceive[1].path).toEqual({ change: 0, index: 23 });
    expect(scan.unusedReceive[1].address).toBe(addressAt(0, 23));
    expect(scan.nextChange.path).toEqual({ change: 1, index: 3 });
    expect(scan.nextChange.address).toBe(addressAt(1, 3));
    expect(scan.addresses.filter(a => a.txCount > 0).map(a => a.path)).toEqual([
      { change: 0, index: 0 },
      { change: 0, index: 1 },
      { change: 0, index: 21 },
      { change: 1, index: 0 },
      { change: 1, index: 1 },
      { change: 1, index: 2 },
    ]);
    expect(scan.addresses.reduce((s, a) => s + a.balance, 0)).toBe(6000);
  });

  it("keeps each address's answer on whether it spent", async () => {
    const spentAddress = addressAt(0, 0);
    const { scan } = await scanHDAccount({
      extendedPublicKey: xpub,
      networkInfo,
      fetchStats: async addresses =>
        addresses.map(address => ({
          address,
          txCount:
            address === spentAddress || address === addressAt(0, 1) ? 2 : 0,
          balance: 1000,
          spent: address === spentAddress,
        })),
    });
    expect(
      scan.addresses.slice(0, 2).map(a => [a.path.index, a.spent]),
    ).toEqual([
      [0, true],
      [1, false],
    ]);
  });

  it('misses coins beyond the gap, like every BIP-84 wallet', async () => {
    const { fetchStats } = fakeIndexer([
      [0, 0],
      [0, 22],
    ]);
    const { lastUsed } = await scanHDAccount({
      extendedPublicKey: xpub,
      networkInfo,
      fetchStats,
    });
    expect(lastUsed[0]).toBe(0);
  });

  it('the cached position sizes the first request', async () => {
    const { fetchStats, requests } = fakeIndexer([
      [0, 0],
      [0, 21],
      [0, 40],
    ]);
    await scanHDAccount({
      extendedPublicKey: xpub,
      networkInfo,
      fetchStats,
      knownLastUsed: [40, -1],
    });
    // one request per chain: receive 0..60, change 0..19
    expect(requests.map(r => r.length)).toEqual([61, GAP_LIMIT]);
  });

  it('a cached position ahead of the indexer still moves change on', async () => {
    // change 0 was just broadcast and marked used; the indexer hasn't seen it
    const { fetchStats } = fakeIndexer([]);
    const { scan } = await scanHDAccount({
      extendedPublicKey: xpub,
      networkInfo,
      fetchStats,
      knownLastUsed: [-1, 0],
    });
    expect(scan.nextChange.path).toEqual({ change: 1, index: 1 });
  });

  it('a failed lookup fails the scan instead of ending a chain', async () => {
    await expect(
      scanHDAccount({
        extendedPublicKey: xpub,
        networkInfo,
        fetchStats: async () => {
          throw new Error('offline');
        },
      }),
    ).rejects.toThrow('offline');
    await expect(
      scanHDAccount({
        extendedPublicKey: xpub,
        networkInfo,
        fetchStats: async addresses =>
          addresses.slice(1).map(address => ({
            address,
            txCount: 0,
            balance: 0,
          })),
      }),
    ).rejects.toThrow('No data for');
  });

  it('account discovery looks at the receive chain only', async () => {
    const used = (list: [number, number][]) =>
      isHDAccountUsed(xpub, networkInfo, fakeIndexer(list).fetchStats);
    expect(await used([])).toBe(false);
    expect(await used([[0, 19]])).toBe(true);
    expect(await used([[1, 0]])).toBe(false);
  });
});

describe('A scan under way', () => {
  it('doesn’t take back an address that was used meanwhile', async () => {
    const account = { extendedPublicKey: xpub } as EnkryptAccount;
    let answer: () => void;
    const asked = new Promise<void>(resolve => (answer = resolve));
    const { fetchStats } = fakeIndexer([]);
    const scan = getHDAccountScan(account, networkInfo, async addresses => {
      await asked;
      return fetchStats(addresses);
    });
    await markHDAddressUsed(account, networkInfo, { change: 1, index: 3 });
    answer!();
    await scan;
    expect(
      await stored('BitcoinHDState', `${networkInfo.name}:${xpub}`),
    ).toEqual({ lastUsed: [-1, 3] });
  });
});
