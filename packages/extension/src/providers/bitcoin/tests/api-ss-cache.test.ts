// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearStored } from '@/libs/common/tests/memory-browser-storage';
import SSApi from '../libs/api-ss';
import bitcoinNetworks from '../networks';

// M11: one bad answer about a coin's transaction must not stay for a day.

vi.mock(
  '@/libs/common/browser-storage',
  () => import('@/libs/common/tests/memory-browser-storage'),
);
vi.mock('@/libs/exposed-keys', () => ({ getExposedKeys: async () => ({}) }));

const NODE = 'https://ss.test/coin';
const TXID = 'ab'.repeat(32);
const good = {
  txid: TXID,
  hex: '0100aabb',
  vout: [{ value: '600', n: 0, scriptPubKey: { hex: '0014aa' } }],
};
let transaction: () => Response | Promise<Response>;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

beforeEach(async () => {
  await clearStored();
  transaction = () => json(good);
  vi.stubGlobal('fetch', async (url: string) =>
    url.endsWith('/utxos')
      ? json([{ txid: TXID, vout: 0, value: '600', height: 5 }])
      : transaction(),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe.each(['litecoin', 'dogecoin'] as const)('%s coins', name => {
  const coins = () =>
    new SSApi(NODE, bitcoinNetworks[name].networkInfo).getAddressUTXOs('addr');

  it.each<[string, () => Response | Promise<Response>]>([
    ['an error with status 200', () => json({ message: 'Too many requests' })],
    ['an HTTP error', () => json(good, 503)],
    ['another transaction', () => json({ ...good, txid: 'cd'.repeat(32) })],
    ['no raw transaction', () => json({ ...good, hex: undefined })],
    ['a cut off raw transaction', () => json({ ...good, hex: '0100a' })],
    ['no outputs', () => json({ ...good, vout: undefined })],
    ['null', () => json(null)],
    ['no answer', () => Promise.reject(new Error('offline'))],
  ])('fail on %s, and are there the next time', async (_name, bad) => {
    transaction = bad;
    await expect(coins()).rejects.toThrow();
    transaction = () => json(good);
    expect(await coins()).toMatchObject([
      { txid: TXID, raw: good.hex, pkscript: '0014aa', value: 600 },
    ]);
  });

  it('keep a good answer', async () => {
    await coins();
    transaction = () => json({ message: 'down' });
    expect(await coins()).toHaveLength(1);
  });
});
