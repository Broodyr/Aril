// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EnkryptAccount, NetworkNames, WalletType } from '@enkryptcom/types';
import { initAccounts, waitForFoundAccounts } from './initialize-wallet';

const existing = new Map<NetworkNames, Partial<EnkryptAccount>[]>();
const usedAccounts = new Set<string>();
/** what a coin's node does instead of answering */
const nodes: Record<string, () => Promise<never>> = {};

vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock('@/libs/keyring/keyring', () => ({ default: class {} }));
vi.mock('@/libs/utils/accounts', () => ({
  getAccountsByNetworkName: async (name: NetworkNames) =>
    existing.get(name) ?? [],
}));
vi.mock('@/providers/ethereum/networks', () => ({
  default: { ethereum: { name: 'ETH', basePath: 'evm', signer: ['evm'] } },
}));
vi.mock('@/providers/polkadot/networks', () => ({
  default: { polkadot: { name: 'DOT', basePath: 'dot', signer: ['dot'] } },
}));
vi.mock('@/providers/solana/networks', () => ({
  default: { solana: { name: 'SOLANA', basePath: 'sol', signer: ['sol'] } },
}));
vi.mock('@/providers/bitcoin/networks', () => {
  const network = (name: string, name_long: string, basePath: string) => ({
    name,
    name_long,
    basePath,
    signer: ['btc'],
    networkInfo: {},
    api: async () => ({ getAddressStats: async () => [] }),
  });
  return {
    default: {
      bitcoin: network('BTC', 'Bitcoin', "m/84'/0'"),
      litecoin: network('LTC', 'Litecoin', "m/84'/2'"),
      dogecoin: network('DOGE', 'Dogecoin', "m/44'/3'"),
      bitcoinTest: network('BTCTest', 'Bitcoin Testnet4', "m/84'/1'"),
    },
  };
});
vi.mock('@/providers/bitcoin/libs/hd-account', () => ({
  isHDAccountUsed: async (xpub: string) => {
    await nodes[xpub.split('#')[0]]?.();
    return usedAccounts.has(xpub);
  },
}));

/** counts accounts per path, as the real keyring's path indexes do */
const fakeKeyring = () => {
  const saved: { name: string; basePath: string }[] = [];
  const next = (basePath: string) =>
    saved.filter(s => s.basePath === basePath).length;
  return {
    saved,
    saveNewAccount: async (key: { name: string; basePath: string }) => {
      saved.push(key);
    },
    getNewAccount: async ({ basePath }: { basePath: string }) => ({
      pathIndex: next(basePath),
      extendedPublicKey: `${basePath}#${next(basePath)}`,
    }),
  };
};
const seedAccount = {
  walletType: WalletType.mnemonic,
  isTestWallet: false,
};

describe('Wallet init: BTC-family accounts', () => {
  beforeEach(() => {
    existing.clear();
    usedAccounts.clear();
    Object.keys(nodes).forEach(key => delete nodes[key]);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('gives a new wallet one account per coin, and discovers used ones', async () => {
    usedAccounts.add("m/84'/2'#1");
    const keyring = fakeKeyring();
    await initAccounts(keyring as any);
    expect(await waitForFoundAccounts()).toBe(true);
    expect(keyring.saved.map(s => [s.name, s.basePath])).toEqual([
      ['EVM Account 1', 'evm'],
      ['Substrate Account 1', 'dot'],
      ['Solana Account 1', 'sol'],
      ['Bitcoin Account 1', "m/84'/0'"],
      ['Litecoin Account 1', "m/84'/2'"],
      ['Dogecoin Account 1', "m/44'/3'"],
      ['Bitcoin Testnet4 Account 1', "m/84'/1'"],
      ['Litecoin Account 2', "m/84'/2'"],
    ]);
  });

  const FIRST = [
    'EVM Account 1',
    'Substrate Account 1',
    'Solana Account 1',
    'Bitcoin Account 1',
    'Litecoin Account 1',
    'Dogecoin Account 1',
    'Bitcoin Testnet4 Account 1',
  ];

  it('makes every first account without waiting for a scan', async () => {
    vi.useFakeTimers();
    nodes["m/84'/0'"] = () => new Promise(() => {});
    usedAccounts.add("m/84'/2'#1");
    const keyring = fakeKeyring();
    await initAccounts(keyring as any);
    expect(keyring.saved.map(s => s.name).slice(0, 7)).toEqual(FIRST);
    // a coin whose node never answers holds up neither the next nor the end
    const found = waitForFoundAccounts();
    await vi.advanceTimersByTimeAsync(1000);
    expect(keyring.saved.map(s => s.name)).toContain('Litecoin Account 2');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await found).toBe(true);
    expect(await waitForFoundAccounts()).toBe(false);
  });

  it('goes on with the other coins when a scan fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    nodes["m/84'/0'"] = () => Promise.reject(new Error('down'));
    usedAccounts.add("m/84'/2'#1");
    const keyring = fakeKeyring();
    await initAccounts(keyring as any);
    await waitForFoundAccounts();
    expect(keyring.saved.map(s => s.name)).toEqual([
      ...FIRST,
      'Litecoin Account 2',
    ]);
  });

  it('makes the others when one chain’s account can’t be made', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const keyring = fakeKeyring();
    const save = keyring.saveNewAccount;
    keyring.saveNewAccount = async key => {
      if (key.basePath === 'evm') throw new Error('no');
      await save(key);
    };
    await initAccounts(keyring as any);
    expect(keyring.saved.map(s => s.name)).toEqual(FIRST.slice(1));
  });

  it('doesn’t add one twice that was added by hand meanwhile', async () => {
    usedAccounts.add("m/84'/0'#1");
    const keyring = fakeKeyring();
    nodes["m/84'/0'"] = async () => {
      delete nodes["m/84'/0'"];
      await keyring.saveNewAccount({ name: 'Mine', basePath: "m/84'/0'" });
      return undefined as never;
    };
    await initAccounts(keyring as any);
    await waitForFoundAccounts();
    expect(
      keyring.saved.filter(s => s.basePath === "m/84'/0'").map(s => s.name),
    ).toEqual(['Bitcoin Account 1', 'Mine']);
  });

  it('adds the new coins to an existing wallet without touching Bitcoin', async () => {
    existing.set(NetworkNames.Ethereum, [seedAccount]);
    existing.set(NetworkNames.Polkadot, [seedAccount]);
    existing.set(NetworkNames.Solana, [seedAccount]);
    existing.set(NetworkNames.Bitcoin, [seedAccount]);
    usedAccounts.add("m/84'/0'#0");
    const keyring = fakeKeyring();
    await initAccounts(keyring as any);
    expect(keyring.saved.map(s => s.name)).toEqual([
      'Litecoin Account 1',
      'Dogecoin Account 1',
      'Bitcoin Testnet4 Account 1',
    ]);
  });

  it("doesn't count an imported key as the coin's seed account", async () => {
    existing.set(NetworkNames.Litecoin, [
      { walletType: WalletType.privkey, isTestWallet: false },
    ]);
    const keyring = fakeKeyring();
    await initAccounts(keyring as any);
    expect(keyring.saved.map(s => s.name)).toContain('Litecoin Account 1');
  });
});
