// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest';
import HaskoinAPI from '../libs/api';
import bitcoinNetworks from '../networks';

vi.mock('../libs/filter-ordinals', () => ({
  filterOutOrdinals: async (_a: string, _n: string, utxos: unknown[]) => utxos,
}));
const RECEIVE = 'bc1qreceive';
const CHANGE = 'bc1qchange';
vi.mock('../libs/hd-account', () => ({
  getHDAccount: async () => ({ extendedPublicKey: 'xpub' }),
  getHDAccountScan: async () => ({
    addresses: [
      {
        address: RECEIVE,
        path: { change: 0, index: 0 },
        publicKey: '0xaa',
        balance: 1,
      },
      {
        address: CHANGE,
        path: { change: 1, index: 0 },
        publicKey: '0xbb',
        balance: 1,
      },
    ],
  }),
}));

const NODE = 'https://node.test/';
const utxo = (txid: string, block: object) => ({
  txid,
  index: 0,
  value: 1000,
  pkscript: '00',
  block,
});

afterEach(() => vi.unstubAllGlobals());

describe('Coins a BIP-84 account may spend', () => {
  it('skips unconfirmed incoming coins, keeps own unconfirmed change', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      const list = url.includes(RECEIVE)
        ? [
            utxo('incomingPending', { mempool: 123 }),
            utxo('incomingConfirmed', { height: 5, position: 0 }),
          ]
        : [utxo('changePending', { mempool: 123 })];
      return new Response(JSON.stringify(list));
    });
    const api = new HaskoinAPI(NODE, bitcoinNetworks.bitcoin.networkInfo);
    const coins = await api.getUTXOs('0xpubkey-long-enough-to-be-a-public-key-00000000000000000000000000');
    expect(coins.map(c => c.txid).sort()).toEqual([
      'changePending',
      'incomingConfirmed',
    ]);
  });
});
