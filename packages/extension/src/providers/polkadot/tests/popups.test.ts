import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, ref } from 'vue';
import { createPinia } from 'pinia';
import { u8aToHex } from '@polkadot/util';
import { SignerType } from '@enkryptcom/types';
import * as filters from '@action/utils/filters';
import { toAnswer } from '@/libs/window-promise/handler';
import { calls, CHAINS, fakeApi, OTHER, OWN, payloadOf } from './fake-chain';

const { state } = vi.hoisted(() => ({
  bytes: (globalThis.Uint8Array = Object.getPrototypeOf(Buffer)),
  state: {
    request: {} as any,
    resolve: (() => {}) as (answer: any) => void,
    signed: [] as any[],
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
vi.mock('@/libs/activity-state', () => ({
  default: class {
    addActivities = async () => {};
  },
}));
vi.mock('@/libs/keyring/public-keyring', () => ({
  default: class {
    getAccount = async () => ({ name: 'Mine too' });
  },
}));
vi.mock('../ui/libs/signer', () => {
  const sign = async ({ payload }: any) => {
    state.signed.push(payload);
    throw { error: { code: 1, message: 'signing stops here' } };
  };
  return { TransactionSigner: sign, MessageSigner: sign };
});

import TransactionPopup from '../ui/dot-verify-transaction.vue';
import MessagePopup from '../ui/dot-sign-message.vue';

const open = (popup: any, asked: any) => {
  state.request = {
    params: [
      asked,
      { name: 'Dots', address: OWN, signerType: SignerType.sr25519 },
    ],
  };
  const answers: any[] = [];
  state.resolve = value => answers.push(toAnswer(value));
  const page = document.createElement('div');
  const app = createApp(popup);
  app.config.globalProperties.$filters = filters as any;
  app.use(createPinia()).mount(page);
  const button = (name: string) =>
    Array.from(page.querySelectorAll('a, button')).find(
      el => el.textContent!.trim() === name,
    )!;
  const text = () => {
    const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
    const parts: string[] = [];
    while (walker.nextNode()) parts.push(walker.currentNode.textContent!);
    return parts.join(' ').replace(/\s+/g, ' ');
  };
  return {
    text,
    answers,
    isOn: (name: string) => !button(name).classList.contains('disabled'),
    press: (name: string) =>
      button(name).dispatchEvent(new MouseEvent('click', { bubbles: true })),
    shows: (expected: string) =>
      vi.waitFor(() => expect(text()).toContain(expected)),
  };
};

beforeEach(() => {
  state.signed.length = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  CHAINS.dot.api = async () => ({ api: fakeApi('dot') }) as any;
});

describe('Polkadot transaction popup', () => {
  it('signs the transfer it shows', async () => {
    const popup = open(
      TransactionPopup,
      payloadOf(calls.transfer(15n * 10n ** 9n), {
        tip: '0x00000000000000000000000002540be4',
      }),
    );
    await popup.shows('1.5 DOT');
    const shown = popup.text();
    expect(shown).toContain(CHAINS.dot.displayAddress(OTHER));
    expect(shown).toContain('balances.transferKeepAlive');
    // the tip counts, in the fee too
    expect(shown).toContain('Tip (set by the site) 0.00390625 DOT');
    popup.press('Sign');
    await vi.waitFor(() => expect(state.signed).toHaveLength(1));
    const [payload] = state.signed;
    expect(u8aToHex(payload.toU8a({ method: true }))).toContain(
      calls.transfer(15n * 10n ** 9n),
    );
    expect(payload.tip.toBigInt()).toBe(39_062_500n);
  });

  it('counts the tip when the balance is short', async () => {
    CHAINS.dot.api = async () =>
      ({ api: fakeApi('dot', { free: 10n ** 9n }) }) as any;
    const popup = open(
      TransactionPopup,
      payloadOf(calls.remark, { tip: '0x0000000000000000000000003b9aca00' }),
    );
    await popup.shows('Not enough DOT for the network fee: 0.01 DOT short.');
  });

  it('cannot sign while it loads, or what it cannot read', async () => {
    CHAINS.dot.api = () => new Promise(() => {}) as any;
    const loading = open(TransactionPopup, payloadOf(calls.remark));
    await loading.shows('Reading the transaction');
    expect(loading.isOn('Sign')).toBe(false);
    loading.press('Sign');

    CHAINS.dot.api = async () => ({ api: fakeApi('dot') }) as any;
    const broken = open(TransactionPopup, payloadOf('0xfefe00'));
    await broken.shows('Try again');
    expect(broken.isOn('Sign')).toBe(false);
    broken.press('Sign');
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(state.signed).toEqual([]);
    broken.press('Decline');
    await vi.waitFor(() =>
      expect(broken.answers[0].error.message).toContain('Unable to find Call'),
    );
  });

  it('loads again when the node is back', async () => {
    CHAINS.dot.api = async () => {
      throw new Error('No answer from the node');
    };
    const popup = open(TransactionPopup, payloadOf(calls.remark));
    await popup.shows('No answer from the node');
    CHAINS.dot.api = async () => ({ api: fakeApi('dot') }) as any;
    popup.press('Try again');
    await popup.shows('system.remark');
    expect(popup.isOn('Sign')).toBe(true);
  });
});

describe('Polkadot raw data popup', () => {
  it('signs what it shows, in its wrapper', async () => {
    const popup = open(MessagePopup, '0x48690a7468657265');
    await popup.shows('Hi there');
    popup.press('Sign');
    await vi.waitFor(() => expect(state.signed).toHaveLength(1));
    expect(state.signed[0].toString()).toBe('<Bytes>Hi\nthere</Bytes>');
  });
});
