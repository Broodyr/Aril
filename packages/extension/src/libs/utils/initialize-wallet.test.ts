// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EnkryptAccount, NetworkNames, WalletType } from '@enkryptcom/types';
import { initAccounts } from './initialize-wallet';

const existing = new Map<NetworkNames, Partial<EnkryptAccount>[]>();
const usedAccounts = new Set<string>();

vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock('../backup-state', () => ({ default: class {} }));
vi.mock('@/libs/keyring/keyring', () => ({ default: class {} }));
vi.mock('@/libs/utils/accounts', () => ({
  getAccountsByNetworkName: async (name: NetworkNames) =>
    existing.get(name) ?? [],
}));
vi.mock('@/providers/ethereum/networks', () => ({
  default: { ethereum: { basePath: 'evm', signer: ['evm'] } },
}));
vi.mock('@/providers/polkadot/networks', () => ({
  default: { polkadot: { basePath: 'dot', signer: ['dot'] } },
}));
vi.mock('@/providers/solana/networks', () => ({
  default: { solana: { basePath: 'sol', signer: ['sol'] } },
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
  isHDAccountUsed: async (xpub: string) => usedAccounts.has(xpub),
}));

/** counts accounts per path, as the real keyring's path indexes do */
const fakeKeyring = () => {
  const saved: { name: string; basePath: string }[] = [];
  return {
    saved,
    saveNewAccount: async (key: { name: string; basePath: string }) => {
      saved.push(key);
    },
    getNewAccount: async ({ basePath }: { basePath: string }) => ({
      extendedPublicKey: `${basePath}#${
        saved.filter(s => s.basePath === basePath).length
      }`,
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
  });

  it('gives a new wallet one account per coin, and discovers used ones', async () => {
    usedAccounts.add("m/84'/2'#1");
    const keyring = fakeKeyring();
    await initAccounts(keyring as any);
    expect(keyring.saved.map(s => [s.name, s.basePath])).toEqual([
      ['EVM Account 1', 'evm'],
      ['Substrate Account 1', 'dot'],
      ['Bitcoin Account 1', "m/84'/0'"],
      ['Litecoin Account 1', "m/84'/2'"],
      ['Dogecoin Account 1', "m/44'/3'"],
      ['Bitcoin Testnet4 Account 1', "m/84'/1'"],
      ['Litecoin Account 2', "m/84'/2'"],
      ['Solana Account 1', 'sol'],
    ]);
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
