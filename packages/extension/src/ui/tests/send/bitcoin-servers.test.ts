import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  accountsOf,
  activitiesOf,
  hold,
  openSend,
  Page,
  pause,
  sendCalmly,
  settle,
  world,
} from './harness';
import bitcoin from '@/providers/bitcoin/networks/bitcoin';
import litecoin from '@/providers/bitcoin/networks/litecoin';
import dogecoin from '@/providers/bitcoin/networks/dogecoin';
import type { BitcoinNetwork } from '@/providers/bitcoin/types/bitcoin-network';
import type BitcoinAPI from '@/providers/bitcoin/libs/api';
import { withoutSpent } from '@/providers/bitcoin/libs/spent-coins';
import { ActivityStatus } from '@/types/activity';
import { InternalStorageNamespace } from '@/types/provider';
import BrowserStorage from '@/libs/common/browser-storage';
import { fillWallet, RECIPIENT } from './ordinary-sends';
import { readBitcoin } from './nodes';

// Servers that hang, that say "sent" too early, that cut a list off, or that
// still list coins which are being spent.

beforeEach(fillWallet);

const first = async (network: BitcoinNetwork) =>
  (await accountsOf(network))[0].address;
const apiOf = async (network: BitcoinNetwork) =>
  (await network.api()) as BitcoinAPI;
const asked = (what: RegExp) => world.asked.filter(a => what.test(a)).length;

/** Blockstream's answers, made from what the pretend chain holds. */
const blockstreamWorks = () => {
  const old = world.before;
  world.before = async (what, params) => {
    if (what !== 'btc second') return old?.(what, params);
    const [, address, kind] = params.split('/');
    const coins = world.bitcoin.coins
      .map((coin, i) => ({ coin, id: world.bitcoinId(i) }))
      .filter(({ coin }) => coin.address === address);
    if (kind === 'utxo')
      return coins.map(({ coin, id }) => ({
        txid: id.split(':')[0],
        vout: Number(id.split(':')[1]),
        value: coin.value,
        status: { confirmed: true, block_height: coin.height },
      }));
    const sum = coins.reduce((s, { coin }) => s + coin.value, 0);
    const none = {
      tx_count: 0,
      funded_txo_sum: 0,
      spent_txo_sum: 0,
      spent_txo_count: 0,
    };
    return {
      chain_stats: { ...none, tx_count: coins.length, funded_txo_sum: sum },
      mempool_stats: none,
    };
  };
};

describe('MEW’s Bitcoin server hangs', () => {
  it('the second one gives the balance and the coins, and Send works', async () => {
    blockstreamWorks();
    hold(/^btc (balance|coins)/);
    const page = await openSend(bitcoin);
    await vi.waitFor(
      () => expect(page.text()).toContain('0.00297 BTC'),
      10_000,
    );
    await page.setTo(RECIPIENT.btc);
    await page.setAmount('0.0012');
    await sendCalmly(page);
    expect(world.bitcoin.sent).toHaveLength(1);
    // it isn't waited for again and again
    expect(asked(/^btc balances/)).toBe(1);
  });

  it('the second one hears nothing while it works', async () => {
    const page = await openSend(bitcoin);
    await settle();
    await page.setTo(RECIPIENT.btc);
    await page.setAmount('0.0012');
    await sendCalmly(page);
    expect(world.bitcoin.sent).toHaveLength(1);
    expect(asked(/^btc second/)).toBe(0);
  });
});

it.each([
  ['Litecoin', litecoin],
  ['Dogecoin', dogecoin],
])(
  '%s’s server hangs: that is an error, not an endless wait',
  async (_n, network) => {
    hold(/^coin (history|balance)/);
    await expect(
      (await apiOf(network)).getBalance(await first(network)),
    ).rejects.toThrow('No answer from partners.mewapi.io');
  },
);

describe('MEW says "sent"', () => {
  const send = async () => {
    const page = await openSend(bitcoin);
    await settle();
    await page.setTo(RECIPIENT.btc);
    await page.setAmount('0.0012');
    await sendCalmly(page);
    await settle(200);
    return page;
  };
  const echo = () => {
    world.bitcoin.pool.add = () => world.bitcoin.pool;
  };

  it('but doesn’t show it: the second server gets the same transaction', async () => {
    echo();
    const page = await send();
    expect(asked(/^btc second broadcast/)).toBe(1);
    expect(world.bitcoin.sent).toHaveLength(2);
    expect(new Set(world.bitcoin.sent).size).toBe(1);
    expect(page.text()).not.toContain('Send the same again');
  });

  it('but doesn’t show it, and the second server is down: unknown', async () => {
    echo();
    world.bitcoin.submitFallback = () => new Response('', { status: 503 });
    const page = await send();
    expect(page.text()).toContain('Send the same again');
    const [saved] = await activitiesOf(bitcoin, await first(bitcoin));
    expect(saved.status).toBe(ActivityStatus.pending);
  });

  it('but doesn’t show it, and it is invalid: refused', async () => {
    echo();
    world.bitcoin.submitFallback = () =>
      new Response('mandatory-script-verify-flag-failed', { status: 400 });
    const page = await send();
    expect(page.text()).toContain('Not sent');
  });

  it.each([
    ['stay out while only the second server has it', true],
    ['are free again once nobody has it', false],
  ])('but never shows it: its coins %s', async (_what, isThere) => {
    echo();
    await send();
    const old = world.before;
    world.before = async (what, params) =>
      isThere && what === 'btc second' && /^tx\/|\/tx\//.test(String(params))
        ? { txid: 'x', vin: [], vout: [], status: { confirmed: false } }
        : old?.(what, params);
    await new BrowserStorage(
      InternalStorageNamespace.bitcoinSpentCoins,
    ).update<any>(bitcoin.networkInfo.name, ({ spends }: any) => ({
      spends: spends.map((s: any) => ({ ...s, time: s.time - 11 * 60_000 })),
    }));
    const spent = readBitcoin(world.bitcoin.sent[0]).inputs;
    const coins = await (await apiOf(bitcoin)).getCoins(await first(bitcoin));
    const back = coins.filter(c => spent.includes(`${c.txid}:${c.index}`));
    expect(back).toHaveLength(isThere ? 0 : spent.length);
  });

  it('and shows it a little later: nobody else hears of it', async () => {
    const { pool } = world.bitcoin;
    const add = pool.add.bind(pool);
    pool.add = txid => {
      setTimeout(() => add(txid), 50);
      return pool;
    };
    await send();
    expect(asked(/^btc second/)).toBe(0);
  });
});

describe('many coins on one Bitcoin address', () => {
  const crowd = async (count: number) => {
    const { address, script } = world.bitcoin.coins[0];
    world.bitcoin.coins = Array.from({ length: count }, (_, i) => ({
      address,
      script,
      value: 10_000 + i,
      height: 100,
    }));
    const total = world.bitcoin.coins.reduce((sum, c) => sum + c.value, 0);
    const api = await apiOf(bitcoin);
    const listed = async () => api.getUTXOs(await first(bitcoin));
    return { total, listed };
  };
  const sum = (coins: { value: number }[]) =>
    coins.reduce((s, c) => s + c.value, 0);

  it.each([99, 100, 101, 1000, 1001, 2345])('%i are all there', async count => {
    const { total, listed } = await crowd(count);
    const coins = await listed();
    expect(coins).toHaveLength(count);
    expect(sum(coins)).toBe(total);
  });

  it('also when the server gives fewer at a time than it is asked for', async () => {
    const { listed } = await crowd(350);
    cutAt(100, true);
    expect(await listed()).toHaveLength(350);
  });

  it('a list that is cut off is an error, never the whole balance', async () => {
    const { listed } = await crowd(350);
    cutAt(100, false);
    await expect(listed()).rejects.toThrow();
  });

  /** a server that lists so many at most, with or without an offset */
  const cutAt = (most: number, hasOffset: boolean) => {
    const realFetch = world.fetch;
    world.fetch = async (input, init) => {
      const url = new URL(String(input));
      if (!/hk\/btc\/address\/\w+\/unspent/.test(url.pathname))
        return realFetch(input, init);
      url.searchParams.set('limit', String(most));
      if (!hasOffset) url.searchParams.set('offset', '0');
      return realFetch(url, init);
    };
  };
});

describe.each([
  ['Litecoin', litecoin, RECIPIENT.ltc, '1.1'],
  ['Dogecoin', dogecoin, RECIPIENT.doge, '4'],
])(
  '%s: a second send before the first is confirmed',
  (_n, network, to, amount) => {
    const fill = (page: Page) =>
      page.setTo(to).then(() => page.setAmount(amount));
    const send = async () => {
      const page = await openSend(network);
      await settle();
      await fill(page);
      await sendCalmly(page);
      return page;
    };
    const inputsOf = (raw: string) => readBitcoin(raw).inputs;
    const clear = () => (document.body.textContent = '');

    it('takes other coins', async () => {
      await send();
      clear();
      await send();
      const [one, two] = world.otherCoin.sent.map(inputsOf);
      expect(one.length).toBeGreaterThan(0);
      expect(two.filter(coin => one.includes(coin))).toEqual([]);
    });

    it('takes the same ones once the first was refused', async () => {
      const yes = world.otherCoin.submit;
      world.otherCoin.submit = () => ({
        message: '-26: min relay fee not met',
      });
      await send();
      world.otherCoin.submit = yes;
      clear();
      await send();
      const [one, two] = world.otherCoin.sent.map(inputsOf);
      expect(two).toEqual(one);
    });

    it('gets them back when the network has lost the first', async () => {
      await send();
      const api = await apiOf(network);
      const address = await first(network);
      const before = (await api.getUTXOs(address)).length;
      await new BrowserStorage(
        InternalStorageNamespace.bitcoinSpentCoins,
      ).update<any>(network.networkInfo.name, ({ spends }: any) => ({
        spends: spends.map((s: any) => ({ ...s, time: s.time - 11 * 60_000 })),
      }));
      // the pretend server doesn't know what it was sent
      const after = await api.getUTXOs(address);
      expect(after.length).toBeGreaterThan(before);
    });
  },
);

it('coins stay out while their transaction waits, or can’t be looked up', async () => {
  const { noteSpend } = await import('@/providers/bitcoin/libs/spent-coins');
  const coin = { txid: 'aa', index: 1 };
  const other = { txid: 'bb', index: 0 };
  await noteSpend('Litecoin', 't', [{ hash: 'aa', index: 1 }]);
  const list = (isThere: () => Promise<boolean>) =>
    withoutSpent('Litecoin', [coin, other], isThere);
  const now = Date.now();
  const never = vi.fn(async () => false);
  expect(await list(never)).toEqual([other]);
  expect(never).not.toHaveBeenCalled();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 11 * 60_000);
  expect(await list(async () => true)).toEqual([other]);
  expect(
    await list(async () => {
      throw new Error('down');
    }),
  ).toEqual([other]);
  expect(await list(never)).toEqual([coin, other]);
  clock.mockRestore();
  await pause();
  expect(await list(never)).toEqual([coin, other]);
});
