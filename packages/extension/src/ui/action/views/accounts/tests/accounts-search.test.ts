import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from 'vue';
import { createPinia } from 'pinia';
import { WalletType } from '@enkryptcom/types';
import * as filters from '@action/utils/filters';

const { state } = vi.hoisted(() => ({
  bytes: (globalThis.Uint8Array = Object.getPrototypeOf(Buffer)),
  state: { calls: [] as string[][] },
}));
vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock('@/libs/keyring/client', () => ({
  deleteAccount: async (address: string) =>
    state.calls.push(['delete', address]),
  renameAccount: async (address: string, name: string) =>
    state.calls.push(['rename', address, name]),
}));
vi.mock('@/libs/keyring/public-keyring', () => ({
  default: class {
    getAccounts = async () => [];
  },
}));
vi.mock('@/libs/dapp-accounts', () => ({
  dappAccountKey: () => null,
  getDappAccount: async () => null,
  isDappAccount: () => false,
  setDappAccount: async () => {},
}));
vi.mock('@action/views/import-account/index.vue', () => ({
  default: { render: () => null },
}));
vi.mock('../components/add-account-form.vue', () => ({
  default: { render: () => null },
}));

import Accounts from '../index.vue';

const account = (name: string, digit: string, walletType: WalletType) => ({
  name,
  address: `0x${digit.repeat(40)}`,
  walletType,
});
const ACCOUNTS = [
  account('Main', '1', WalletType.mnemonic),
  account('Old key', '2', WalletType.privkey),
  account('Savings', '3', WalletType.privkey),
];

/** Opens the list with this typed into its search box. */
const open = async (search: string) => {
  const page = document.createElement('div');
  page.id = 'app'; // where dialogs go
  document.body.replaceChildren(page);
  const app = createApp(Accounts, {
    network: {
      name: 'ETH',
      currencyName: 'ETH',
      signer: ['secp256k1'],
      identicon: () => '',
      displayAddress: (address: string) => address,
    },
    accountInfo: {
      selectedAccount: ACCOUNTS[0],
      activeAccounts: ACCOUNTS,
      inactiveAccounts: [],
      activeBalances: ['1.11', '2.22', '3.33'],
    },
    showAccounts: true,
    toggle: () => {},
  });
  app.config.globalProperties.$filters = filters as any;
  app.config.warnHandler = () => {};
  app.use(createPinia()).mount(page);
  const input = page.querySelector('input')!;
  input.value = search;
  input.dispatchEvent(new Event('input'));
  const rows = () => Array.from(page.querySelectorAll('.accounts-item'));
  await vi.waitFor(() => expect(rows()).toHaveLength(1), { timeout: 3000 });
  const press = async (text: string, within: ParentNode = document) => {
    const found = await vi.waitFor(() => {
      const button = Array.from(within.querySelectorAll('a')).find(
        el => el.textContent!.trim() === text,
      );
      if (!button) throw new Error(`no ${text}`);
      return button;
    });
    found.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  };
  const menu = async (text: string) => {
    rows()[0]
      .querySelector('.accounts-item__more')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await press(text, page);
  };
  return { rows, press, menu };
};

beforeEach(() => {
  state.calls.length = 0;
});

describe('accounts found by a search', () => {
  it('show their own balance', async () => {
    const { rows } = await open('sav');
    expect(rows()[0].textContent).toContain('Savings');
    expect(rows()[0].textContent).toContain('3.33');
  });

  it('are the ones that get deleted, by name', async () => {
    const { press, menu } = await open('sav');
    await menu('Delete');
    await vi.waitFor(() => {
      const text = document.body.textContent!.replace(/\s+/g, ' ');
      expect(text).toContain('Delete Savings?');
      expect(text).toContain(ACCOUNTS[2].address);
      expect(text).toContain('private key');
      expect(text).not.toContain('anytime');
    });
    await press('Delete account');
    await vi.waitFor(() =>
      expect(state.calls).toEqual([['delete', ACCOUNTS[2].address]]),
    );
  });

  it('are the ones that get renamed', async () => {
    const { press, menu } = await open('sav');
    await menu('Rename');
    const input = await vi.waitFor(() => {
      const found = document.querySelector<HTMLInputElement>(
        '.rename-account-form input',
      );
      expect(found?.value).toBe('Savings');
      return found!;
    });
    input.value = 'Cold';
    input.dispatchEvent(new Event('input'));
    await press('Rename account');
    await vi.waitFor(() =>
      expect(state.calls).toEqual([['rename', ACCOUNTS[2].address, 'Cold']]),
    );
  });
});
