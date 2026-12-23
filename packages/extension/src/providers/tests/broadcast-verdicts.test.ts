import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PublicKey,
  SendTransactionError,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  VersionedTransaction,
} from '@solana/web3.js';
import { NetworkNames } from '@enkryptcom/types';
import { judge, readRefusal } from '../bitcoin/libs/broadcast';
import FallbackAPI from '../bitcoin/libs/api-fallback';
import SSApi from '../bitcoin/libs/api-ss';
import bitcoinNetworks from '../bitcoin/networks';
import { broadcastEvm, readAnswer } from '../ethereum/libs/broadcast';
import { broadcastSolana, getLastValidHeight } from '../solana/libs/broadcast';
import { broadcastSubstrate } from '../polkadot/libs/broadcast';

// What each chain's nodes say to a signed transaction, and what that means for
// it: accepted, refused, or not known.

const { node } = vi.hoisted(() => ({
  // jsdom has its own, which the libraries refuse
  bytes: (globalThis.Uint8Array = Object.getPrototypeOf(Buffer)),
  node: {
    /** by method: an answer, or an error to throw */
    says: {} as Record<string, any>,
    asked: [] as string[],
  },
}));
vi.mock('web3-eth', () => ({
  default: class {
    currentProvider = {
      send: ({ method }: any, done: any) => {
        node.asked.push(method);
        const says = node.says[method];
        if (says instanceof Error) done(says);
        else done(null, says);
      },
    };
  },
}));
vi.mock('../bitcoin/libs/hd-account', () => ({}));

const HASH = `0x${'ab'.repeat(32)}`;
beforeEach(() => {
  node.says = {};
  node.asked = [];
});
afterEach(() => vi.unstubAllGlobals());

describe('Ethereum', () => {
  it.each([
    ['nonce too low', 'usedNonce'],
    ['nonce too low: next nonce 8, tx nonce 7', 'usedNonce'],
    ['OldNonce', 'usedNonce'],
    ['already known', 'accepted'],
    ['ALREADY_EXISTS: already known', 'accepted'],
    ['AlreadyKnown', 'accepted'],
    ['Known transaction', 'accepted'],
    ['Transaction with the same hash was already imported.', 'accepted'],
    ['insufficient funds for gas * price + value', 'tooPoor'],
    ['InsufficientFunds, Account balance: 1', 'tooPoor'],
    ['intrinsic gas too low', 'invalid'],
    ['invalid sender', 'invalid'],
    ['replacement transaction underpriced', 'unwanted'],
    ['transaction underpriced', 'unwanted'],
    [
      'max fee per gas less than block base fee: address 0x1, maxFeePerGas: 1 baseFee: 2',
      'unwanted',
    ],
    ['txpool is full', 'unwanted'],
    ['unknown transaction type', 'unknown'],
    ['Internal error', 'unknown'],
    ['request timed out', 'unknown'],
    ['daily request count exceeded, request rate limited', 'unknown'],
  ])('"%s" is %s', (message, kind) => {
    expect(readAnswer({ error: { code: -32000, message } }).kind).toBe(kind);
  });

  it('only a hash counts as accepted', () => {
    expect(readAnswer({ result: HASH }).kind).toBe('accepted');
    for (const result of ['0x', null, true, {}])
      expect(readAnswer({ result }).kind).toBe('unknown');
    expect(readAnswer(undefined).kind).toBe('unknown');
  });

  const base = { name: NetworkNames.Base, node: 'x' };
  const sendTo = (network: any, mayBeOut = false) =>
    broadcastEvm(network, '0x02', HASH, mayBeOut);
  const usedNonce = { error: { code: -32000, message: 'nonce too low' } };

  it('a used nonce: found by its hash, it is this one', async () => {
    node.says = {
      eth_sendRawTransaction: usedNonce,
      eth_getTransactionByHash: { result: { hash: HASH } },
    };
    expect((await sendTo(base)).kind).toBe('accepted');
  });

  it('a used nonce on the first try is another transaction’s', async () => {
    node.says = {
      eth_sendRawTransaction: usedNonce,
      eth_getTransactionByHash: { result: null },
    };
    expect((await sendTo(base)).kind).toBe('refused');
    // after an earlier try it can be this one, which the node may not show yet
    expect((await sendTo(base, true)).kind).toBe('unknown');
    node.says.eth_getTransactionByHash = new Error('gone');
    expect((await sendTo(base)).kind).toBe('unknown');
  });

  it('too little money after an earlier try: this one may have spent it', async () => {
    node.says.eth_sendRawTransaction = {
      error: { message: 'insufficient funds for gas * price + value' },
    };
    expect((await sendTo(base)).kind).toBe('refused');
    expect((await sendTo(base, true)).kind).toBe('unknown');
    node.says.eth_getTransactionByHash = { result: null };
    expect((await sendTo(base, true)).kind).toBe('refused');
    node.says.eth_getTransactionByHash = { result: { hash: HASH } };
    expect((await sendTo(base, true)).kind).toBe('accepted');
  });

  it('a node that does not want it says nothing about an earlier try', async () => {
    node.says.eth_sendRawTransaction = {
      error: { message: 'transaction underpriced' },
    };
    expect((await sendTo(base)).kind).toBe('refused');
    expect((await sendTo(base, true)).kind).toBe('unknown');
  });

  describe('on Ethereum, where a broadcaster comes first', () => {
    const eth = { name: NetworkNames.Ethereum, node: 'x' };
    const broadcaster = (answer: () => Promise<Response>) =>
      vi.stubGlobal('fetch', answer);

    it('its yes is enough', async () => {
      broadcaster(async () => new Response(JSON.stringify({ result: HASH })));
      expect((await sendTo(eth)).kind).toBe('accepted');
      expect(node.asked).toEqual([]);
    });

    it('its no is checked with the node', async () => {
      broadcaster(
        async () =>
          new Response(
            JSON.stringify({ error: { message: 'txpool is full' } }),
          ),
      );
      node.says.eth_sendRawTransaction = { result: HASH };
      expect((await sendTo(eth)).kind).toBe('accepted');
    });

    it('its silence leaves it open whether it passed it on', async () => {
      broadcaster(() => Promise.reject(new Error('down')));
      node.says.eth_sendRawTransaction = {
        error: { message: 'transaction underpriced' },
      };
      expect((await sendTo(eth)).kind).toBe('unknown');
      // this holds on every node, so it did not go through there either
      node.says.eth_sendRawTransaction = {
        error: { message: 'intrinsic gas too low' },
      };
      expect((await sendTo(eth)).kind).toBe('refused');
    });
  });
});

describe('Bitcoin', () => {
  it.each([
    ['txn-already-in-mempool', 'accepted'],
    ['txn-already-known', 'accepted'],
    ['Transaction already in block chain', 'accepted'],
    ['Transaction outputs already in utxo set', 'accepted'],
    ['bad-txns-inputs-missingorspent', 'spent'],
    ['Missing inputs', 'spent'],
    ['txn-mempool-conflict', 'spent'],
    ['min relay fee not met', 'unwanted'],
    ['dust', 'unwanted'],
    ['insufficient fee, rejecting replacement', 'unwanted'],
    ['mandatory-script-verify-flag-failed', 'invalid'],
    ['bad-txns-in-belowout', 'invalid'],
  ])('"%s" is %s', (reason, kind) => {
    expect(readRefusal(reason).kind).toBe(kind);
  });

  it('spent coins: this transaction, if the network has it', async () => {
    const spent = readRefusal('bad-txns-inputs-missingorspent');
    const kindOf = async (mayBeOut: boolean, isThere: () => Promise<boolean>) =>
      (await judge(spent, mayBeOut, isThere)).kind;
    expect(await kindOf(true, async () => true)).toBe('accepted');
    expect(await kindOf(false, async () => false)).toBe('refused');
    expect(await kindOf(true, async () => false)).toBe('unknown');
    expect(await kindOf(false, () => Promise.reject())).toBe('unknown');
  });

  it('one server’s own rules say nothing about an earlier try', async () => {
    const kindOf = async (reason: string, mayBeOut: boolean, found = false) =>
      (await judge(readRefusal(reason), mayBeOut, async () => found)).kind;
    expect(await kindOf('mempool min fee not met', false)).toBe('refused');
    expect(await kindOf('mempool min fee not met', true)).toBe('unknown');
    expect(await kindOf('mempool min fee not met', true, true)).toBe(
      'accepted',
    );
    expect(await kindOf('mandatory-script-verify-flag-failed', true)).toBe(
      'refused',
    );
  });

  const { networkInfo } = bitcoinNetworks.bitcoin;
  const servers = (first: unknown, second?: Response) => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      asked.push(`${init?.method ?? 'GET'} ${new URL(url).host}`);
      if (url.startsWith('https://mew.test')) {
        if (first instanceof Error) throw first;
        return new Response(JSON.stringify(first));
      }
      return second ?? new Response('', { status: 404 });
    });
    return asked;
  };
  const mainnet = () => new FallbackAPI('https://mew.test/', networkInfo);

  it('a refusal ends it; the second server is only for no answer', async () => {
    const asked = servers({ error: 'user-error', message: 'dust' });
    expect(await mainnet().send('00', 'id', false)).toEqual({
      kind: 'refused',
      reason: 'dust',
    });
    expect(asked).toEqual(['POST mew.test']);
  });

  it.each([
    ['an outage', { message: 'Service Unavailable' }],
    ['its own time-out', { error: 'server-timeout', message: 'timeout' }],
    ['no connection', new Error('offline')],
  ])('after %s the second server decides', async (_what, first) => {
    servers(first, new Response('txid'));
    expect((await mainnet().send('00', 'id', false)).kind).toBe('accepted');
    servers(first, new Response('busy', { status: 503 }));
    expect((await mainnet().send('00', 'id', false)).kind).toBe('unknown');
    // the first may have passed it on, and have other rules
    servers(first, new Response('min relay fee not met', { status: 400 }));
    expect((await mainnet().send('00', 'id', false)).kind).toBe('unknown');
    servers(first, new Response('bad-txns-in-belowout', { status: 400 }));
    expect((await mainnet().send('00', 'id', false)).kind).toBe('refused');
  });

  it('Litecoin’s server gives refusals and outages in the same form', async () => {
    const ltc = bitcoinNetworks.litecoin.networkInfo;
    const kindFor = async (body: string, status = 200) => {
      vi.stubGlobal('fetch', async (url: string) =>
        url.endsWith('/send')
          ? new Response(body, { status })
          : new Response('{"message":"not found"}'),
      );
      return (await new SSApi('https://ss.test', ltc).send('00', 'id', false))
        .kind;
    };
    expect(await kindFor(`"${'ab'.repeat(32)}"`)).toBe('accepted');
    expect(await kindFor('{"message":"-26: dust"}')).toBe('refused');
    expect(await kindFor('{"message":"Internal server error"}')).toBe(
      'unknown',
    );
    expect(await kindFor('{"message":"Too many requests"}', 429)).toBe(
      'unknown',
    );
    expect(await kindFor('<html>', 502)).toBe('unknown');
  });
});

describe('Solana', () => {
  const says = (message: string) =>
    new SendTransactionError({
      action: 'send',
      signature: '',
      transactionMessage: message,
    });
  const send = (
    answer: Error | string,
    mayBeOut: boolean,
    { status = null as unknown, height = 100 } = {},
  ) =>
    broadcastSolana(
      {
        sendRawTransaction: async () => {
          if (answer instanceof Error) throw answer;
          return answer;
        },
        getSignatureStatuses: async () => {
          if (status instanceof Error) throw status;
          return { value: [status] };
        },
        getBlockHeight: async () => height,
      } as any,
      { raw: new Uint8Array(), signature: 'sig', lastValidHeight: 150 },
      mayBeOut,
    ).then(({ kind }) => kind);
  const expired = says('Transaction simulation failed: Blockhash not found');

  it('takes "already processed" for a yes', async () => {
    const twice = says(
      'Transaction simulation failed: This transaction has already been processed',
    );
    expect(await send('sig', false)).toBe('accepted');
    expect(await send(twice, true)).toBe('accepted');
  });

  it('refused on the first try: the node passed nothing on', async () => {
    expect(await send(expired, false)).toBe('refused');
    expect(await send(says('Node is behind by 42 slots'), false)).toBe(
      'unknown',
    );
    expect(await send(new Error('503 Service Unavailable'), false)).toBe(
      'unknown',
    );
    expect(await send(new TypeError('Failed to fetch'), false)).toBe('unknown');
  });

  it('expired after an earlier try: only sure once its time is over', async () => {
    expect(await send(expired, true, { height: 120 })).toBe('unknown');
    expect(await send(expired, true, { height: 151 })).toBe('refused');
    expect(
      await send(expired, true, { height: 151, status: { slot: 1 } }),
    ).toBe('accepted');
    expect(
      await send(expired, true, { height: 151, status: new Error('down') }),
    ).toBe('unknown');
  });

  describe("until when a site's transaction can go through", () => {
    const key = new PublicKey(new Uint8Array(32).fill(1));
    const blockhash = key.toBase58();
    const build = (first?: TransactionInstruction) => {
      const tx = new Transaction({ feePayer: key, recentBlockhash: blockhash });
      if (first) tx.add(first);
      return tx.add(
        SystemProgram.transfer({ fromPubkey: key, toPubkey: key, lamports: 1 }),
      );
    };
    const nonce = SystemProgram.nonceAdvance({
      noncePubkey: key,
      authorizedPubkey: key,
    });
    const both = (tx: Transaction) => [
      tx,
      new VersionedTransaction(tx.compileMessage()),
    ];
    const web3 = (answer: () => unknown) =>
      ({ getLatestBlockhash: async () => answer() }) as any;
    const latest = web3(() => ({ lastValidBlockHeight: 1000 }));

    it('never earlier than the newest block allows', async () => {
      for (const tx of both(build()))
        expect(await getLastValidHeight(tx, latest)).toBe(1150);
    });

    it('for good with a durable nonce, or when it can’t be known', async () => {
      for (const tx of both(build(nonce)))
        expect(await getLastValidHeight(tx, latest)).toBe(Infinity);
      const down = web3(() => {
        throw new Error('down');
      });
      expect(await getLastValidHeight(build(), down)).toBe(Infinity);
    });
  });
});

describe('Polkadot', () => {
  const failure = (code: number | undefined, message: string) =>
    Object.assign(new Error(message), code === undefined ? {} : { code });
  const send = (
    error: Error | null,
    mayBeOut: boolean,
    next: number | null,
    providers = 1,
  ) =>
    broadcastSubstrate(
      {
        query: {
          system: {
            account: async () => {
              if (next === null) throw new Error('down');
              return { nonce: { toNumber: () => next }, providers };
            },
          },
        },
      } as any,
      async () => {
        if (error) throw error;
      },
      { from: 'me', nonce: 5 },
      mayBeOut,
    ).then(({ kind }) => kind);
  const outdated = failure(
    1010,
    'Invalid Transaction: Transaction is outdated',
  );
  const ancient = failure(
    1010,
    'Invalid Transaction: Transaction has an ancient birth block',
  );

  const tooPoor = failure(
    1010,
    'Invalid Transaction: Inability to pay some fees',
  );

  it('knows a yes', async () => {
    expect(await send(null, false, 5)).toBe('accepted');
    expect(await send(failure(1013, 'Already Imported'), false, 5)).toBe(
      'accepted',
    );
  });

  it('a node’s code is a refusal on the first try, silence is not', async () => {
    expect(await send(outdated, false, 6)).toBe('refused');
    expect(await send(failure(1014, 'Priority is too low'), false, 5)).toBe(
      'refused',
    );
    expect(await send(failure(1016, 'Immediately Dropped'), false, 5)).toBe(
      'refused',
    );
    expect(await send(failure(undefined, 'disconnected'), false, 5)).toBe(
      'unknown',
    );
    expect(await send(failure(-32603, 'Internal error'), false, 5)).toBe(
      'unknown',
    );
    // it has had this one, and maybe seen it go into a block
    expect(await send(failure(1012, 'Temporarily banned'), false, 5)).toBe(
      'unknown',
    );
  });

  it('no longer valid after an earlier try: that may be because it is in', async () => {
    expect(await send(outdated, true, 6)).toBe('unknown');
    expect(await send(ancient, true, 6)).toBe('unknown');
    expect(await send(ancient, true, null)).toBe('unknown');
    expect(await send(failure(1014, 'Priority is too low'), true, 5)).toBe(
      'unknown',
    );
    // too old, and its number still free: it never went in
    expect(await send(ancient, true, 5)).toBe('refused');
    expect(await send(tooPoor, true, 5)).toBe('refused');
  });

  it('an emptied account starts counting at 0 again', async () => {
    for (const error of [ancient, tooPoor]) {
      expect(await send(error, true, 0, 0)).toBe('unknown');
      // it has received something since
      expect(await send(error, true, 0, 1)).toBe('unknown');
      expect(await send(error, false, 0, 0)).toBe('refused');
    }
  });
});
