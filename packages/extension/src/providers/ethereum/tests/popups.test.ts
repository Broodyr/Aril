import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, ref } from 'vue';
import { createPinia } from 'pinia';
import { bytesToHex } from '@ethereumjs/util';
import { SignerType } from '@enkryptcom/types';
import * as filters from '@action/utils/filters';
import { toAnswer } from '@/libs/window-promise/handler';
import { typedDataHash } from '../libs/typed-data/canonical';
import { ACCOUNT, MAX, SPENDER, TOKEN, words } from './helpers';

const { state } = vi.hoisted(() => ({
  bytes: (globalThis.Uint8Array = Object.getPrototypeOf(Buffer)),
  state: {
    request: {} as any,
    resolve: (() => {}) as (answer: any) => void,
    signed: [] as any[],
    node: {} as any,
    tokenInfo: {} as any,
    now: 0,
  },
}));
vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock('@/libs/window-promise', () => ({
  WindowPromiseHandler: async () => ({
    Request: ref(state.request),
    Resolve: ref((answer: any) => state.resolve(answer)),
    options: {
      origin: 'https://dapp.example',
      site: 'dapp.example',
      title: '',
      faviconURL: '',
      url: '',
    },
  }),
}));
vi.mock('@/libs/utils/networks', async () => {
  const { network } = await import('./helpers');
  const withApi = {
    ...network,
    coingeckoID: 'ethereum',
    api: async () => ({
      getBalance: async () => state.node.balance(),
      getTokenInfo: async () => state.tokenInfo,
    }),
  };
  return {
    DEFAULT_EVM_NETWORK: withApi,
    getNetworkByName: async () => withApi,
  };
});
vi.mock('web3-eth', () => ({
  default: class {
    Contract = class {};
    getBlock = async () => ({ baseFeePerGas: state.node.baseFee });
    getFeeHistory = async () => ({
      oldestBlock: '0x1',
      baseFeePerGas: [state.node.baseFee, state.node.baseFee],
      gasUsedRatio: [0.5],
      reward: [Array(4).fill('0x5f5e100')],
    });
    getGasPrice = async () => '1000000000';
    getTransactionCount = async () => state.node.nonce;
    estimateGas = async () => state.node.gas();
    getCode = async () => '0x';
  },
}));
vi.mock('@/libs/market-data', () => ({
  default: class {
    getMarketData = async () => state.node.prices();
    getMarketInfoByContracts = async () => state.node.prices();
  },
}));
vi.mock('../libs/assets-handlers/token-lists', () => ({
  getKnownNetworkTokens: async () => ({}),
}));
vi.mock('@/libs/activity-state', () => ({
  default: class {
    addActivities = async () => {};
  },
}));
vi.mock('../libs/tx-broadcaster', () => ({ default: async () => '0xhash' }));
vi.mock('@/libs/json-tree-view', () => ({
  JsonTreeView: { props: ['data'], template: '<pre>{{ data }}</pre>' },
}));
vi.mock('../ui/libs/signer', () => {
  const sign = (pick: (o: any) => any) => async (options: any) => {
    state.signed.push(pick(options));
    throw { error: { code: 1, message: 'signing stops here' } };
  };
  return {
    TransactionSigner: sign(o => o.payload),
    MessageSigner: sign(o => o.payload),
    TypedMessageSigner: sign(o => o.typedData),
  };
});

import TransactionPopup from '../ui/eth-verify-transaction.vue';
import MessagePopup from '../ui/eth-sign-message.vue';
import TypedDataPopup from '../ui/eth-sign-typedata.vue';

const account = {
  name: 'Savings',
  address: ACCOUNT,
  signerType: SignerType.secp256k1,
};

const open = (popup: any, params: any[]) => {
  state.request = { params };
  const answers: any[] = [];
  state.resolve = value => answers.push(toAnswer(value));
  const page = document.createElement('div');
  const app = createApp(popup);
  app.config.globalProperties.$filters = filters as any;
  app.config.warnHandler = () => {};
  app.use(createPinia()).mount(page);
  const button = (name: string) =>
    Array.from(page.querySelectorAll('a.button, button')).find(
      el => el.textContent!.trim() === name,
    );
  const text = () => {
    const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
    const parts: string[] = [];
    while (walker.nextNode()) parts.push(walker.currentNode.textContent!);
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  };
  return {
    text,
    answers,
    isOn: (name: string) =>
      !!button(name) && !button(name)!.classList.contains('disabled'),
    press: (name: string) =>
      button(name)!.dispatchEvent(new MouseEvent('click', { bubbles: true })),
    shows: (expected: string) =>
      vi.waitFor(() => expect(text()).toContain(expected)),
  };
};
const openTx = (tx: any) =>
  open(TransactionPopup, [
    { from: ACCOUNT, chainId: '0x1', ...tx },
    account,
    'ETH',
  ]);
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  state.signed.length = 0;
  state.tokenInfo = { name: 'Wrapped Ether', symbol: 'WETH', decimals: 18 };
  state.node = {
    baseFee: '0x3b9aca00',
    nonce: 7,
    gas: () => 60000,
    balance: () => '0x8ac7230489e80000',
    prices: () => [{ current_price: 3000 }],
  };
});

describe('Ethereum transaction popup', () => {
  it('signs the approval it shows', async () => {
    const popup = openTx({
      to: TOKEN,
      value: '0x00',
      data: `0x095ea7b3${words(SPENDER, MAX)}`,
    });
    await popup.shows(
      'dapp.example asks you to let the spender below spend unlimited WETH',
    );
    expect(popup.text()).toContain(SPENDER);
    popup.press('Send');
    await vi.waitFor(() => expect(state.signed).toHaveLength(1));
    const [tx] = state.signed;
    expect(tx.to.toString()).toBe(TOKEN);
    expect(bytesToHex(tx.data)).toBe(`0x095ea7b3${words(SPENDER, MAX)}`);
    expect(tx.nonce).toBe(7n);
  });

  it('cannot be sent before it is shown', async () => {
    let answer: (gas: number) => void = () => {};
    state.node.gas = () => new Promise(resolve => (answer = resolve));
    const popup = openTx({ to: SPENDER, value: '0x1' });
    await popup.shows('Loading transaction');
    expect(popup.isOn('Send')).toBe(false);
    popup.press('Send');
    await settle();
    expect(state.signed).toEqual([]);
    answer(21000);
    await popup.shows("You're sending 0.000000000000000001 ETH");
    expect(popup.isOn('Send')).toBe(true);
  });

  it('shows why it could not load, and loads again on request', async () => {
    state.node.gas = () => {
      throw new Error('execution reverted');
    };
    const popup = openTx({ to: SPENDER, value: '0x1' });
    await popup.shows('execution reverted');
    expect(popup.isOn('Send')).toBe(false);
    popup.press('Send');
    await settle();
    expect(state.signed).toEqual([]);

    state.node.gas = () => 21000;
    popup.press('Try again');
    await popup.shows("You're sending");
    expect(popup.isOn('Send')).toBe(true);
    popup.press('Decline');
    await vi.waitFor(() => expect(popup.answers[0].error.code).toBe(4001));
  });

  it('tells the site what went wrong when declined after an error', async () => {
    state.node.gas = () => {
      throw new Error('execution reverted');
    };
    const popup = openTx({ to: SPENDER, value: '0x1' });
    await popup.shows('execution reverted');
    popup.press('Decline');
    await vi.waitFor(() =>
      expect(popup.answers[0].error.message).toBe('execution reverted'),
    );
  });

  it.each([
    ['prices', { prices: () => [null] }],
    [
      'the price service',
      {
        prices: () => {
          throw new Error('down');
        },
      },
    ],
    [
      'the balance',
      {
        balance: () => {
          throw new Error('down');
        },
      },
    ],
  ])('works without %s', async (_name, fail) => {
    Object.assign(state.node, fail);
    const popup = openTx({ to: SPENDER, value: '0x7ce66c50e2840000' });
    await popup.shows("You're sending 9 ETH");
    expect(popup.isOn('Send')).toBe(true);
    if (!('prices' in fail)) return;
    // the amount, and the fee
    await vi.waitFor(() =>
      expect(popup.text().match(/No price/g)?.length).toBeGreaterThan(1),
    );
    expect(popup.text()).not.toContain('$');
  });

  it('does not wait for prices', async () => {
    state.node.prices = () => new Promise(() => {});
    const popup = openTx({ to: SPENDER, value: '0x7ce66c50e2840000' });
    await popup.shows("You're sending 9 ETH");
    expect(popup.isOn('Send')).toBe(true);
    expect(popup.text()).not.toMatch(/\$|No price/);
  });

  it('shows and signs a contract creation', async () => {
    const popup = openTx({ value: '0x7ce66c50e2840000', data: '0x60806040' });
    await popup.shows('Contract creation');
    expect(popup.text()).toContain("You're sending 9 ETH");
    popup.press('Send');
    await vi.waitFor(() => expect(state.signed[0].to).toBeUndefined());
  });

  it('blocks a known call it cannot read', async () => {
    const popup = openTx({
      to: TOKEN,
      data: `0x095ea7b3${words(SPENDER)}ff`,
    });
    await popup.shows("It can't be sent");
    expect(popup.isOn('Send')).toBe(false);
    popup.press('Send');
    await settle();
    expect(state.signed).toEqual([]);
  });

  describe('fee', () => {
    const feeOf = (tx: any) => Number(tx.gasLimit * tx.maxFeePerGas) / 1e18;

    it('signs the fee it shows, whatever it would be now', async () => {
      const popup = openTx({ to: SPENDER, value: '0x1' });
      await popup.shows("You're sending");
      const shown = popup.text();
      state.node.gas = () => 9_000_000;
      popup.press('Send');
      await vi.waitFor(() => expect(state.signed).toHaveLength(1));
      expect(state.signed[0].gasLimit).toBe(60000n);
      expect(shown).toContain(`${feeOf(state.signed[0])} ETH`);
    });

    it.each([
      ['the fee has risen', { baseFee: '0x2540be400' }],
      ['it needs more gas', { gas: () => 9_000_000 }],
      ['the nonce is taken', { nonce: 8 }],
    ])('shows it again if after a while %s', async (_name, change) => {
      const popup = openTx({ to: SPENDER, value: '0x1' });
      await popup.shows("You're sending");
      const start = Date.now();
      vi.spyOn(Date, 'now').mockImplementation(() => start + 60_000);
      Object.assign(state.node, change);
      popup.press('Send');
      await popup.shows('The network has moved on');
      expect(state.signed).toEqual([]);
      await vi.waitFor(() => expect(popup.isOn('Send')).toBe(true), 3000);
      const shown = popup.text();
      popup.press('Send');
      await vi.waitFor(() => expect(state.signed).toHaveLength(1));
      expect(shown).toContain(`${feeOf(state.signed[0])} ETH`);
    });

    it('signs what it showed if that still does after a while', async () => {
      const popup = openTx({ to: SPENDER, value: '0x1' });
      await popup.shows("You're sending");
      const start = Date.now();
      vi.spyOn(Date, 'now').mockImplementation(() => start + 60_000);
      state.node.baseFee = '0x3b9aca01';
      popup.press('Send');
      await vi.waitFor(() => expect(state.signed).toHaveLength(1));
      expect(state.signed[0].maxFeePerGas % 2n).toBe(0n);
    });
  });
});

describe('Ethereum signature popups', () => {
  it('signs the message it shows', async () => {
    const popup = open(MessagePopup, [
      `0x${Buffer.from('Hi\n\0there').toString('hex')}`,
      account,
      'ETH',
    ]);
    await popup.shows('Hi \\u{0}there');
    popup.press('Sign');
    await vi.waitFor(() =>
      expect(state.signed[0].toString()).toBe('Hi\n\0there'),
    );
  });

  it.each([
    ['bank.example', true],
    ['https://bank.example', true],
    ['dapp.example@bank.example', true],
    ['dapp.example', false],
    ['https://dapp.example', false],
    ['https://dapp.example:443', false],
    ['https://dapp.example:8080', true],
    ['http://dapp.example', true],
  ])('warns if a sign-in names another site: %s', async (site, warns) => {
    const message = `${site} wants you to sign in with your Ethereum account:\n${ACCOUNT}\n\nNonce: 5`;
    const popup = open(MessagePopup, [
      `0x${Buffer.from(message).toString('hex')}`,
      account,
      'ETH',
    ]);
    await popup.shows('Nonce: 5');
    expect(popup.text().includes('is asking you to sign in to')).toBe(warns);
    // a warning, not a refusal
    popup.press('Sign');
    await vi.waitFor(() => expect(state.signed[0].toString()).toBe(message));
  });

  const permit = (message: any) => ({
    types: {
      EIP712Domain: [
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' },
      ],
      Permit: ['owner', 'spender', 'value', 'nonce', 'deadline'].map(
        (name, i) => ({ name, type: i < 2 ? 'address' : 'uint256' }),
      ),
    },
    primaryType: 'Permit',
    domain: { name: 'Free', chainId: 1, verifyingContract: TOKEN },
    message: {
      owner: ACCOUNT,
      spender: SPENDER,
      value: '2000000000000000000',
      nonce: 0,
      deadline: 1,
      ...message,
    },
  });

  it('signs the permit it shows, and nothing the site added', async () => {
    const data = permit({ amount: '1' });
    const popup = open(TypedDataPopup, [data, account, 'V4', 'ETH']);
    await popup.shows('Amount 2 WETH');
    expect(popup.text()).toContain(SPENDER);
    popup.press('Sign');
    await vi.waitFor(() => expect(state.signed).toHaveLength(1));
    expect(state.signed[0].message).not.toHaveProperty('amount');
    expect(state.signed[0].domain).not.toHaveProperty('name');
    expect(typedDataHash(state.signed[0], 'V4')).toBe(
      typedDataHash(data, 'V4'),
    );
  });

  it('cannot sign data it cannot show', async () => {
    const popup = open(TypedDataPopup, [
      permit({ value: '0.01' }),
      account,
      'V4',
      'ETH',
    ]);
    await popup.shows("message.value isn't a valid uint256");
    expect(popup.isOn('Sign')).toBe(false);
    popup.press('Sign');
    await settle();
    expect(state.signed).toEqual([]);
  });
});
