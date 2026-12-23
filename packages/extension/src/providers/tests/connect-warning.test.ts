import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App, createApp, ref } from 'vue';
import { SignerType, WalletType } from '@enkryptcom/types';
import * as filters from '@action/utils/filters';
import { clearStored } from '@/libs/common/tests/memory-browser-storage';
import { setDappAccount } from '@/libs/dapp-accounts';
import { recordExposedKey } from '@/libs/exposed-keys';
import EthPopup from '../ethereum/ui/eth-connect-dapp.vue';
import BtcPopup from '../bitcoin/ui/btc-connect-dapp.vue';
import SolPopup from '../solana/ui/sol-connect-dapp.vue';
import EthNetworks from '../ethereum/networks';
import BtcNetworks from '../bitcoin/networks';
import SolNetworks from '../solana/networks';

// What a connect popup says about the account it is about to connect: a lookup
// that failed is never taken for "nothing to warn about".

const { state } = vi.hoisted(() => ({
  state: { accounts: [] as any[], network: '' },
}));
vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock('@/libs/window-promise', () => ({
  WindowPromiseHandler: async () => ({
    Request: ref({ params: [state.network] }),
    Resolve: ref(() => {}),
    options: {
      origin: 'https://dapp.example',
      site: 'dapp.example',
      title: '',
      faviconURL: '',
      url: '',
    },
  }),
}));
vi.mock(
  '@/libs/common/browser-storage',
  () => import('@/libs/common/tests/memory-browser-storage'),
);
vi.mock('@/libs/keyring/public-keyring', () => ({
  default: class {
    getAccounts = async (types: SignerType[]) =>
      state.accounts.filter(a => types.includes(a.signerType));
  },
}));
vi.mock('@/libs/utils/screening', () => ({
  isWalletRestricted: async () => false,
}));
vi.mock('@/providers/common/ui/connect-dapp/patience', () => ({
  CHECK_PATIENCE: 150,
}));

const G = [
  '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',
  'c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5',
  'f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9',
];
const fail = async () => {
  throw new Error('the node is down');
};
const never = () => new Promise<never>(() => {});

let app: App | undefined;
const open = (popup: any) => {
  const page = document.createElement('div');
  document.body.append(page);
  app = createApp(popup);
  app.config.globalProperties.$filters = filters as any;
  app.config.warnHandler = () => {};
  app.mount(page);
  const text = () => page.textContent!.replace(/[\s\u00a0]+/g, ' ');
  return {
    text,
    warning: () =>
      page
        .querySelector('.provider-connect-dapp__key-warning')
        ?.textContent!.replace(/[\s\u00a0]+/g, ' ')
        .trim() ?? '',
    amounts: () =>
      Array.from(page.querySelectorAll('.accounts-item__info-amount')).map(
        item => item.childNodes[0].textContent!.trim(),
      ),
    pick: async (name: string) => {
      const item = Array.from(
        page.querySelectorAll<HTMLElement>('.accounts-item'),
      ).find(el => el.textContent!.includes(name))!;
      item.click();
      await new Promise(resolve => setTimeout(resolve, 20));
    },
  };
};

beforeEach(async () => {
  await clearStored();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  app?.unmount();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const CHAINS = [
  {
    chain: 'Ethereum',
    popup: EthPopup,
    network: EthNetworks.ethereum,
    accounts: [1, 2, 3].map(n => ({
      name: `Account ${n}`,
      address: `0x${`${n}`.repeat(40)}`,
      signerType: SignerType.secp256k1,
    })),
    unseen: /its public key looks unseen/,
    unit: 10n ** 18n,
    holds: /Account 1 holds 1 ETH/,
  },
  {
    chain: 'Bitcoin',
    popup: BtcPopup,
    network: BtcNetworks.bitcoin,
    accounts: G.map((x, i) => ({
      name: `Account ${i + 1}`,
      address: `0x02${x}`,
      signerType: SignerType.secp256k1btc,
      basePath: "m/84'/0'",
      walletType: WalletType.mnemonic,
    })),
    unseen: /no one has seen its keys yet/,
    unit: 10n ** 8n,
    holds: /Account 1 holds 1 BTC/,
  },
];

describe.each(CHAINS)(
  'the $chain connect popup',
  ({ popup, network, accounts, unseen, unit, holds }) => {
    type Ask = (index: number) => Promise<any>;
    const start = (options: { balance?: Ask; isOut?: Ask } = {}) => {
      const { balance = async () => 1, isOut = async () => false } = options;
      // by account, whichever form of its address is asked for
      const indexOf = (address: string) =>
        accounts.findIndex(
          a =>
            a.address === address ||
            network.displayAddress(a.address) === address,
        );
      state.accounts = accounts;
      state.network = network.name;
      network.api = async () =>
        ({
          getBalance: async (address: string) =>
            (BigInt(await balance(indexOf(address))) * unit).toString(),
          hasSent: (address: string) => isOut(indexOf(address)),
          isKeyPublic: (address: string) => isOut(indexOf(address)),
        }) as any;
      return open(popup);
    };

    it('warns about an account with funds and a hidden key', async () => {
      const { warning } = start();
      await vi.waitFor(() => expect(warning()).toMatch(holds));
      expect(warning()).toMatch(unseen);
      expect(warning()).toContain('dapp.example');
    });

    it('warns also when the balance of another account fails', async () => {
      const { warning, amounts } = start({
        balance: async i => (i === 2 ? fail() : i + 1),
      });
      await vi.waitFor(() => expect(warning()).toMatch(holds));
      expect(warning()).toMatch(unseen);
      // and the others' balances are listed
      expect(amounts()).toEqual([
        `1 ${network.currencyName}`,
        `2 ${network.currencyName}`,
        `~ ${network.currencyName}`,
      ]);
    });

    it('says so when its own balance fails', async () => {
      const { warning } = start({
        balance: async i => (i === 0 ? fail() : 0),
      });
      await vi.waitFor(() =>
        expect(warning()).toMatch(/Account 1's balance couldn't be loaded/),
      );
      expect(warning()).toMatch(unseen);
    });

    it('says so when its key can’t be checked', async () => {
      const { warning } = start({ isOut: fail });
      await vi.waitFor(() => expect(warning()).toMatch(holds));
      expect(warning()).toMatch(/couldn't be checked/);
      expect(warning()).not.toMatch(unseen);
    });

    it('says so when nothing can be checked', async () => {
      const { warning } = start({ balance: fail, isOut: fail });
      await vi.waitFor(() =>
        expect(warning()).toMatch(/Neither Account 1's balance nor/),
      );
    });

    it('says that it is checking, and stops waiting for a silent node', async () => {
      const { warning } = start({ balance: never });
      await vi.waitFor(() => expect(warning()).toMatch(/^Checking/));
      await vi.waitFor(() =>
        expect(warning()).toMatch(/Account 1's balance couldn't be loaded/),
      );
    });

    it('takes an answer that comes late', async () => {
      const { warning } = start({
        balance: async () => {
          await new Promise(resolve => setTimeout(resolve, 250));
          return 1;
        },
      });
      await vi.waitFor(() => expect(warning()).toMatch(/couldn't be loaded/));
      await vi.waitFor(() => expect(warning()).toMatch(holds));
    });

    it('doesn’t warn without funds, or when the key is out', async () => {
      const empty = start({ balance: async () => 0, isOut: fail });
      await vi.waitFor(() => expect(empty.text()).toContain('Account 1'));
      await new Promise(resolve => setTimeout(resolve, 200));
      expect(empty.warning()).toBe('');
      app!.unmount();
      const seen = start({ balance: fail, isOut: async () => true });
      await new Promise(resolve => setTimeout(resolve, 200));
      expect(seen.text()).toContain('Account 1');
      expect(seen.warning()).toBe('');
    });

    it('checks the account that is picked', async () => {
      const { warning, pick } = start({
        balance: async i => (i === 1 ? fail() : 1),
        isOut: async i => i === 0,
      });
      await new Promise(resolve => setTimeout(resolve, 100));
      expect(warning()).toBe('');
      await pick('Account 2');
      expect(warning()).toMatch(/Account 2's balance couldn't be loaded/);
      await pick('Account 3');
      expect(warning()).toMatch(/Account 3 holds 1/);
      await pick('Account 1');
      expect(warning()).toBe('');
    });

    it('says nothing about the dApp account, and names it for others', async () => {
      const key = network === EthNetworks.ethereum ? 'ethereum' : network.name;
      await setDappAccount(key, accounts[1].address);
      const { warning, text, pick } = start({ balance: fail, isOut: fail });
      await vi.waitFor(() => expect(text()).toContain('Account 2'));
      await new Promise(resolve => setTimeout(resolve, 100));
      expect(warning()).toBe('');
      await pick('Account 1');
      expect(warning()).toContain('Connect Account 2, your dApp account');
    });
  },
);

it('the Ethereum popup needs no node for a key that is on record', async () => {
  const [{ popup, network, accounts }] = CHAINS;
  await recordExposedKey(accounts[0].address, 'encryption-key');
  state.accounts = accounts;
  state.network = network.name;
  network.api = async () =>
    ({ getBalance: async () => '1', hasSent: fail }) as any;
  const { warning, text } = open(popup);
  await vi.waitFor(() => expect(text()).toContain('Account 1'));
  await new Promise(resolve => setTimeout(resolve, 100));
  expect(warning()).toBe('');
});

it('the Solana popup lists the balances that it could load', async () => {
  state.accounts = [1, 2].map(n => ({
    name: `Account ${n}`,
    address: `0x${`${n}`.repeat(64)}`,
    signerType: SignerType.ed25519sol,
  }));
  state.network = SolNetworks.solana.name;
  SolNetworks.solana.api = async () =>
    ({
      getBalance: async (address: string) =>
        address.includes('2222') ? '3000000000' : fail(),
    }) as any;
  const { amounts } = open(SolPopup);
  await vi.waitFor(() => expect(amounts()).toEqual(['~ SOL', '3 SOL']));
});
