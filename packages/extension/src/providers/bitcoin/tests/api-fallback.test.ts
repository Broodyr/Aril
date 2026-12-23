// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest';
import FallbackAPI from '../libs/api-fallback';
import bitcoinNetworks from '../networks';

vi.mock('../libs/hd-account', () => ({
  getHDAccount: async () => null,
  getHDAccountScan: async () => null,
}));
vi.mock('../libs/filter-ordinals', () => ({
  markInscriptions: async (_a: string, _n: string, utxos: unknown[]) => utxos,
}));

const { networkInfo } = bitcoinNetworks.bitcoin;
const MEW = 'https://mew.test/';
const BLOCKSTREAM = 'https://blockstream.info/api/';
const ADDRESS = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
const OUTAGE = { message: 'Service Unavailable' };
const ESPLORA_STATS = {
  chain_stats: {
    funded_txo_sum: 900,
    spent_txo_sum: 0,
    spent_txo_count: 0,
    tx_count: 2,
  },
  mempool_stats: {
    funded_txo_sum: 0,
    spent_txo_sum: 0,
    spent_txo_count: 0,
    tx_count: 0,
  },
};
const HASKOIN_BALANCE = {
  address: ADDRESS,
  confirmed: 700,
  unconfirmed: 0,
  txs: 1,
};

const api = () => new FallbackAPI(MEW, networkInfo);
/** MEW answers with the given JSON, always with 200 as its outages do. */
const fakeNodes = (mew: unknown, blockstream: Record<string, unknown>) => {
  const blockstreamCalls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.startsWith(MEW)) return new Response(JSON.stringify(mew));
    blockstreamCalls.push(url);
    const key = url.replace(BLOCKSTREAM, '');
    return key in blockstream
      ? new Response(JSON.stringify(blockstream[key]))
      : new Response('not found', { status: 404 });
  });
  return blockstreamCalls;
};

afterEach(() => vi.unstubAllGlobals());

describe('Mainnet BTC API with a fallback node', () => {
  it('never contacts the fallback while MEW answers', async () => {
    const calls = fakeNodes([HASKOIN_BALANCE], {});
    expect(await api().getAddressStats([ADDRESS])).toEqual([
      { address: ADDRESS, txCount: 1, balance: 700 },
    ]);
    expect(calls).toEqual([]);
  });

  it("reads a spend from MEW's received total, pending coins included", async () => {
    const spentOf = async (balance: object) => {
      fakeNodes([{ ...HASKOIN_BALANCE, ...balance }], {});
      return (await api().getAddressStats([ADDRESS]))[0].spent;
    };
    // never spent: everything received is still there, pending or not
    expect(await spentOf({ received: 700 })).toBe(false);
    expect(await spentOf({ unconfirmed: 300, received: 1000 })).toBe(false);
    // spent before
    expect(await spentOf({ received: 1500 })).toBe(true);
    // a pending spend of the whole balance
    expect(await spentOf({ unconfirmed: -700, received: 700 })).toBe(true);
    // an answer without the total can't tell
    expect(await spentOf({})).toBeUndefined();
  });

  it('asks the fallback when MEW has an outage', async () => {
    fakeNodes(OUTAGE, { [`address/${ADDRESS}`]: ESPLORA_STATS });
    expect(await api().getAddressStats([ADDRESS])).toEqual([
      { address: ADDRESS, txCount: 2, balance: 900, spent: false },
    ]);
  });

  it('fails when both nodes fail, not an empty wallet', async () => {
    fakeNodes(OUTAGE, {});
    await expect(api().getAddressStats([ADDRESS])).rejects.toThrow(
      'Balance lookup failed',
    );
  });

  it('gives a single address its balance, through the fallback too', async () => {
    fakeNodes([HASKOIN_BALANCE], {});
    expect(await api().getBalance(ADDRESS)).toBe('700');
    fakeNodes(OUTAGE, { [`address/${ADDRESS}`]: ESPLORA_STATS });
    expect(await api().getBalance(ADDRESS)).toBe('900');
  });

  it('rejects a single-address balance when both nodes fail, never 0', async () => {
    fakeNodes(OUTAGE, {});
    await expect(api().getBalance(ADDRESS)).rejects.toThrow(
      'Balance lookup failed',
    );
  });

  it('gets coins from the fallback', async () => {
    fakeNodes(OUTAGE, {
      [`address/${ADDRESS}/utxo`]: [
        { txid: 'abc', vout: 1, value: 900, status: { confirmed: true } },
      ],
    });
    const coins = await api().getAddressUTXOs(ADDRESS);
    expect(coins).toHaveLength(1);
    expect(coins[0]).toMatchObject({ txid: 'abc', index: 1, value: 900 });
  });

  it('gets only the failed history from the fallback', async () => {
    const tx = (txid: string) => ({
      txid,
      version: 2,
      locktime: 0,
      size: 200,
      fee: 100,
      vin: [],
      vout: [],
      status: { confirmed: true, block_height: 5, block_time: 1000 },
    });
    fakeNodes(OUTAGE, { [`address/${ADDRESS}/txs`]: [tx('fromFallback')] });
    const txs = await api().getTransactions([ADDRESS]);
    expect(txs.map(t => t.txid)).toEqual(['fromFallback']);
  });
});

describe('Mainnet BTC broadcast', () => {
  const stub = (mew: unknown, blockstream?: Response) => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(url);
      if (url.startsWith(MEW)) return new Response(JSON.stringify(mew));
      return blockstream ?? new Response('txid');
    });
    return calls;
  };

  const send = () => api().send('00', 'id', false);

  it('counts a txid from MEW as sent', async () => {
    const calls = stub({ txid: 'abc' });
    expect(await send()).toEqual({ kind: 'accepted' });
    // it is asked whether it has the transaction, and nobody else is
    expect(calls).toHaveLength(2);
    expect(calls.every(url => url.startsWith(MEW))).toBe(true);
  });

  it('does not count an outage as sent: it tries the fallback', async () => {
    const calls = stub(OUTAGE);
    expect(await send()).toEqual({ kind: 'accepted' });
    expect(calls[1]).toBe(`${BLOCKSTREAM}tx`);
  });

  it('reports failure when neither node confirms it', async () => {
    stub(OUTAGE, new Response('bad-txns', { status: 400 }));
    expect(await send()).toEqual({ kind: 'refused', reason: 'bad-txns' });
  });

  it('accepts a fallback that already has the transaction', async () => {
    stub(
      { error: 'server-error' },
      new Response('txn-already-in-mempool', { status: 400 }),
    );
    expect(await send()).toEqual({ kind: 'accepted' });
  });

  it('does not fall back when MEW refuses the transaction', async () => {
    const calls = stub({ error: 'server-reject', message: 'bad-txns' });
    expect(await send()).toEqual({ kind: 'refused', reason: 'bad-txns' });
    expect(calls).toHaveLength(1);
  });
});
