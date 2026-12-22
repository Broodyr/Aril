import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createApp, ref } from 'vue';
import { payments, Psbt } from 'bitcoinjs-lib';
import { sign } from '@noble/secp256k1';
import { SignerType } from '@enkryptcom/types';
import { toAnswer } from '@/libs/window-promise/handler';
import networks from '../networks';
import PsbtPopup from '../ui/btc-verify-transaction.vue';

const { state } = vi.hoisted(() => ({
  state: {
    request: {} as any,
    resolve: (() => {}) as (answer: any) => void,
    sign: vi.fn(),
    recorded: [] as any[],
  },
}));
vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock('@/libs/window-promise', () => ({
  WindowPromiseHandler: async () => ({
    Request: ref(state.request),
    Resolve: ref((answer: any) => state.resolve(answer)),
    options: { domain: 'dapp.example', title: '', faviconURL: '', url: '' },
  }),
}));
// importing it never finishes in this environment
vi.mock('@/libs/json-tree-view', () => ({
  JsonTreeView: { render: () => null },
}));
vi.mock('@/libs/market-data', () => ({
  default: class {
    getTokenValue = async () => '100000';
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

const answer = async (psbt: string, autoFinalized = true) => {
  state.request = {
    params: [
      psbt,
      { autoFinalized },
      {
        name: 'Bitcoin 1',
        address: `0x${pubkey.toString('hex')}`,
        signerType: SignerType.secp256k1btc,
      },
      'BTC',
    ],
  };
  const answered = new Promise<any>((resolve, reject) => {
    state.resolve = value => resolve(toAnswer(value));
    setTimeout(() => reject(new Error('never answered')), 3000);
  });
  const page = document.createElement('div');
  const app = createApp(PsbtPopup);
  app.config.globalProperties.$filters = {
    replaceWithEllipsis: (text: string) => text,
    formatFloatingPointValue: () => ({ value: '' }),
    parseCurrency: () => '',
  } as any;
  app.mount(page);
  const click = () => {
    const target = Array.from(page.querySelectorAll('a, button')).find(el =>
      /^(Sign|Send|Approve)$/.test(el.textContent!.trim()),
    );
    if (!target || target.classList.contains('disabled'))
      throw new Error('loading');
    target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  };
  vi.waitFor(click).catch(() => {});
  return answered;
};

beforeEach(() => {
  state.recorded.length = 0;
  networks.bitcoin.api = async () =>
    ({ getBalance: async () => '10000' }) as any;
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

  it('answers with an error, not a result, when it can’t be read', async () => {
    const { result, error } = await answer('70736274ff00');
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
