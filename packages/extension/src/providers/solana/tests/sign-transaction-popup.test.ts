import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createApp, ref } from 'vue';
import bs58 from 'bs58';
import nacl from 'tweetnacl';
import {
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js';
import { SignerType } from '@enkryptcom/types';
import { bufferToHex, hexToBuffer } from '@enkryptcom/utils';
import { toAnswer } from '@/libs/window-promise/handler';
import TransactionPopup from '../ui/sol-verify-transaction.vue';

const BLOCKHASH = bs58.encode(new Uint8Array(32).fill(7));
const ownKeys = Keypair.fromSeed(new Uint8Array(32).fill(3));
const own = ownKeys.publicKey;
const other = Keypair.fromSeed(new Uint8Array(32).fill(4));
// web3.js checks the signatures it's given, so these are real
const signWith = (keys: Keypair, message: Uint8Array) =>
  Buffer.from(nacl.sign.detached(new Uint8Array(message), keys.secretKey));

const { state } = vi.hoisted(() => ({
  // jsdom has its own, which the signature libraries refuse
  bytes: (globalThis.Uint8Array = Object.getPrototypeOf(Buffer)),
  state: {
    request: {} as any,
    resolve: (() => {}) as (answer: any) => void,
    sign: vi.fn(),
    send: vi.fn(),
    getBalance: vi.fn(),
    getLatestBlockhash: vi.fn(),
    activities: [] as any[],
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
vi.mock('@/libs/utils/networks', () => {
  const web3 = {
    getFeeForMessage: async () => ({ value: 5000 }),
    getLatestBlockhash: () => state.getLatestBlockhash(),
    sendRawTransaction: (...args: any[]) => state.send(...args),
  };
  const network = {
    name: 'Solana',
    icon: '',
    decimals: 9,
    currencyName: 'SOL',
    identicon: () => '',
    displayAddress: (address: string) => bs58.encode(hexToBuffer(address)),
    api: async () => ({ api: { web3 }, getBalance: () => state.getBalance() }),
  };
  return {
    DEFAULT_SOLANA_NETWORK: network,
    getNetworkByName: async () => network,
  };
});
vi.mock('@/libs/market-data', () => ({
  default: class {
    getTokenValue = async () => '100';
  },
}));
vi.mock('@/libs/activity-state', () => ({
  default: class {
    addActivities = async (activities: any[]) =>
      state.activities.push(...activities);
  },
}));
vi.mock('../ui/libs/decode-tx', () => ({ default: async () => [] }));
vi.mock('../ui/libs/get-priority-fees', () => ({
  default: async () => ({ high: 0 }),
}));
vi.mock('../ui/libs/signer', () => ({ TransactionSigner: state.sign }));

const TX_ID = bs58.encode(new Uint8Array(64).fill(5));

const transfer = (from: PublicKey) =>
  SystemProgram.transfer({
    fromPubkey: from,
    toPubkey: other.publicKey,
    lamports: 1,
  });
/** Both accounts have to sign; `feePayer` signs first. */
const legacy = (feePayer: PublicKey) =>
  new Transaction({ feePayer, recentBlockhash: BLOCKHASH })
    .add(transfer(own), transfer(other.publicKey))
    .serialize({ requireAllSignatures: false });
const versioned = (payerKey: PublicKey) =>
  new VersionedTransaction(
    new TransactionMessage({
      payerKey,
      recentBlockhash: BLOCKHASH,
      instructions: [transfer(own), transfer(other.publicKey)],
    }).compileToV0Message(),
  ).serialize();

/** Opens the popup, presses a button, and gives what the site gets. */
const answer = async (method: string, bytes: Uint8Array, button = 'Send') => {
  state.request = {
    params: [
      method,
      JSON.stringify({ address: own.toBase58(), hex: bufferToHex(bytes) }),
      '{}',
      {
        name: 'Solana 1',
        address: bufferToHex(own.toBytes()),
        signerType: SignerType.ed25519sol,
      },
      'Solana',
    ],
  };
  const answered = new Promise<any>((resolve, reject) => {
    state.resolve = value => resolve(toAnswer(value));
    setTimeout(() => reject(new Error('never answered')), 3000);
  });
  const page = document.createElement('div');
  const app = createApp(TransactionPopup);
  app.config.globalProperties.$filters = {
    replaceWithEllipsis: (text: string) => text,
    formatFiatValue: () => ({ value: '' }),
    formatFloatingPointValue: () => ({ value: '' }),
    parseCurrency: () => '',
  } as any;
  app.mount(page);
  await vi.waitFor(() => {
    const target = Array.from(page.querySelectorAll('a, button')).find(
      el => el.textContent!.trim() === button,
    )!;
    if (target.classList.contains('disabled')) throw new Error('loading');
    target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  return answered;
};

beforeEach(() => {
  state.activities.length = 0;
  state.sign
    .mockReset()
    .mockImplementation(async ({ transaction }) =>
      signWith(ownKeys, transaction),
    );
  state.send.mockReset().mockResolvedValue(TX_ID);
  state.getBalance.mockReset().mockResolvedValue('1000000000');
  state.getLatestBlockhash
    .mockReset()
    .mockResolvedValue({ blockhash: BLOCKHASH });
});

const firstSignature = (bytes: Uint8Array) =>
  VersionedTransaction.deserialize(bytes).signatures[0];
const KINDS: [string, (feePayer: PublicKey) => Uint8Array][] = [
  ['legacy', legacy],
  ['versioned', versioned],
];

describe('Solana transaction popup', () => {
  it.each(KINDS)(
    'signs a %s transaction another party signs later',
    async (_name, build) => {
      const { result, error } = await answer(
        'sol_signTransaction',
        build(other.publicKey),
      );
      expect(error).toBeUndefined();
      const signed = VersionedTransaction.deserialize(
        hexToBuffer(JSON.parse(result)),
      );
      expect(Buffer.from(signed.signatures[1])).toEqual(
        signWith(ownKeys, signed.message.serialize()),
      );
      expect(signed.signatures[0].every(byte => byte === 0)).toBe(true);
      // the fee payer hasn't signed, so there's no transaction ID to list
      expect(state.activities).toEqual([]);
      expect(state.send).not.toHaveBeenCalled();
    },
  );

  it.each(KINDS)(
    'lists a %s transaction it signs as fee payer',
    async (_name, build) => {
      const { result } = await answer('sol_signTransaction', build(own));
      expect(state.activities.map(a => a.transactionHash)).toEqual([
        bs58.encode(firstSignature(hexToBuffer(JSON.parse(result)))),
      ]);
    },
  );

  it('never sends a transaction that misses a signature', async () => {
    const { error } = await answer(
      'sol_signAndSendTransaction',
      legacy(other.publicKey),
    );
    expect(error.message).toContain('Missing signature');
    expect(state.send).not.toHaveBeenCalled();
  });

  it('sends one that is complete, and gives its ID', async () => {
    const bytes = new Transaction({ feePayer: own, recentBlockhash: BLOCKHASH })
      .add(transfer(own))
      .serialize({ requireAllSignatures: false });
    const { result } = await answer('sol_signAndSendTransaction', bytes);
    expect(JSON.parse(result)).toBe(bufferToHex(bs58.decode(TX_ID)));
  });

  it.each([
    [
      'signing fails',
      () => state.sign.mockRejectedValue({ error: { code: 5, message: 'no' } }),
    ],
    [
      'signing throws',
      () =>
        state.sign.mockImplementation(() => {
          throw new Error('no');
        }),
    ],
    [
      'the node refuses it',
      () => state.send.mockRejectedValue(new Error('no')),
    ],
    [
      'the signature is wrong',
      () => state.sign.mockResolvedValue(Buffer.alloc(64, 5)),
    ],
  ])('answers with an error when %s', async (_name, fail) => {
    fail();
    const bytes = new Transaction({ feePayer: own, recentBlockhash: BLOCKHASH })
      .add(transfer(own))
      .serialize({ requireAllSignatures: false });
    const { result, error } = await answer('sol_signAndSendTransaction', bytes);
    expect(result).toBeUndefined();
    expect(error.message).toBeTruthy();
    expect(error.code).not.toBe(4001);
  });

  it('says why, not "rejected", when it could not be loaded', async () => {
    state.getBalance.mockRejectedValue(new Error('node is down'));
    const { error } = await answer(
      'sol_signTransaction',
      legacy(own),
      'Decline',
    );
    expect(error).toMatchObject({
      code: -32603,
      message: expect.stringContaining('node is down'),
    });
  });

  it('says it was declined when it was', async () => {
    const { error } = await answer(
      'sol_signTransaction',
      legacy(own),
      'Decline',
    );
    expect(error.code).toBe(4001);
  });
});
