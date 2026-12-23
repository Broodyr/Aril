import { keccak256 } from 'web3-utils';
import { FeeMarketEIP1559Transaction, LegacyTransaction } from '@ethereumjs/tx';
import { hexToBytes } from '@ethereumjs/util';
import { Transaction as BtcTransaction } from 'bitcoinjs-lib';
import {
  ACCOUNT_SIZE,
  AccountLayout,
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token';
import { PublicKey, SystemProgram } from '@solana/web3.js';
import bs58 from 'bs58';

// What the wallet talks to, for tests of the send screens: a pretend server for
// everything it asks over HTTP, and a pretend EVM node. All keep what is
// broadcast. Every answer can be changed, held back or made to fail.

export class NodeError extends Error {
  constructor(
    message: string,
    public code = -32000,
  ) {
    super(message);
  }
}
export const NATIVE = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
export const USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
export const DAI = '0x6b175474e89094c44da98b954eedeac495271d0f';
export const MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
/** Solana's rent for an account without data */
export const RENT = 890_880;
export const TOKEN_RENT = 2_039_280;

export const TOKENS: Record<
  string,
  { name: string; symbol: string; decimals: number }
> = {
  [USDC]: { name: 'USDC', symbol: 'USDC', decimals: 6 },
  [DAI]: { name: 'Dai', symbol: 'DAI', decimals: 18 },
};

const word = (value: bigint | number) =>
  BigInt(value).toString(16).padStart(64, '0');
const hex = (value: bigint | number) => `0x${BigInt(value).toString(16)}`;

/** One EVM chain, as its node tells it. */
export const evmChain = () => ({
  /** 0 is a chain without a fee market, such as BNB */
  baseFee: 20_000_000_000n,
  tips: [100_000_000n, 200_000_000n, 300_000_000n, 500_000_000n],
  gasPrice: 21_000_000_000n,
  gas: (tx: { data?: string }): number =>
    tx.data && tx.data !== '0x' ? 52_123 : 21_000,
  nonce: 7,
  /** how much L1 a transaction costs; undefined where there is no oracle */
  l1Fee: undefined as undefined | ((bytes: number) => bigint),
  /** by address, then by contract */
  balances: {} as Record<string, Record<string, bigint>>,
  sent: [] as string[],
  submit: (raw: string): unknown => keccak256(raw),
  receipts: {} as Record<string, unknown>,
});
export type EvmChain = ReturnType<typeof evmChain>;

export const evmAnswer = (
  chain: EvmChain,
  method: string,
  params: any[],
): unknown => {
  switch (method) {
    case 'eth_getBlockByNumber':
      return {
        number: '0x10',
        timestamp: '0x1',
        gasLimit: '0x1c9c380',
        gasUsed: '0x0',
        size: '0x1',
        difficulty: '0x0',
        baseFeePerGas: hex(chain.baseFee),
      };
    case 'eth_feeHistory':
      return {
        oldestBlock: '0xb',
        baseFeePerGas: Array(7).fill(hex(chain.baseFee)),
        gasUsedRatio: Array(6).fill(0.5),
        reward: Array(6).fill(chain.tips.map(hex)),
      };
    case 'eth_gasPrice':
      return hex(chain.gasPrice);
    case 'eth_getTransactionCount':
      return hex(chain.nonce);
    case 'eth_estimateGas':
      return hex(chain.gas(params[0]));
    case 'eth_getCode':
      return chain.l1Fee ? '0x60' : '0x';
    case 'eth_call': {
      const { to, data } = params[0];
      if (data.startsWith('0x49948e0e')) {
        // getL1Fee(bytes)
        const size = parseInt(data.slice(10 + 64, 10 + 128), 16);
        return `0x${word(chain.l1Fee!(size))}`;
      }
      if (data.startsWith('0x70a08231')) {
        const owner = `0x${data.slice(34, 74)}`;
        return `0x${word(chain.balances[owner]?.[to.toLowerCase()] ?? 0n)}`;
      }
      return '0x';
    }
    case 'eth_getBalance':
      return hex(chain.balances[params[0].toLowerCase()]?.[NATIVE] ?? 0n);
    case 'eth_sendRawTransaction':
      chain.sent.push(params[0]);
      return chain.submit(params[0]);
    case 'eth_getTransactionReceipt':
      return chain.receipts[params[0]] ?? null;
    case 'eth_chainId':
      return '0x1';
    default:
      return null;
  }
};

export const readEvm = (raw: string) => {
  const bytes = hexToBytes(raw as `0x${string}`);
  const tx =
    bytes[0] === 2
      ? FeeMarketEIP1559Transaction.fromSerializedTx(bytes)
      : LegacyTransaction.fromSerializedTx(bytes);
  return {
    from: tx.getSenderAddress().toString(),
    to: tx.to!.toString(),
    value: tx.value,
    data: `0x${Buffer.from(tx.data).toString('hex')}`,
    nonce: Number(tx.nonce),
    gasLimit: tx.gasLimit,
    price: 'maxFeePerGas' in tx ? tx.maxFeePerGas : tx.gasPrice,
  };
};

export interface FakeCoin {
  address: string;
  value: number;
  /** left out: waiting in the mempool */
  height?: number;
  script: string;
}
const coinId = (index: number, address: string) =>
  keccak256(`${address}:${index}`).slice(2);

export const bitcoinChain = () => ({
  coins: [] as FakeCoin[],
  rates: { fastestFee: 12, halfHourFee: 8, hourFee: 5, economyFee: 2 },
  /** addresses with a past, without coins now */
  used: [] as string[],
  sent: [] as string[],
  submit: (raw: string): unknown => ({
    txid: BtcTransaction.fromHex(raw).getId(),
  }),
  /** the same for the second node */
  submitFallback: (raw: string): unknown => BtcTransaction.fromHex(raw).getId(),
  known: {} as Record<string, unknown>,
  /** the IDs of what it took, which it shows from then on */
  pool: new Set<string>(),
});

/** Litecoin and Dogecoin, on another kind of server. */
export const otherCoinChain = () => ({
  coins: [] as FakeCoin[],
  rates: { fast: 2000, average: 1000, slow: 1000 },
  sent: [] as string[],
  submit: (raw: string): unknown => BtcTransaction.fromHex(raw).getId(),
});
/** The transaction a coin came in: its second output is the coin. */
const originOf = (coin: FakeCoin, index: number) => {
  const tx = new BtcTransaction();
  tx.addInput(Buffer.alloc(32, index + 1), 0);
  tx.addOutput(Buffer.from('6a', 'hex'), 0);
  tx.addOutput(Buffer.from(coin.script, 'hex'), coin.value);
  return tx;
};

export const readBitcoin = (raw: string) => {
  const tx = BtcTransaction.fromHex(raw);
  return {
    id: tx.getId(),
    inputs: tx.ins.map(
      i => `${Buffer.from(i.hash).reverse().toString('hex')}:${i.index}`,
    ),
    outputs: tx.outs.map(o => ({
      script: o.script.toString('hex'),
      value: o.value,
    })),
  };
};

export const solanaChain = () => ({
  /** lamports by address */
  accounts: {} as Record<string, number>,
  /** base units of MINT by owner; an owner listed has a token account */
  tokens: {} as Record<string, bigint>,
  /** addresses that aren't wallets: who owns them, and their data */
  special: {} as Record<
    string,
    { owner: string; size?: number; type?: number; executable?: boolean }
  >,
  priorityFee: 3000,
  /** lamports for one signature and what the compute budget adds */
  fee: (_message: string): number => 5000,
  blockhash: 'EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k',
  lastValidBlockHeight: 1150,
  height: 1000,
  sent: [] as string[],
  submit: (raw: string): unknown => signatureOf(raw),
  statuses: {} as Record<string, unknown>,
});
/** The ID of a sent Solana transaction: its first signature. */
export const signatureOf = (base64: string) =>
  bs58.encode(Buffer.from(base64, 'base64').subarray(1, 65));

const mint = new PublicKey(MINT);
const tokenAccountOf = (owner: string) =>
  getAssociatedTokenAddressSync(mint, new PublicKey(owner), true).toBase58();

export type SolanaChain = ReturnType<typeof solanaChain>;
export const solanaAnswer = (
  chain: SolanaChain,
  method: string,
  params: any[],
): unknown => {
  const ok = (value: unknown) => ({ context: { slot: 1 }, value });
  switch (method) {
    case 'getBalance':
      return ok(chain.accounts[params[0]] ?? 0);
    case 'getTokenAccountsByOwner':
      return ok(
        params[1].programId === TOKEN_PROGRAM_ID.toBase58() &&
          chain.tokens[params[0]] !== undefined
          ? [
              {
                pubkey: tokenAccountOf(params[0]),
                account: {
                  lamports: TOKEN_RENT,
                  owner: params[1].programId,
                  executable: false,
                  rentEpoch: 0,
                  data: {
                    program: 'spl-token',
                    space: 165,
                    parsed: {
                      type: 'account',
                      info: {
                        mint: MINT,
                        tokenAmount: {
                          amount: chain.tokens[params[0]].toString(),
                          decimals: 6,
                        },
                      },
                    },
                  },
                },
              },
            ]
          : [],
      );
    case 'getAssetBatch':
      return params;
    case 'getPriorityFeeEstimate':
      return {
        priorityFeeLevels: {
          min: 0,
          low: 1,
          medium: 2,
          high: chain.priorityFee,
        },
      };
    case 'getMinimumBalanceForRentExemption':
      return params[0] === ACCOUNT_SIZE ? TOKEN_RENT : RENT;
    case 'getAccountInfo': {
      const info = (owner: PublicKey, data: Buffer) => ({
        lamports: TOKEN_RENT,
        owner: owner.toBase58(),
        executable: false,
        rentEpoch: 0,
        data: [data.toString('base64'), 'base64'],
      });
      if (params[0] === MINT)
        return ok(info(TOKEN_PROGRAM_ID, Buffer.alloc(82)));
      const special = chain.special[params[0]];
      if (special) {
        const data = Buffer.alloc(special.size ?? 0);
        if (special.type !== undefined) data[165] = special.type;
        return ok({
          ...info(new PublicKey(special.owner), data),
          executable: !!special.executable,
        });
      }
      if (chain.accounts[params[0]])
        return ok({
          ...info(SystemProgram.programId, Buffer.alloc(0)),
          lamports: chain.accounts[params[0]],
        });
      const owner = Object.keys(chain.tokens).find(
        o => tokenAccountOf(o) === params[0],
      );
      if (!owner) return ok(null);
      const data = Buffer.alloc(ACCOUNT_SIZE);
      AccountLayout.encode(
        {
          mint,
          owner: new PublicKey(owner),
          amount: chain.tokens[owner],
          delegateOption: 0,
          delegate: SystemProgram.programId,
          state: 1,
          isNativeOption: 0,
          isNative: 0n,
          delegatedAmount: 0n,
          closeAuthorityOption: 0,
          closeAuthority: SystemProgram.programId,
        } as any,
        data,
      );
      return ok(info(TOKEN_PROGRAM_ID, data));
    }
    case 'getLatestBlockhash':
      return ok({
        blockhash: chain.blockhash,
        lastValidBlockHeight: chain.lastValidBlockHeight,
      });
    case 'getBlockHeight':
      return chain.height;
    case 'getFeeForMessage':
      return ok(chain.fee(params[0]));
    case 'sendTransaction':
      chain.sent.push(params[0]);
      return chain.submit(params[0]);
    case 'getSignatureStatuses':
      return ok(params[0].map((s: string) => chain.statuses[s] ?? null));
    default:
      throw new NodeError(`the pretend node has no ${method}`, -32601);
  }
};

const json = (body: unknown, status = 200) =>
  body instanceof Response
    ? body
    : new Response(typeof body === 'string' ? body : JSON.stringify(body), {
        status,
      });

export const startWorld = () => {
  const world = {
    evm: evmChain(),
    bitcoin: bitcoinChain(),
    otherCoin: otherCoinChain(),
    solana: solanaChain(),
    /** names and what they lead to */
    names: {} as Record<string, string | null | Promise<string | null>>,
    /** the coins the last name was looked up for */
    askedCoins: [] as string[],
    /** goes first: undefined leaves the answer to the others */
    before: undefined as
      undefined | ((what: string, params: any) => unknown | Promise<unknown>),
    /** every question, as `<service> <what>` */
    asked: [] as string[],
    /** questions without an answer yet */
    open: 0,
    lastAsked: 0,
    /** requests for addresses nothing here answers to */
    strays: [] as string[],
  };

  /** Every request goes through here, so that it can be counted and changed. */
  const serve = async (
    what: string,
    params: any,
    answer: () => unknown,
  ): Promise<unknown> => {
    world.asked.push(what);
    world.open++;
    world.lastAsked = Date.now();
    try {
      const first = await world.before?.(what, params);
      return first === undefined ? await answer() : first;
    } finally {
      world.open--;
      world.lastAsked = Date.now();
    }
  };

  const evm = (method: string, params: any[]) =>
    serve(`evm ${method}`, params, () => evmAnswer(world.evm, method, params));

  const bitcoinStats = (address: string) => {
    const coins = world.bitcoin.coins.filter(c => c.address === address);
    const sum = (list: FakeCoin[]) => list.reduce((s, c) => s + c.value, 0);
    const received = sum(coins);
    return {
      address,
      confirmed: sum(coins.filter(c => c.height)),
      unconfirmed: sum(coins.filter(c => !c.height)),
      received: world.bitcoin.used.includes(address) ? received + 1 : received,
      txs: coins.length + (world.bitcoin.used.includes(address) ? 2 : 0),
      utxo: coins.length,
    };
  };
  const bitcoinCoins = (address: string) =>
    world.bitcoin.coins
      .map((coin, i) => ({ coin, i }))
      .filter(({ coin }) => coin.address === address)
      .map(({ coin, i }) => ({
        address,
        block: coin.height
          ? { height: coin.height, position: 0 }
          : { mempool: 1 },
        txid: coinId(i, address),
        index: i % 3,
        pkscript: coin.script,
        value: coin.value,
      }));

  const otherCoinAnswer = (
    path: string,
    body: string,
    get: (what: string, params: any, answer: () => unknown) => any,
  ) => {
    const chain = world.otherCoin;
    const coins = chain.coins.map((coin, i) => ({
      ...coin,
      tx: originOf(coin, i),
    }));
    const toTx = ({
      tx,
      address,
      height,
      value,
      script,
    }: (typeof coins)[0]) => ({
      txid: tx.getId(),
      hex: tx.toHex(),
      blockHeight: height ?? -1,
      timestamp: 1,
      fee: '0',
      vin: [],
      vout: [
        { value: '0', scriptPubKey: { hex: '6a' } },
        {
          addresses: [address],
          value: String(value),
          scriptPubKey: { hex: script },
        },
      ],
    });
    if (path === 'fees')
      return get('coin rates', path, () => ({
        fast: { satsPerKiloByte: chain.rates.fast },
        average: { satsPerKiloByte: chain.rates.average },
        slow: { satsPerKiloByte: chain.rates.slow },
      }));
    if (path === 'send')
      return get('coin broadcast', body, () => {
        const { hex: raw } = JSON.parse(body);
        chain.sent.push(raw);
        return chain.submit(raw);
      });
    const [kind, id, what] = path.split(/[/?]/);
    if (kind === 'tx')
      return get('coin transaction', id, () => {
        const found = coins.find(({ tx }) => tx.getId() === id);
        return found ? toTx(found) : { message: 'not found' };
      });
    const own = coins.filter(({ address }) => address === id);
    if (what === 'txs')
      return get('coin history', id, () => ({ txs: own.map(toTx) }));
    if (what === 'utxos')
      return get('coin coins', id, () =>
        own.map(({ tx, value, height }) => ({
          txid: tx.getId(),
          vout: 1,
          value: String(value),
          height,
          confirmations: 9,
        })),
      );
    return get('coin balance', id, () => ({
      balance: String(own.reduce((sum, { value }) => sum + value, 0)),
    }));
  };

  const fetch = async (
    input: string | URL | Request,
    init: RequestInit = {},
  ): Promise<Response> => {
    const url = String(input);
    const body = init.body ? String(init.body) : '';
    const get = (what: string, params: any, answer: () => unknown) =>
      serve(what, params, answer).then(a => json(a));
    let m: RegExpMatchArray | null;
    if ((m = url.match(/tokenbalance\.mewapi\.io\/\w+\?address=(\w+)/)))
      return get('evm balances', m[1], () => tokenBalances(m![1]));
    if ((m = url.match(/mewapi\.io\/balances\/\w+\/(\w+)/)))
      return get('evm balances', m[1], () => tokenBalances(m![1]));
    if (/tokens\.coingecko\.com/.test(url))
      return json({
        tokens: /solana/.test(url)
          ? [{ address: MINT, name: 'USDC', symbol: 'USDC', decimals: 6 }]
          : Object.entries(TOKENS).map(([address, t]) => ({ address, ...t })),
      });
    if (/broadcast\.mewapi\.io/.test(url)) {
      const { params } = JSON.parse(body);
      return get('evm broadcast', params, () => {
        world.evm.sent.push(params[0]);
        return { jsonrpc: '2.0', id: 1, result: world.evm.submit(params[0]) };
      });
    }
    if ((m = url.match(/hk\/btc\/address\/balances\?addresses=(.*)/)))
      return get('btc balances', m[1], () =>
        m![1].split(',').map(bitcoinStats),
      );
    if ((m = url.match(/hk\/btc\/address\/(\w+)\/unspent(.*)/))) {
      const page = new URLSearchParams(m[2]);
      const offset = Number(page.get('offset') ?? 0);
      const limit = Number(page.get('limit') ?? 100);
      return get('btc coins', m[1], () =>
        bitcoinCoins(m![1]).slice(offset, offset + limit),
      );
    }
    if ((m = url.match(/hk\/btc\/address\/(\w+)\/balance$/)))
      return get('btc balance', m[1], () => bitcoinStats(m![1]));
    if (/hk\/btc\/transactions$/.test(url))
      return get('btc broadcast', body, () => {
        world.bitcoin.sent.push(body);
        const answer: any = world.bitcoin.submit(body);
        if (answer?.txid) world.bitcoin.pool.add(answer.txid);
        return answer;
      });
    if ((m = url.match(/hk\/btc\/transaction\/(\w+)/)))
      return get(
        'btc transaction',
        m[1],
        () =>
          world.bitcoin.known[m![1]] ??
          (world.bitcoin.pool.has(m![1])
            ? { txid: m![1], block: { mempool: 1 } }
            : { error: 'not-found-or-invalid-arg' }),
      );
    if (/blockstream\.info\/api\/tx$/.test(url))
      return get('btc second broadcast', body, () => {
        world.bitcoin.sent.push(body);
        return world.bitcoin.submitFallback(body);
      });
    if ((m = url.match(/blockstream\.info\/api\/(.*)/)))
      return get('btc second', m[1], () => new Response('', { status: 404 }));
    if ((m = url.match(/nodes\/ss\/\w+\/?api\/v1\/(.*)/)))
      return otherCoinAnswer(m[1], body, get);
    if (/ordinals\/inscriptions/.test(url))
      return get('btc ordinals', url, () => ({
        code: 0,
        data: { list: [], total: 0 },
      }));
    if (/ordinals\/btc\/runes\/list/.test(url))
      return get('btc runes', url, () => ({
        code: 0,
        data: { list: [], total: 0, detail: [] },
      }));
    if (/mempool\.space\/api\/v1\/fees\/recommended/.test(url))
      return get('btc rates', url, () => world.bitcoin.rates);
    if (/mewapi\.io\/rpc\/sol/.test(url)) {
      const { id, method, params } = JSON.parse(body);
      if (method === 'getAssetBatch')
        return json({
          jsonrpc: '2.0',
          id,
          result: params.ids.map((mintId: string) => ({
            id: mintId,
            content: { metadata: { name: 'USD Coin', symbol: 'USDC' } },
            token_info: { decimals: 6 },
          })),
        });
      try {
        const result = await serve(`sol ${method}`, params, () =>
          solanaAnswer(world.solana, method, params),
        );
        return result instanceof Response
          ? result
          : json({ jsonrpc: '2.0', id, result });
      } catch (e) {
        if (!(e instanceof NodeError)) throw e;
        return json({
          jsonrpc: '2.0',
          id,
          error: { code: e.code, message: e.message },
        });
      }
    }
    if (/ethvm\.dev|mewwallet\.dev/.test(url)) return json({ data: null }, 503);
    world.strays.push(url);
    throw new Error(`No test may reach ${url}`);
  };
  const tokenBalances = (address: string) => ({
    result: Object.entries({
      [NATIVE]: 0n,
      ...world.evm.balances[address.toLowerCase()],
    }).map(([contract, balance]) => ({ contract, balance: hex(balance) })),
  });

  /** the value of one of the coins, by `<txid>:<index>` */
  const bitcoinValue = (outpoint: string) =>
    world.bitcoin.coins.find(
      ({ address }, i) => `${coinId(i, address)}:${i % 3}` === outpoint,
    )?.value;
  const bitcoinId = (i: number) =>
    `${coinId(i, world.bitcoin.coins[i].address)}:${i % 3}`;
  return Object.assign(world, {
    serve,
    evmRpc: evm,
    fetch,
    bitcoinValue,
    bitcoinId,
  });
};
export type World = ReturnType<typeof startWorld>;
