// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest';
import EsploraAPI from '../libs/api-esplora';
import bitcoinNetworks from '../networks';

const testnet = bitcoinNetworks.bitcoinTest;
const NODE = 'https://esplora.test/';
const ADDRESS = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx';

vi.mock('../libs/hd-account', () => ({
  getHDAccount: async () => null,
  getHDAccountScan: async () => null,
}));

const api = () => new EsploraAPI(NODE, testnet.networkInfo);
/** answers by URL suffix; anything else is a 404 */
const fakeNode = (routes: Record<string, unknown>) => {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const key = Object.keys(routes).find(k => url === `${NODE}${k}`);
    if (key === undefined) return new Response('not found', { status: 404 });
    const body = routes[key];
    return new Response(typeof body === 'string' ? body : JSON.stringify(body));
  });
  return calls;
};
const SPENT = {
  funded_txo_sum: 5000,
  spent_txo_sum: 2000,
  spent_txo_count: 1,
  tx_count: 3,
};
const PENDING = {
  funded_txo_sum: 700,
  spent_txo_sum: 100,
  spent_txo_count: 1,
  tx_count: 1,
};
const NOTHING = {
  funded_txo_sum: 0,
  spent_txo_sum: 0,
  spent_txo_count: 0,
  tx_count: 0,
};

const output = (value: number, address?: string) => ({
  scriptpubkey: `00${value}`,
  scriptpubkey_address: address,
  value,
});
const tx = (txid: string, status: object) => ({
  txid,
  version: 2,
  locktime: 0,
  size: 222,
  fee: 141,
  vin: [{ txid: 'prev', vout: 0, sequence: 1, prevout: output(1000, ADDRESS) }],
  vout: [output(600, 'tb1qother'), output(259, ADDRESS), output(0)],
  status,
});

afterEach(() => vi.unstubAllGlobals());

describe('Esplora API', () => {
  it('counts confirmed and mempool coins and transactions', async () => {
    fakeNode({
      [`address/${ADDRESS}`]: { chain_stats: SPENT, mempool_stats: PENDING },
    });
    expect(await api().getAddressStats([ADDRESS])).toEqual([
      { address: ADDRESS, txCount: 4, balance: 3600, spent: true },
    ]);
  });

  it('knows a confirmed or a pending spend put the key on the chain', async () => {
    const received = { ...SPENT, spent_txo_sum: 0, spent_txo_count: 0 };
    const stats = async (chain: object, mempool: object) => {
      fakeNode({
        [`address/${ADDRESS}`]: { chain_stats: chain, mempool_stats: mempool },
      });
      return (await api().getAddressStats([ADDRESS]))[0].spent;
    };
    expect(await stats(received, NOTHING)).toBe(false);
    expect(await stats(SPENT, NOTHING)).toBe(true);
    expect(await stats(received, PENDING)).toBe(true);
  });

  it('gives a single address its balance, and rejects when it cannot', async () => {
    fakeNode({
      [`address/${ADDRESS}`]: { chain_stats: SPENT, mempool_stats: PENDING },
    });
    expect(await api().getBalance(ADDRESS)).toBe('3600');
    fakeNode({});
    await expect(api().getBalance(ADDRESS)).rejects.toThrow(
      'Balance lookup failed',
    );
  });

  it('waits and retries when rate limited', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', async () => {
      calls++;
      return calls === 1
        ? new Response('slow down', {
            status: 429,
            headers: { 'Retry-After': '0' },
          })
        : new Response(
            JSON.stringify({ chain_stats: SPENT, mempool_stats: PENDING }),
          );
    });
    expect(await api().getAddressStats([ADDRESS])).toEqual([
      { address: ADDRESS, txCount: 4, balance: 3600, spent: true },
    ]);
    expect(calls).toBe(2);
  });

  it('asks one address at a time', async () => {
    let active = 0;
    let most = 0;
    vi.stubGlobal('fetch', async () => {
      most = Math.max(most, ++active);
      await new Promise(resolve => setTimeout(resolve, 1));
      active--;
      return new Response(
        JSON.stringify({ chain_stats: SPENT, mempool_stats: PENDING }),
      );
    });
    await api().getAddressStats([ADDRESS, 'tb1qa', 'tb1qb']);
    expect(most).toBe(1);
  });

  it('fetches a transaction with its outpoints and spent outputs', async () => {
    fakeNode({
      'tx/abc': {
        ...tx('abc', { confirmed: false }),
        weight: 561,
        vin: [
          {
            txid: 'prev',
            vout: 3,
            sequence: 0xfffffffd,
            prevout: output(1000, ADDRESS),
          },
        ],
      },
      'tx/abc/outspends': [{ spent: true }, { spent: false }, { spent: false }],
    });
    const found = await api().getTransaction('abc');
    expect(found?.inputs[0]).toMatchObject({
      txid: 'prev',
      output: 3,
      sequence: 0xfffffffd,
    });
    expect(found?.outputs.map(o => o.spent)).toEqual([true, false, false]);
    expect(found?.weight).toBe(561);
    expect(found?.block.mempool).toBeGreaterThan(0);
  });

  it('returns null for an unknown transaction', async () => {
    fakeNode({});
    expect(await api().getTransaction('nope')).toBeNull();
  });

  it('rejects when an address lookup fails', async () => {
    fakeNode({});
    await expect(api().getAddressStats([ADDRESS])).rejects.toThrow(
      'Balance lookup failed',
    );
  });

  it('shapes coins for signing, with the script of the address', async () => {
    fakeNode({
      [`address/${ADDRESS}/utxo`]: [
        {
          txid: 'big',
          vout: 1,
          value: 9000,
          status: { confirmed: true, block_height: 77 },
        },
        { txid: 'small', vout: 0, value: 800, status: { confirmed: false } },
      ],
    });
    const coins = await (api() as any).getAddressUTXOs(ADDRESS);
    expect(coins.map((c: any) => [c.txid, c.index, c.value])).toEqual([
      ['small', 0, 800],
      ['big', 1, 9000],
    ]);
    // witness v0 + the 20-byte key hash of this BIP-173 example address
    expect(coins[0].pkscript).toBe(
      '0014751e76e8199196d454941c45d1b3a323f1433bd6',
    );
    expect(coins[1].block.height).toBe(77);
  });

  it('rejects when coins cannot be loaded, not an empty wallet', async () => {
    fakeNode({});
    await expect((api() as any).getAddressUTXOs(ADDRESS)).rejects.toThrow(
      'UTXO lookup failed',
    );
  });

  it('lists transactions once, pending first', async () => {
    fakeNode({
      [`address/${ADDRESS}/txs`]: [
        tx('mined', { confirmed: true, block_height: 5, block_time: 1000 }),
        tx('pending', { confirmed: false }),
        tx('older', { confirmed: true, block_height: 4, block_time: 900 }),
      ],
      'address/tb1qsecond/txs': [
        tx('mined', { confirmed: true, block_height: 5, block_time: 1000 }),
      ],
    });
    const txs = await api().getTransactions([ADDRESS, 'tb1qsecond']);
    expect(txs.map(t => t.txid)).toEqual(['pending', 'mined', 'older']);
    expect(txs[0].block.mempool).toBeGreaterThan(0);
    expect(txs[1].block).toEqual({ height: 5, position: 0 });
    expect(txs[1].inputs[0]).toMatchObject({ address: ADDRESS, value: 1000 });
    expect(txs[1].outputs[1]).toMatchObject({ address: ADDRESS, value: 259 });
    expect(txs[1].outputs[2].address).toBeUndefined();
  });

  it('reports a transaction confirmed only once it is mined', async () => {
    fakeNode({
      'tx/pending': tx('pending', { confirmed: false }),
      'tx/mined': tx('mined', {
        confirmed: true,
        block_height: 5,
        block_time: 1000,
      }),
    });
    expect(await api().getTransactionStatus('pending')).toBeNull();
    expect(await api().getTransactionStatus('unknown')).toBeNull();
    expect(await api().getTransactionStatus('mined')).toMatchObject({
      blockNumber: 5,
      fee: 141,
      timestamp: 1_000_000,
      transactionHash: 'mined',
    });
  });

  it('broadcasts the raw hex and surfaces a rejection', async () => {
    const calls = fakeNode({ tx: 'abc123' });
    expect(await api().send('00ff', 'id', false)).toEqual({ kind: 'accepted' });
    expect(calls[0].init).toMatchObject({ method: 'POST', body: '00ff' });
    vi.stubGlobal(
      'fetch',
      async () => new Response('min relay fee not met', { status: 400 }),
    );
    expect(await api().send('00ff', 'id', false)).toEqual({
      kind: 'refused',
      reason: 'min relay fee not met',
    });
  });
});
