// @vitest-environment node
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import HaskoinAPI from '../libs/api';
import { getRuneCoins } from '../libs/filter-runes';
import bitcoinNetworks from '../networks';

vi.mock('../libs/filter-ordinals', () => ({
  markInscriptions: async (_a: string, _n: string, utxos: unknown[]) => utxos,
}));
const heldCoins = new Set<string>();
const runesOf = (outpoints: string[], incomplete = false) => ({
  outpoints: new Set(outpoints),
  incomplete,
});
vi.mock('../libs/coin-holds', () => ({
  getHeldCoins: async () => heldCoins,
}));
vi.mock('../libs/spent-coins', () => ({
  withoutSpent: async (_network: string, coins: unknown[]) => coins,
}));
vi.mock('../libs/asset-coins', () => ({
  getLocalAssetCoins: async () => new Set<string>(),
}));
const exposedKeys: Record<string, unknown> = {};
vi.mock('@/libs/exposed-keys', () => ({
  getExposedKeys: async () => exposedKeys,
}));
vi.mock('../libs/filter-runes', () => ({
  getRuneCoins: vi.fn(async () => runesOf([])),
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
        txCount: 3,
        spent: true,
      },
      {
        address: CHANGE,
        path: { change: 1, index: 0 },
        publicKey: '0xbb',
        balance: 1,
        txCount: 1,
        spent: false,
      },
      {
        address: 'bc1qunused',
        path: { change: 0, index: 1 },
        publicKey: '0xcc',
        balance: 0,
        txCount: 0,
        spent: false,
      },
    ],
    nextReceive: { address: 'bc1qunused', path: { change: 0, index: 1 } },
    unusedReceive: [
      { address: 'bc1qunused', path: { change: 0, index: 1 } },
      { address: 'bc1qunused2', path: { change: 0, index: 2 } },
    ],
  }),
}));

const NODE = 'https://node.test/';
const PUBKEY =
  '0xpubkey-long-enough-to-be-a-public-key-00000000000000000000000000';
const utxo = (txid: string, block: object, value = 1000) => ({
  txid,
  index: 0,
  value,
  pkscript: '00',
  block,
});
const CONFIRMED = { height: 5, position: 0 };

const nodeAnswers = (coins: { receive?: object[]; change?: object[] }) =>
  vi.stubGlobal(
    'fetch',
    async (url: string) =>
      new Response(
        JSON.stringify(
          url.includes(RECEIVE) ? (coins.receive ?? []) : (coins.change ?? []),
        ),
      ),
  );
const api = () => new HaskoinAPI(NODE, bitcoinNetworks.bitcoin.networkInfo);

beforeEach(() => {
  heldCoins.clear();
  Object.keys(exposedKeys).forEach(k => delete exposedKeys[k]);
  vi.mocked(getRuneCoins).mockReset();
  vi.mocked(getRuneCoins).mockResolvedValue(runesOf([]));
});
afterEach(() => vi.unstubAllGlobals());

describe('Coins a BIP-84 account may spend', () => {
  it('skips unconfirmed incoming coins, keeps own unconfirmed change', async () => {
    nodeAnswers({
      receive: [
        utxo('incomingPending', { mempool: 123 }),
        utxo('incomingConfirmed', CONFIRMED),
      ],
      change: [utxo('changePending', { mempool: 123 })],
    });
    const coins = await api().getUTXOs(PUBKEY);
    expect(coins.map(c => c.txid).sort()).toEqual([
      'changePending',
      'incomingConfirmed',
    ]);
  });

  it('checks receive and change addresses for runes and leaves those coins out', async () => {
    nodeAnswers({
      receive: [utxo('runeOnReceive', CONFIRMED), utxo('plain', CONFIRMED)],
      change: [utxo('runeOnChange', CONFIRMED)],
    });
    vi.mocked(getRuneCoins).mockImplementation(async address =>
      runesOf([address === RECEIVE ? 'runeOnReceive:0' : 'runeOnChange:0']),
    );
    expect((await api().getUTXOs(PUBKEY)).map(c => c.txid)).toEqual(['plain']);
    expect(
      vi
        .mocked(getRuneCoins)
        .mock.calls.map(c => c[0])
        .sort(),
    ).toEqual([CHANGE, RECEIVE]);
  });

  it('leaves held coins out, but still lists them', async () => {
    nodeAnswers({
      receive: [utxo('held', CONFIRMED), utxo('plain', CONFIRMED)],
    });
    heldCoins.add('held:0');
    expect((await api().getUTXOs(PUBKEY)).map(c => c.txid)).toEqual(['plain']);
    const held = (await api().getCoins(PUBKEY)).find(c => c.txid === 'held');
    expect(held).toMatchObject({ held: true, carriesRunes: false });
  });

  it('lists rune coins as such', async () => {
    nodeAnswers({ receive: [utxo('rune', CONFIRMED)] });
    vi.mocked(getRuneCoins).mockImplementation(async address =>
      runesOf(address === RECEIVE ? ['rune:0'] : []),
    );
    expect(await api().getCoins(PUBKEY)).toMatchObject([
      { txid: 'rune', carriesRunes: true, held: false },
    ]);
    expect(await api().getUTXOs(PUBKEY)).toEqual([]);
  });

  it('an address with too many rune coins to list keeps only its own coins back', async () => {
    nodeAnswers({
      receive: [utxo('listed', CONFIRMED), utxo('unlisted', CONFIRMED)],
      change: [utxo('elsewhere', CONFIRMED)],
    });
    vi.mocked(getRuneCoins).mockImplementation(async address =>
      address === RECEIVE ? runesOf(['listed:0'], true) : runesOf([]),
    );
    expect((await api().getUTXOs(PUBKEY)).map(c => c.txid)).toEqual([
      'elsewhere',
    ]);
    const coins = await api().getCoins(PUBKEY);
    expect(coins.find(c => c.txid === 'unlisted')).toMatchObject({
      carriesRunes: true,
      runesUnchecked: true,
    });
    expect(coins.find(c => c.txid === 'listed')).toMatchObject({
      carriesRunes: true,
      runesUnchecked: false,
    });
  });

  it('flags small coins on a used address as dust, and still spends them', async () => {
    nodeAnswers({
      receive: [
        utxo('smallOnUsed', CONFIRMED, 1000), // receive address: 3 transactions
        utxo('largeOnUsed', CONFIRMED, 1001),
      ],
      change: [utxo('smallOnFresh', CONFIRMED, 546)], // change address: 1
    });
    const coins = await api().getCoins(PUBKEY);
    const flags = Object.fromEntries(coins.map(c => [c.txid, c.possibleDust]));
    expect(flags).toEqual({
      smallOnUsed: true,
      largeOnUsed: false,
      smallOnFresh: false,
    });
    expect((await api().getUTXOs(PUBKEY)).map(c => c.txid)).toContain(
      'smallOnUsed',
    );
  });

  it('marks coins on an address that has spent as having a public key', async () => {
    nodeAnswers({
      receive: [utxo('onSpent', CONFIRMED)],
      change: [utxo('onFresh', CONFIRMED)],
    });
    const coins = await api().getCoins(PUBKEY);
    expect(Object.fromEntries(coins.map(c => [c.txid, c.keyPublic]))).toEqual({
      onSpent: true,
      onFresh: false,
    });
  });

  it('totals the funds on such addresses from the balance scan alone', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(url);
      return new Response('[]');
    });
    expect(await api().getExposedFunds(PUBKEY)).toEqual({
      sats: 1,
      addresses: 1,
      unchecked: 0,
      hasFreshAddresses: true,
    });
    expect(calls).toEqual([]);
  });

  it('counts an address whose key a site got like one that has spent', async () => {
    exposedKeys[CHANGE] = { via: 'site-key', at: 1 };
    nodeAnswers({ change: [utxo('onShown', CONFIRMED)] });
    expect((await api().getCoins(PUBKEY))[0].keyPublic).toBe(true);
    vi.stubGlobal('fetch', async () => new Response('[]'));
    expect(await api().getExposedFunds(PUBKEY)).toMatchObject({
      sats: 2,
      addresses: 2,
    });
  });

  it('never hands out a receive address whose key a site already holds', async () => {
    expect(await api().getReceiveAddress(PUBKEY)).toBe('bc1qunused');
    exposedKeys['bc1qunused'] = { via: 'site-key', at: 1 };
    expect(await api().getReceiveAddress(PUBKEY)).toBe('bc1qunused2');
  });

  it('fails when a rune lookup fails, so Send blocks', async () => {
    nodeAnswers({ receive: [utxo('plain', CONFIRMED)] });
    vi.mocked(getRuneCoins).mockRejectedValue(new Error('no runes data'));
    await expect(api().getUTXOs(PUBKEY)).rejects.toThrow('no runes data');
    await expect(api().getCoins(PUBKEY)).rejects.toThrow('no runes data');
  });

  it("doesn't send an address for a rune lookup when it has nothing to spend", async () => {
    nodeAnswers({
      receive: [utxo('incomingPending', { mempool: 123 })],
      change: [utxo('plain', CONFIRMED)],
    });
    await api().getUTXOs(PUBKEY);
    expect(vi.mocked(getRuneCoins).mock.calls.map(c => c[0])).toEqual([CHANGE]);
  });
});
