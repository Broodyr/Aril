import { accountsOf, hold, mount, pause, world } from './harness';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { h, reactive } from 'vue';
import ethereum from '@/providers/ethereum/networks/eth';
import base from '@/providers/ethereum/networks/base';
import bitcoin from '@/providers/bitcoin/networks/bitcoin';
import testnet from '@/providers/bitcoin/networks/bitcoin-testnet';
import litecoin from '@/providers/bitcoin/networks/litecoin';
import dogecoin from '@/providers/bitcoin/networks/dogecoin';
import polkadot from '@/providers/polkadot/networks/polkadot';
import kusama from '@/providers/polkadot/networks/kusama';
import solana from '@/providers/solana/networks/solana';
import type { BitcoinNetwork } from '@/providers/bitcoin/types/bitcoin-network';
import { getAddress } from '@/providers/bitcoin/types/bitcoin-network';
import { deriveChildPublicKey } from '@enkryptcom/signer-bitcoin';
import { recordExposedKey } from '@/libs/exposed-keys';
import BrowserStorage from '@/libs/common/browser-storage';
import { InternalStorageNamespace } from '@/types/provider';
import type { BaseNetwork } from '@/types/base-network';
import Deposit from '@action/views/deposit/index.vue';
import HeaderAccount from '@action/components/accounts-header/components/header-accounts.vue';
import type { EnkryptAccount } from '@enkryptcom/types';

// Which address the wallet gives to someone who pays you: what Deposit shows,
// what its QR code holds, and what Copy copies.

vi.mock('@action/utils/receive-waits', () => ({
  DEPOSIT_PATIENCE: 400,
  COPY_PATIENCE: 300,
}));
vi.mock('qrcode.vue', () => ({
  default: {
    props: ['value'],
    render: ({ value }: any) => h('i', { class: 'qr', 'data-value': value }),
  },
}));
vi.mock('@/libs/domain-state', () => ({
  default: class {
    getCurrentDomain = async () => 'https://dapp.example';
  },
}));

const copied: string[] = [];
let isClipboardBroken = false;
beforeEach(async () => {
  copied.length = 0;
  isClipboardBroken = false;
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        if (isClipboardBroken) throw new Error('not allowed');
        copied.push(text);
      },
    },
  });
  await new BrowserStorage(InternalStorageNamespace.exposedKeys).clear();
  const root = document.createElement('div');
  root.id = 'app'; // dialogs open in it
  document.body.append(root);
});

const receive = (
  network: BitcoinNetwork,
  account: EnkryptAccount,
  index: number,
) =>
  getAddress(
    deriveChildPublicKey(account.extendedPublicKey!, 0, index),
    network.networkInfo,
  );
/** The servers know of a payment to this address. */
const pay = (network: BitcoinNetwork, address: string) => {
  const chain = network === bitcoin ? world.bitcoin : world.otherCoin;
  chain.coins.push({ address, value: 50_000, height: 800_000, script: '51' });
};
const nextTurn = () => pause(30);

const openDeposit = async (network: BaseNetwork, account: EnkryptAccount) => {
  const props = reactive({ network, account, showDeposit: false });
  const page = mount({ render: () => h(Deposit as any, props) });
  props.showDeposit = true;
  await nextTurn();
  const one = (selector: string) =>
    document.querySelector<HTMLElement>(selector);
  return {
    ...page,
    props,
    address: () => one('.deposit__account-info p')?.textContent ?? '',
    qr: () => one('.qr')?.dataset.value,
    click: async (selector: string) => {
      one(selector)!.click();
      await nextTurn();
    },
    isCopyable: () => !!one('.deposit__account-copy'),
  };
};
const openHeader = async (network: BaseNetwork, account: EnkryptAccount) => {
  const props = reactive({
    network,
    account,
    name: account.name,
    address: network.displayAddress(account.address),
  });
  mount({ render: () => h(HeaderAccount as any, props) });
  await nextTurn();
  const notice = () =>
    document.querySelector('.account .notification')?.textContent!.trim() ?? '';
  return {
    props,
    notice,
    copy: async () => {
      const icons = document.querySelectorAll<HTMLElement>(
        '.account__actions--copy:not([href])',
      );
      icons[icons.length - 2].click();
      await nextTurn();
    },
  };
};
/** what a scan of an account's addresses asks */
const ASKS = /^(btc balance|coin (balance|history))/;

describe('The QR code', () => {
  it.each([
    [ethereum, 'ethereum:'],
    [base, ''],
    [polkadot, ''],
    [kusama, ''],
    [solana, 'solana:'],
    [bitcoin, 'bitcoin:'],
    [litecoin, 'litecoin:'],
    [dogecoin, 'dogecoin:'],
  ])('starts as wallets of that chain read it', async (network, scheme) => {
    const [account] = await accountsOf(network);
    const page = await openDeposit(network, account);
    await vi.waitFor(() => expect(page.qr()).toBeTruthy(), 5000);
    expect(page.qr()).toBe(`${scheme}${page.address()}`);
    expect(page.address()).toBe(network.displayAddress(account.address));
    expect(testnet.uriScheme).toBe('bitcoin');
  });
});

describe.each([
  ['Bitcoin', bitcoin],
  ['Litecoin', litecoin],
  ['Dogecoin', dogecoin],
])('A %s account', (_name, network) => {
  let account: EnkryptAccount;
  beforeEach(async () => {
    [account] = await accountsOf(network);
  });

  it('gives its next unused address, in Deposit and with Copy', async () => {
    pay(network, receive(network, account, 0));
    pay(network, receive(network, account, 1));
    const unused = receive(network, account, 2);
    const page = await openDeposit(network, account);
    await vi.waitFor(() => expect(page.address()).toBe(unused), 5000);
    expect(page.text()).not.toMatch(/may have been used/);
    await page.click('.deposit__account-copy');
    expect(copied).toEqual([unused]);

    const header = await openHeader(network, account);
    await header.copy();
    await vi.waitFor(() => expect(copied).toEqual([unused, unused]), 5000);
    expect(header.notice()).toBe(
      `Copied ${unused.slice(0, 8)}...${unused.slice(-6)}`,
    );
  });

  it('shows no address until it is known, and then keeps it', async () => {
    const unused = receive(network, account, 1);
    pay(network, receive(network, account, 0));
    const answers = hold(ASKS);
    const page = await openDeposit(network, account);
    expect(answers.held.length).toBeGreaterThan(0);
    expect(page.text()).toMatch(/Finding an unused address/);
    expect(page.address()).toBe('…');
    expect(page.qr()).toBeUndefined();
    expect(page.isCopyable()).toBe(false);
    answers.release();
    await vi.waitFor(() => expect(page.address()).toBe(unused), 5000);
  });

  it('says when no server answers in time, and doesn’t change it later', async () => {
    pay(network, receive(network, account, 0));
    const answers = hold(ASKS);
    const page = await openDeposit(network, account);
    await vi.waitFor(() =>
      expect(page.text()).toMatch(/may have been used before/),
    );
    const shown = page.address();
    expect(shown).toBe(receive(network, account, 0));
    expect(page.qr()).toContain(shown);
    answers.release();
    await pause(200);
    expect(page.address()).toBe(shown);
    // unless asked to look again
    await page.click('.deposit__unchecked a');
    await vi.waitFor(
      () => expect(page.address()).toBe(receive(network, account, 1)),
      5000,
    );
    expect(page.text()).not.toMatch(/may have been used before/);
  });

  it('goes on from what it knew when the servers fail', async () => {
    pay(network, receive(network, account, 0));
    pay(network, receive(network, account, 3));
    await network.getReceiveAddress(account.address); // a scan from before
    const { forgetHDScan } =
      await import('@/providers/bitcoin/libs/hd-account');
    forgetHDScan(account, network.networkInfo);
    world.before = async what => {
      if (ASKS.test(what)) throw new Error('down');
    };
    const header = await openHeader(network, account);
    await header.copy();
    await vi.waitFor(() => expect(copied).toHaveLength(1), 5000);
    expect(copied).toEqual([receive(network, account, 4)]);
    expect(header.notice()).toMatch(/^Copied .*may have been used before/);
    const page = await openDeposit(network, account);
    await vi.waitFor(() =>
      expect(page.address()).toBe(receive(network, account, 4)),
    );
    expect(page.text()).toMatch(/may have been used before/);
  });

  it('never gives an address whose key is out, even without a server', async () => {
    await recordExposedKey(receive(network, account, 0), 'site-key', 'a site');
    world.before = async what => {
      if (ASKS.test(what)) throw new Error('down');
    };
    const header = await openHeader(network, account);
    await header.copy();
    await vi.waitFor(() =>
      expect(copied).toEqual([receive(network, account, 1)]),
    );
  });

  it('copies nothing when another account is picked meanwhile', async () => {
    const answers = hold(ASKS);
    const header = await openHeader(network, account);
    await header.copy();
    expect(header.notice()).toBe('Finding an unused address…');
    const [, second] = await accountsOf(network);
    header.props.account = second;
    header.props.address = network.displayAddress(second.address);
    await nextTurn();
    expect(header.notice()).toBe('');
    answers.release();
    await pause(500);
    expect(copied).toEqual([]);
    // and that one can be copied
    await header.copy();
    await vi.waitFor(
      () => expect(copied).toEqual([receive(network, second, 0)]),
      5000,
    );
  });

  it('copies once however often it is pressed', async () => {
    const header = await openHeader(network, account);
    await Promise.all([header.copy(), header.copy(), header.copy()]);
    await vi.waitFor(() => expect(copied).toHaveLength(1), 5000);
    await pause(200);
    expect(copied).toHaveLength(1);
  });

  it('that was imported has its one address, at once', async () => {
    const imported = { ...account, extendedPublicKey: undefined };
    const answers = hold(ASKS);
    const page = await openDeposit(network, imported);
    expect(page.address()).toBe(network.displayAddress(account.address));
    const header = await openHeader(network, imported);
    await header.copy();
    expect(copied).toEqual([network.displayAddress(account.address)]);
    expect(header.notice()).toBe('Address copied');
    answers.release();
  });
});

it('Copy says when the clipboard refuses', async () => {
  isClipboardBroken = true;
  const [account] = await accountsOf(ethereum);
  const header = await openHeader(ethereum, account);
  await header.copy();
  expect(header.notice()).toBe("Couldn't copy the address");
});
