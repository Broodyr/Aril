// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest';
import SSApi from '../libs/api-ss';
import SSFeeHandler from '../libs/ss-fee-handler';
import { markInscriptions } from '../libs/filter-ordinals';
import bitcoinNetworks from '../networks';
import { GasPriceTypes } from '@/providers/common/types';

const NODE = 'https://ss.test/ltc';
const ADDRESS = 'ltc1qjmxnz78nmc8nq77wuxh25n2es7rzm5c2rkk4wh';

vi.mock('@/libs/exposed-keys', () => ({
  getExposedKeys: async () => ({}),
}));
vi.mock('../libs/hd-account', () => ({
  getHDAccount: async () => null,
  getHDAccountScan: async () => null,
}));
vi.mock('@/libs/cache-fetch', () => ({
  default: async ({ url }: { url: string }) => {
    const res = await fetch(url);
    return res.json();
  },
}));
vi.mock('../libs/filter-ordinals', () => ({
  markInscriptions: vi.fn(async (_a, _n, utxos) => utxos),
}));

const api = () => new SSApi(NODE, bitcoinNetworks.litecoin.networkInfo);
/** answers by URL suffix; shapes as MEW's node answered on 2026-10-30 */
const fakeNode = (routes: Record<string, unknown>) => {
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    calls.push(url);
    const key = Object.keys(routes).find(k => url === `${NODE}/api/v1/${k}`);
    if (key === undefined)
      return new Response(JSON.stringify({ message: 'nope' }));
    const body = routes[key];
    return new Response(typeof body === 'string' ? body : JSON.stringify(body));
  });
  return calls;
};
const account = (balance: string) => ({
  pubkey: ADDRESS,
  balance,
  addresses: [{ balance, pubkey: ADDRESS }],
  nextReceiveAddressIndex: 0,
  nextChangeAddressIndex: 0,
});
const tx = (txid: string, blockHeight: number) => ({
  txid,
  blockHeight,
  timestamp: 1790433963,
  confirmations: blockHeight < 0 ? 0 : 3,
  value: '600',
  fee: '141',
  hex: 'aabbcc',
  vin: [
    {
      txid: 'prev',
      vout: '1',
      sequence: 4294967293,
      addresses: [ADDRESS],
      value: '1000',
    },
  ],
  vout: [
    {
      value: '600',
      n: 0,
      scriptPubKey: { hex: '0014aa' },
      addresses: ['ltc1qother'],
    },
    { value: '0', n: 1, scriptPubKey: { hex: '6a00' } },
  ],
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Litecoin/Dogecoin API', () => {
  it('reads a balance from an answer without unconfirmedBalance', async () => {
    fakeNode({ [`account/${ADDRESS}`]: account('499103819') });
    expect(await api().getBalance(ADDRESS)).toBe('499103819');
  });

  it('rejects a failed balance lookup instead of answering 0', async () => {
    fakeNode({});
    await expect(api().getBalance(ADDRESS)).rejects.toThrow('nope');
  });

  it('counts an address as used from its history', async () => {
    const unused = 'ltc1qunused';
    fakeNode({
      [`account/${ADDRESS}/txs?pageSize=1`]: { txs: [tx('a', 5)] },
      [`account/${ADDRESS}`]: account('700'),
      [`account/${unused}/txs?pageSize=1`]: { txs: [] },
    });
    expect(await api().getAddressStats([ADDRESS, unused])).toEqual([
      { address: ADDRESS, txCount: 1, balance: 700 },
      { address: unused, txCount: 0, balance: 0 },
    ]);
  });

  it('asks for the balance of used addresses only', async () => {
    const calls = fakeNode({
      [`account/${ADDRESS}/txs?pageSize=1`]: { txs: [] },
    });
    await api().getAddressStats([ADDRESS]);
    expect(calls).toHaveLength(1);
  });

  it('fails the scan on a failed lookup, never "unused"', async () => {
    fakeNode({});
    await expect(api().getAddressStats([ADDRESS])).rejects.toThrow('nope');
  });

  it('turns history into the shared shape, pending first', async () => {
    fakeNode({
      [`account/${ADDRESS}/txs?pageSize=40`]: {
        txs: [tx('confirmed', 5), tx('pending', -1)],
      },
    });
    const [pending, confirmed] = await api().getTransactions([ADDRESS]);
    expect(pending.txid).toBe('pending');
    expect(pending.block.mempool).toBeTruthy();
    expect(confirmed.block).toEqual({ height: 5, position: 0 });
    expect(confirmed.fee).toBe(141);
    expect(confirmed.inputs[0]).toMatchObject({
      address: ADDRESS,
      output: 1,
      sequence: 4294967293,
      value: 1000,
    });
    // a data output has no address, which the activity list handles
    expect(confirmed.outputs[1].address).toBeUndefined();
  });

  describe('whether an address has spent (its key is on the chain)', () => {
    const incoming = (txid: string) => ({
      ...tx(txid, 5),
      vin: [{ ...tx(txid, 5).vin[0], addresses: ['ltc1qsender'] }],
    });
    const history = `account/${ADDRESS}/txs?pageSize=40`;
    const exposure = (pages: Record<string, unknown>) => {
      fakeNode({
        [`account/${ADDRESS}/txs?pageSize=1`]: { txs: [incoming('a')] },
        [`account/${ADDRESS}`]: account('700'),
        ...pages,
      });
      return api().getExposedFunds(ADDRESS);
    };
    const full = (prefix: string) =>
      Array.from({ length: 40 }, (_, i) => incoming(`${prefix}${i}`));

    it('finds a spend in its history', async () => {
      expect(
        await exposure({ [history]: { txs: [incoming('a'), tx('out', 6)] } }),
      ).toEqual({
        sats: 700,
        addresses: 1,
        unchecked: 0,
        hasFreshAddresses: false,
      });
    });

    it('follows the cursor to the end of the history', async () => {
      expect(
        await exposure({
          [history]: { txs: full('p1-'), cursor: 'c 1' },
          [`${history}&cursor=c%201`]: { txs: [tx('out', 6)] },
        }),
      ).toMatchObject({ sats: 700, addresses: 1 });
      expect(
        await exposure({
          [history]: { txs: full('p1-'), cursor: 'c 1' },
          [`${history}&cursor=c%201`]: { txs: [incoming('last')] },
        }),
      ).toMatchObject({ sats: 0, addresses: 0, unchecked: 0 });
    });

    it("says it can't tell rather than guess", async () => {
      // a full page with no way to the next one
      expect(await exposure({ [history]: { txs: full('p1-') } })).toMatchObject(
        {
          sats: 0,
          unchecked: 1,
        },
      );
      // a failed history lookup
      expect(await exposure({})).toMatchObject({ sats: 0, unchecked: 1 });
    });
  });

  it('leaves out a failed address, but rejects when all fail', async () => {
    fakeNode({ [`account/${ADDRESS}/txs?pageSize=40`]: { txs: [tx('a', 5)] } });
    expect(await api().getTransactions([ADDRESS, 'ltc1qbad'])).toHaveLength(1);
    await expect(api().getTransactions(['ltc1qbad'])).rejects.toThrow(
      'Activity lookup failed',
    );
    expect(await api().getTransactions([])).toEqual([]);
  });

  it('gives coins their script and raw transaction, smallest first', async () => {
    fakeNode({
      [`account/${ADDRESS}/utxos`]: [
        { txid: 'big', vout: 0, value: '900', height: 7, confirmations: 2 },
        { txid: 'small', vout: 0, value: '100', height: 7, confirmations: 2 },
      ],
      'tx/big': tx('big', 7),
      'tx/small': tx('small', 7),
    });
    const coins = await api().getAddressUTXOs(ADDRESS);
    expect(coins.map(c => c.txid)).toEqual(['small', 'big']);
    expect(coins[0]).toMatchObject({
      value: 100,
      pkscript: '0014aa',
      raw: 'aabbcc',
      block: { height: 7 },
    });
    expect(markInscriptions).toHaveBeenCalled();
  });

  it('rejects a failed coin lookup instead of an empty wallet', async () => {
    fakeNode({});
    await expect(api().getAddressUTXOs(ADDRESS)).rejects.toThrow('nope');
  });

  it('knows an unknown transaction from a failed lookup', async () => {
    const notFound = { message: '"Transaction \'00\' not found"' };
    fakeNode({ 'tx/00': notFound, 'tx/bad': { message: 'unavailable' } });
    expect(await api().getTransaction('00')).toBeNull();
    await expect(api().getTransaction('bad')).rejects.toThrow('lookup failed');
  });

  describe('broadcast', () => {
    const answer = (body: string, status = 200) =>
      vi.stubGlobal('fetch', async () => new Response(body, { status }));
    const TXID = 'ab'.repeat(32);

    it('takes a txid as sent', async () => {
      answer(JSON.stringify(TXID));
      expect(await api().broadcastTx('00')).toBe(true);
    });

    it("passes on the node's refusal, which arrives as a 200", async () => {
      answer('{"message":"TX decode failed"}');
      await expect(api().broadcastTx('00')).rejects.toBe('TX decode failed');
    });

    it("doesn't take an outage page for a send", async () => {
      answer('<html>Service Unavailable</html>', 503);
      await expect(api().broadcastTx('00')).rejects.toContain(
        "didn't confirm this send",
      );
    });

    it('survives no answer at all', async () => {
      vi.stubGlobal('fetch', async () => {
        throw new Error('offline');
      });
      await expect(api().broadcastTx('00')).rejects.toContain(
        "didn't confirm this send",
      );
    });
  });
});

describe('Litecoin/Dogecoin fee rates', () => {
  const answer = (fast: number, average: number, slow: number) =>
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(
          JSON.stringify({
            fast: { satsPerKiloByte: fast },
            average: { satsPerKiloByte: average },
            slow: { satsPerKiloByte: slow },
          }),
        ),
    );

  it('pays what the node estimates, with nothing added', async () => {
    answer(999, 999, 999);
    expect(await SSFeeHandler('https://fees.test')).toEqual({
      [GasPriceTypes.FASTEST]: 1,
      [GasPriceTypes.FAST]: 1,
      [GasPriceTypes.REGULAR]: 1,
      [GasPriceTypes.ECONOMY]: 1,
    });
  });

  it('keeps tiers apart when the node does (Dogecoin)', async () => {
    answer(50638791, 1002927, 1002927);
    const rates = await SSFeeHandler('https://fees.test');
    expect(rates[GasPriceTypes.FASTEST]).toBe(50639);
    expect(rates[GasPriceTypes.REGULAR]).toBe(1003);
    expect(rates[GasPriceTypes.ECONOMY]).toBe(1003);
  });

  it('uses the next slower estimate for a missing one', async () => {
    answer(-1, -1, 2000);
    expect(await SSFeeHandler('https://fees.test')).toEqual({
      [GasPriceTypes.FASTEST]: 2,
      [GasPriceTypes.FAST]: 2,
      [GasPriceTypes.REGULAR]: 2,
      [GasPriceTypes.ECONOMY]: 2,
    });
  });

  it('refuses when no estimate is usable', async () => {
    answer(-1, -1, -1);
    await expect(SSFeeHandler('https://fees.test')).rejects.toThrow(
      'fee rates unavailable',
    );
  });
});
