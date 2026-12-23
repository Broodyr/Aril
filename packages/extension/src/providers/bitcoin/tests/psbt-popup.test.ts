import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createApp, ref } from 'vue';
import { createPinia } from 'pinia';
import { payments, Psbt } from 'bitcoinjs-lib';
import { sign } from '@noble/secp256k1';
import { SignerType, WalletType } from '@enkryptcom/types';
import * as filters from '@action/utils/filters';
import { toAnswer } from '@/libs/window-promise/handler';
import networks from '../networks';
import PsbtPopup from '../ui/btc-verify-transaction.vue';
import { magicHash } from '../libs/sign-message-utils';
import MessagePopup from '../ui/btc-sign-message.vue';

const { state } = vi.hoisted(() => ({
  state: {
    request: {} as any,
    resolve: (() => {}) as (answer: any) => void,
    sign: vi.fn(),
    recorded: [] as any[],
    coin: async (): Promise<any> => null,
    price: async (): Promise<number | null> => 100_000,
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
vi.mock('@/libs/market-data', () => ({
  default: class {
    getTokenPrice = () => state.price();
  },
}));
vi.mock('@/libs/dapp-accounts', () => ({
  dappAccountKey: () => null,
  isDappAccount: () => false,
}));
vi.mock('@/libs/exposed-keys', () => ({
  recordExposedKey: async (...entry: any[]) => state.recorded.push(entry),
}));
vi.mock('@/libs/messenger/internal-messenger', () => ({
  default: (request: any) => state.sign(request),
}));

// jsdom has its own, which the signature libraries refuse
globalThis.Uint8Array = Object.getPrototypeOf(Buffer);

// the public key of private key 1
const pubkey = Buffer.from(
  '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',
  'hex',
);
const network = networks.bitcoin.networkInfo as any;
const { output } = payments.p2wpkh({ pubkey, network });
const psbtHex = () =>
  new Psbt({ network })
    .addInput({
      hash: '11'.repeat(32),
      index: 0,
      witnessUtxo: { script: output!, value: 10_000 },
    })
    .addOutput({ script: output!, value: 9_000 })
    .toHex();

const open = (popup: any, params: any[]) => {
  state.request = {
    params: [
      ...params,
      {
        name: 'Bitcoin 1',
        address: `0x${pubkey.toString('hex')}`,
        signerType: SignerType.secp256k1btc,
        walletType: WalletType.mnemonic,
      },
      'BTC',
    ],
  };
  const answered = new Promise<any>((resolve, reject) => {
    state.resolve = value => resolve(toAnswer(value));
    setTimeout(() => reject(new Error('never answered')), 3000);
  });
  answered.catch(() => {});
  const page = document.createElement('div');
  const app = createApp(popup);
  app.config.globalProperties.$filters = filters as any;
  app.use(createPinia()).mount(page);
  const button = (name: string) =>
    Array.from(page.querySelectorAll('a, button')).find(
      el => el.textContent!.trim() === name,
    )!;
  const isOn = (name: string) => !button(name).classList.contains('disabled');
  const press = (name: string) =>
    button(name).dispatchEvent(new MouseEvent('click', { bubbles: true }));
  return {
    page,
    answered,
    isOn,
    press,
    pressWhenOn: (name: string) =>
      vi.waitFor(() => {
        if (!isOn(name)) throw new Error('disabled');
        press(name);
      }),
  };
};
const answer = async (psbt: string, autoFinalized = true) => {
  const popup = open(PsbtPopup, [psbt, { autoFinalized }]);
  await popup.pressWhenOn('Sign');
  return popup.answered;
};

beforeEach(() => {
  state.recorded.length = 0;
  networks.bitcoin.api = async () =>
    ({
      getBalance: async () => '10000',
      getTransaction: async () => state.coin(),
    }) as any;
  state.price = async () => 100_000;
  state.coin = async () => ({
    outputs: [{ pkscript: output!.toString('hex'), value: 10_000 }],
  });
  state.sign.mockReset().mockImplementation(async ({ params: [hash] }) => {
    const signature = await sign(
      hash.replace('0x', ''),
      '01'.padStart(64, '0'),
      {
        der: false,
      },
    );
    return {
      result: JSON.stringify(`0x${Buffer.from(signature).toString('hex')}00`),
    };
  });
});

describe('Bitcoin PSBT popup', () => {
  it('signs, and finalizes unless the site asks it not to', async () => {
    for (const autoFinalized of [true, false]) {
      const { result, error } = await answer(psbtHex(), autoFinalized);
      expect(error).toBeUndefined();
      const [input] = Psbt.fromHex(JSON.parse(result)).data.inputs;
      expect(!!input.finalScriptWitness).toBe(autoFinalized);
      expect(!!input.partialSig).toBe(!autoFinalized);
    }
    expect(state.recorded).toHaveLength(2);
  });

  it('shows what it signs', async () => {
    const popup = open(PsbtPopup, [psbtHex(), { autoFinalized: true }]);
    await popup.pressWhenOn('Sign');
    const text = popup.page.textContent!;
    const { result } = await popup.answered;
    const signed = Psbt.fromHex(JSON.parse(result));
    // everything comes back, so only the fee is spent
    expect(text).toContain('0.00001 BTC');
    for (const { value, address } of signed.txOutputs) {
      expect(text).toContain(`${value / 1e8} BTC`);
      expect(text).toContain(address!);
    }
  });

  it('works without a price or balance', async () => {
    state.price = async () => {
      throw new Error('down');
    };
    networks.bitcoin.api = async () =>
      ({
        getBalance: () => Promise.reject(new Error('down')),
        getTransaction: () => state.coin(),
      }) as any;
    const popup = open(PsbtPopup, [psbtHex(), { autoFinalized: true }]);
    await vi.waitFor(() =>
      expect(popup.page.textContent!.match(/No price/g)).toHaveLength(2),
    );
    expect(popup.page.textContent).not.toContain('$');
    expect((await answer(psbtHex())).error).toBeUndefined();
  });

  it('can’t sign while it loads, or what it can’t read', async () => {
    state.coin = () => new Promise(() => {});
    const loading = open(PsbtPopup, [psbtHex(), { autoFinalized: true }]);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(loading.isOn('Sign')).toBe(false);
    loading.press('Sign');

    const broken = open(PsbtPopup, ['70736274ff00', { autoFinalized: true }]);
    await vi.waitFor(() =>
      expect(broken.page.textContent).toContain('Try again'),
    );
    expect(broken.isOn('Sign')).toBe(false);
    broken.press('Sign');
    expect(state.sign).not.toHaveBeenCalled();
    // the site is told why
    broken.press('Decline');
    const { result, error } = await broken.answered;
    expect(result).toBeUndefined();
    expect(error).toMatchObject({ code: -32603 });
  });

  it.each([
    [
      'is refused',
      () =>
        state.sign.mockResolvedValue({
          error: { code: 8546, message: 'Keyring locked' },
        }),
      { code: 8546, message: 'Keyring locked' },
    ],
    [
      'fails',
      () => state.sign.mockRejectedValue(new Error('gone')),
      { code: -32603, message: 'gone' },
    ],
  ])(
    'answers with the error when signing %s',
    async (_name, fail, expected) => {
      fail();
      const { result, error } = await answer(psbtHex());
      expect(result).toBeUndefined();
      expect(error).toEqual(expected);
      expect(state.recorded).toEqual([]);
    },
  );
});

describe('Bitcoin message popup', () => {
  it('shows every line, and signs what it shows', async () => {
    const message = 'First\nSecond \u202Eline';
    const popup = open(MessagePopup, [message, 'ecdsa']);
    await vi.waitFor(() =>
      expect(popup.page.textContent).toContain('First\nSecond \\u{202E}line'),
    );
    popup.press('Sign');
    expect((await popup.answered).result).toBeTruthy();
    const [{ params }] = state.sign.mock.calls[0];
    expect(params[0]).toBe(
      `0x${magicHash(
        Buffer.from(message),
        networks.bitcoin.networkInfo.messagePrefix,
      ).toString('hex')}`,
    );
  });
});
