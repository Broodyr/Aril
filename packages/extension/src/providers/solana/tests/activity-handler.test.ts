// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import { NetworkNames } from '@enkryptcom/types';
import { ActivityStatus } from '@/types/activity';
import {
  movementOf,
  toActivity,
  rpcBatch,
  ParsedTx,
} from '../libs/activity-handler';

vi.mock('webextension-polyfill', () => ({ default: {} }));

const ME = 'Me111111111111111111111111111111111111111111';
const BOB = 'Bob11111111111111111111111111111111111111111';
const MY_ATA = 'MyAta111111111111111111111111111111111111111';
const BOB_ATA = 'BobAta11111111111111111111111111111111111111';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const SYSTEM = '11111111111111111111111111111111';
const FEE = 5000;

const network = {
  name: NetworkNames.Solana,
  icon: 'sol.webp',
  currencyName: 'SOL',
  currencyNameLong: 'Solana',
};
const labels = {
  '': { name: 'Solana', symbol: 'SOL', icon: 'sol.webp', price: '150' },
  [USDC]: { name: 'USDC', symbol: 'USDC', icon: 'usdc.png', price: '1' },
};

const tx = (o: {
  keys: string[];
  pre: number[];
  post: number[];
  preTok?: any[];
  postTok?: any[];
  err?: unknown;
  ixs?: any[];
}): ParsedTx => ({
  slot: 100,
  blockTime: 1_700_000_000,
  transaction: {
    signatures: ['sig1'],
    message: {
      accountKeys: o.keys.map(pubkey => ({ pubkey })),
      instructions: o.ixs ?? [],
    },
  },
  meta: {
    err: o.err ?? null,
    fee: FEE,
    preBalances: o.pre,
    postBalances: o.post,
    preTokenBalances: o.preTok ?? [],
    postTokenBalances: o.postTok ?? [],
  },
});

const tok = (idx: number, owner: string, amount: string) => ({
  accountIndex: idx,
  mint: USDC,
  owner,
  uiTokenAmount: { amount, decimals: 6 },
});

describe('Solana activity from transactions', () => {
  it('lists an incoming SOL transfer with its sender', () => {
    const t = tx({
      keys: [BOB, ME, SYSTEM],
      pre: [10_000_000, 0, 1],
      post: [10_000_000 - 2_000_000 - FEE, 2_000_000, 1],
    });
    const a = toActivity(t, ME, network, labels)!;
    expect(a.isIncoming).toBe(true);
    expect(a.from).toBe(BOB);
    expect(a.to).toBe(ME);
    expect(a.value).toBe('2000000');
    expect(a.token.symbol).toBe('SOL');
    expect(a.status).toBe(ActivityStatus.success);
    expect(a.timestamp).toBe(1_700_000_000_000);
  });

  it('shows an outgoing SOL send without the fee', () => {
    const t = tx({
      keys: [ME, BOB, SYSTEM],
      pre: [10_000_000, 0, 1],
      post: [10_000_000 - 3_000_000 - FEE, 3_000_000, 1],
    });
    const a = toActivity(t, ME, network, labels)!;
    expect(a.isIncoming).toBe(false);
    expect(a.to).toBe(BOB);
    expect(a.value).toBe('3000000');
  });

  it('finds an incoming token transfer, whose sender paid to open my account', () => {
    // Bob pays rent for my new token account; the USDC is what arrived.
    const t = tx({
      keys: [BOB, BOB_ATA, MY_ATA, ME, USDC],
      pre: [100_000_000, 2_039_280, 0, 0, 1],
      post: [100_000_000 - 2_039_280 - FEE, 2_039_280, 2_039_280, 0, 1],
      preTok: [tok(1, BOB, '9000000')],
      postTok: [tok(1, BOB, '4000000'), tok(2, ME, '5000000')],
    });
    const a = toActivity(t, ME, network, labels)!;
    expect(a.isIncoming).toBe(true);
    expect(a.from).toBe(BOB);
    expect(a.value).toBe('5000000');
    expect(a.token.symbol).toBe('USDC');
    expect(a.token.decimals).toBe(6);
  });

  it('shows the token, not the rent, when I send a token to a new account', () => {
    const t = tx({
      keys: [ME, MY_ATA, BOB_ATA, BOB, USDC],
      pre: [100_000_000, 2_039_280, 0, 0, 1],
      post: [100_000_000 - 2_039_280 - FEE, 2_039_280, 2_039_280, 0, 1],
      preTok: [tok(1, ME, '9000000')],
      postTok: [tok(1, ME, '8000000'), tok(2, BOB, '1000000')],
    });
    const a = toActivity(t, ME, network, labels)!;
    expect(a.isIncoming).toBe(false);
    expect(a.to).toBe(BOB);
    expect(a.value).toBe('1000000');
    expect(a.token.symbol).toBe('USDC');
  });

  it('shows a failed send with the amount it asked for', () => {
    const t = tx({
      keys: [ME, BOB, SYSTEM],
      pre: [10_000_000, 0, 1],
      post: [10_000_000 - FEE, 0, 1],
      err: { InstructionError: [0, 'Custom'] },
      ixs: [
        {
          programId: SYSTEM,
          program: 'system',
          parsed: {
            type: 'transfer',
            info: { source: ME, destination: BOB, lamports: 7_000_000 },
          },
        },
      ],
    });
    const a = toActivity(t, ME, network, labels)!;
    expect(a.status).toBe(ActivityStatus.failed);
    expect(a.to).toBe(BOB);
    expect(a.value).toBe('7000000');
  });

  it('marks a SOL send to myself as one', () => {
    const t = tx({
      keys: [ME, SYSTEM],
      pre: [10_000_000, 1],
      post: [10_000_000 - FEE, 1],
      ixs: [
        {
          programId: SYSTEM,
          program: 'system',
          parsed: {
            type: 'transfer',
            info: { source: ME, destination: ME, lamports: 1_000 },
          },
        },
      ],
    });
    const a = toActivity(t, ME, network, labels)!;
    expect(a.isSelfTransfer).toBe(true);
    expect(a.isIncoming).toBe(false);
  });

  it('marks a token send to my own token account as one to myself', () => {
    const t = tx({
      keys: [ME, MY_ATA, USDC],
      pre: [10_000_000, 2_039_280, 1],
      post: [10_000_000 - FEE, 2_039_280, 1],
      preTok: [tok(1, ME, '5')],
      postTok: [tok(1, ME, '5')],
      ixs: [
        {
          programId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
          program: 'spl-token',
          parsed: {
            type: 'transferChecked',
            info: {
              source: MY_ATA,
              destination: MY_ATA,
              authority: ME,
              mint: USDC,
              tokenAmount: { amount: '5', decimals: 6 },
            },
          },
        },
      ],
    });
    const a = toActivity(t, ME, network, labels, new Set([MY_ATA]))!;
    expect(a.isSelfTransfer).toBe(true);
    expect(a.token.symbol).toBe('USDC');
  });

  it('skips a transaction that only mentions me', () => {
    const t = tx({
      keys: [BOB, ME, SYSTEM],
      pre: [10_000_000, 5, 1],
      post: [10_000_000 - FEE, 5, 1],
    });
    expect(movementOf(t, ME)).toBeNull();
  });

  it('skips a failed send to me', () => {
    const t = tx({
      keys: [BOB, ME, SYSTEM],
      pre: [10_000_000, 0, 1],
      post: [10_000_000 - FEE, 0, 1],
      err: { InstructionError: [0, 'Custom'] },
    });
    expect(movementOf(t, ME)).toBeNull();
  });

  it('labels an unknown mint by its address, at no price', () => {
    const other = 'Spam111111111111111111111111111111111111111';
    const t = tx({
      keys: [BOB, ME, other],
      pre: [10_000_000, 0, 1],
      post: [10_000_000 - FEE, 0, 1],
      postTok: [{ ...tok(1, ME, '42'), mint: other }],
    });
    const a = toActivity(t, ME, network, labels)!;
    expect(a.isIncoming).toBe(true);
    expect(a.token.symbol).toBe('Spam…1111');
    expect(a.token.price).toBe('0');
  });
});

describe('rpcBatch', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('returns results in call order and fails on any error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: any) => {
        const body = JSON.parse(init.body);
        return {
          ok: true,
          json: async () =>
            body
              .map((c: any) =>
                c.method === 'bad'
                  ? { id: c.id, error: { message: 'nope' } }
                  : { id: c.id, result: c.params[0] },
              )
              .reverse(),
        };
      }),
    );
    expect(
      await rpcBatch('u', [
        { method: 'a', params: [1] },
        { method: 'b', params: [2] },
      ]),
    ).toEqual([1, 2]);
    await expect(
      rpcBatch('u', [{ method: 'bad', params: [] }]),
    ).rejects.toThrow('nope');
  });

  it('treats an error object instead of a batch as a failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ error: { message: 'rate limited' } }),
      })),
    );
    await expect(rpcBatch('u', [{ method: 'a', params: [] }])).rejects.toThrow(
      'rate limited',
    );
  });
});
