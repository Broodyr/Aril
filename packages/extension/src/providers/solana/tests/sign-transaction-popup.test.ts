import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createApp, ref } from 'vue';
import { createPinia } from 'pinia';
import bs58 from 'bs58';
import nacl from 'tweetnacl';
import {
  Keypair,
  PublicKey,
  SendTransactionError,
  SystemProgram,
  Transaction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js';
import { SignerType } from '@enkryptcom/types';
import { bufferToHex, hexToBuffer } from '@enkryptcom/utils';
import * as filters from '@action/utils/filters';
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
    simulate: vi.fn(),
    getLatestBlockhash: vi.fn(),
    activities: [] as any[],
  },
}));
vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock('@/libs/window-promise', () => ({
  WindowPromiseHandler: async () => ({
    Request: ref(state.request),
    Resolve: ref((answer: any) => state.resolve(answer)),
    IfClosed: () => {},
    options: {
      origin: 'https://dapp.example',
      site: 'dapp.example',
      title: '',
      faviconURL: '',
      url: '',
    },
  }),
}));
vi.mock('@/libs/utils/networks', () => {
  const web3 = {
    getFeeForMessage: async () => ({ value: 5000 }),
    getMultipleAccountsInfo: async (keys: PublicKey[]) =>
      keys.map(() => ({
        lamports: 1_000_000_000,
        owner: SystemProgram.programId,
        data: Buffer.alloc(0),
      })),
    simulateTransaction: (...args: any[]) => state.simulate(...args),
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
    getMarketData = async () => [{ current_price: 100 }];
  },
}));
vi.mock('@/libs/activity-state', () => ({
  default: class {
    isPending = async () => false;
    addActivities = async (activities: any[]) =>
      state.activities.push(...activities);
  },
}));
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

const open = (method: string, bytes: Uint8Array) => {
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
  app.config.globalProperties.$filters = filters as any;
  app.use(createPinia()).mount(page);
  answered.catch(() => {});
  const button = (name: string) =>
    Array.from(page.querySelectorAll('a, button')).find(
      el => el.textContent!.trim() === name,
    )!;
  const isOn = (name: string) =>
    !!button(name) && !button(name).classList.contains('disabled');
  const press = (name: string) =>
    button(name).dispatchEvent(new MouseEvent('click', { bubbles: true }));
  return { page, answered, isOn, press };
};
/** Opens the popup, presses a button, and gives what the site gets. */
const answer = async (method: string, bytes: Uint8Array, button = 'Send') => {
  const popup = open(method, bytes);
  await vi.waitFor(() => {
    if (!popup.isOn(button) || popup.page.textContent!.includes('Working out'))
      throw new Error('loading');
    popup.press(button);
  });
  return popup.answered;
};
const ownTransfer = () =>
  new Transaction({ feePayer: own, recentBlockhash: BLOCKHASH })
    .add(transfer(own))
    .serialize({ requireAllSignatures: false });
/** the trial run leaves this account with so many lamports */
const leaves = (lamports: number) => async (_tx: unknown, config: any) => ({
  value: {
    err: null,
    accounts: config.accounts.addresses.map((address: string) => ({
      lamports: address === own.toBase58() ? lamports : 1_000_000_000,
      owner: SystemProgram.programId.toBase58(),
      data: ['', 'base64'],
    })),
  },
});

beforeEach(() => {
  state.activities.length = 0;
  state.sign
    .mockReset()
    .mockImplementation(async ({ transaction }) =>
      signWith(ownKeys, transaction),
    );
  state.send.mockReset().mockResolvedValue(TX_ID);
  state.simulate.mockReset().mockImplementation(leaves(999_000_000));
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
    const [[raw, options]] = state.send.mock.calls;
    expect(JSON.parse(result)).toBe(bufferToHex(firstSignature(raw)));
    expect(options).toEqual({});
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
      () =>
        state.send.mockRejectedValue(
          new SendTransactionError({
            action: 'simulate',
            signature: '',
            transactionMessage: 'Transaction simulation failed: no',
          }),
        ),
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

  it('shows and signs the same message', async () => {
    const popup = open('sol_signTransaction', ownTransfer());
    await vi.waitFor(() =>
      expect(popup.page.textContent!.replace(/\s+/g, ' ')).toContain(
        '-0.001 SOL',
      ),
    );
    popup.press('Send');
    const { result } = await popup.answered;
    const { message } = VersionedTransaction.deserialize(
      hexToBuffer(JSON.parse(result)),
    );
    const [[simulated]] = state.simulate.mock.calls;
    const signed = state.sign.mock.calls[0][0].transaction;
    expect(Buffer.from(message.serialize())).toEqual(signed);
    expect(Buffer.from(simulated.message.serialize())).toEqual(signed);
  });

  it.each([
    ['fails', async () => ({ value: { err: 'InsufficientFundsForRent' } })],
    [
      'can’t be tried out',
      async () => {
        throw new Error('429 Too Many Requests');
      },
    ],
  ])('asks once more before signing one that %s', async (_name, simulate) => {
    state.simulate.mockImplementation(simulate);
    const popup = open('sol_signTransaction', ownTransfer());
    await vi.waitFor(() =>
      expect(popup.page.textContent).toContain("Couldn't work out"),
    );
    expect(popup.isOn('Send')).toBe(false);
    popup.press('Send');
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(state.sign).not.toHaveBeenCalled();

    const box = popup.page.querySelector<HTMLInputElement>('input')!;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(popup.isOn('Send')).toBe(true));
    popup.press('Send');
    expect((await popup.answered).error).toBeUndefined();
  });

  it('works without the balance', async () => {
    state.getBalance.mockRejectedValue(new Error('node is down'));
    expect(
      (await answer('sol_signTransaction', legacy(own))).error,
    ).toBeUndefined();
  });

  it('says why, not "rejected", when it could not be loaded', async () => {
    const popup = open('sol_signTransaction', Buffer.of(1, 2, 3));
    await vi.waitFor(() =>
      expect(popup.page.textContent).toContain('Try again'),
    );
    expect(popup.isOn('Send')).toBe(false);
    popup.press('Send');
    popup.press('Decline');
    const { error } = await popup.answered;
    expect(error).toMatchObject({
      code: -32603,
      message: expect.stringContaining('end of buffer'),
    });
    expect(state.sign).not.toHaveBeenCalled();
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
