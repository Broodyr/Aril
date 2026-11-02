import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NetworkNames } from '@enkryptcom/types';

const cacheFetch = vi.fn();
vi.mock('@/libs/cache-fetch', () => ({ default: cacheFetch }));

const { getRuneCoins } = await import('../libs/filter-runes');

const ADDRESS = 'bc1qowner';
const rune = (runeid: string, amount: string) => ({ runeid, amount });
const coin = (txid: string, vout: number, runes: object[]) => ({
  txid,
  vout,
  runes,
});

/** Answers each service's URL; anything else fails the test. */
const answer = (replies: {
  count?: unknown;
  list?: unknown | unknown[];
  coins?: Record<string, unknown>;
}) => {
  const lists = Array.isArray(replies.list) ? [...replies.list] : null;
  cacheFetch.mockImplementation(async ({ url }: { url: string }) => {
    if (url.includes('partners.mewapi.io')) return replies.count;
    if (url.includes('wallet-api.unisat.io/v5/runes/list'))
      return lists ? lists.shift() : replies.list;
    const id = decodeURIComponent(new URL(url).searchParams.get('runeid')!);
    if (url.includes('wallet-api.unisat.io/v5/runes/utxos'))
      return replies.coins?.[id];
    throw new Error(`Unexpected request: ${url}`);
  });
};
const ok = (data: unknown) => ({ code: 0, msg: 'ok', data });
const count = (total: number) => ok({ total, list: [] });

describe('getRuneCoins', () => {
  // braces: vitest would call a returned function, here the mock, as cleanup
  beforeEach(() => {
    cacheFetch.mockReset();
  });

  it('stops at MEW when the address holds no runes: Unisat is never asked', async () => {
    answer({ count: count(0) });
    expect(await getRuneCoins(ADDRESS, NetworkNames.Bitcoin)).toEqual(
      new Set(),
    );
    expect(cacheFetch).toHaveBeenCalledTimes(1);
    expect(cacheFetch.mock.calls[0][0].url).toContain('partners.mewapi.io');
    expect(cacheFetch.mock.calls[0][0].url).toContain(`address=${ADDRESS}`);
  });

  it('returns every coin of every rune the address holds', async () => {
    answer({
      count: count(2),
      list: ok({ total: 2, list: [rune('1:1', '30'), rune('2:2', '5')] }),
      coins: {
        '1:1': ok([
          coin('aa', 0, [rune('1:1', '10')]),
          // holds both runes: reported under each, one coin in the result
          coin('bb', 1, [rune('1:1', '20'), rune('2:2', '2')]),
        ]),
        '2:2': ok([
          coin('bb', 1, [rune('1:1', '20'), rune('2:2', '2')]),
          coin('cc', 2, [rune('2:2', '3')]),
        ]),
      },
    });
    expect(await getRuneCoins(ADDRESS, NetworkNames.Bitcoin)).toEqual(
      new Set(['aa:0', 'bb:1', 'cc:2']),
    );
  });

  it('adds up amounts too large for a JS number', async () => {
    const big = '123456789101112131415161718192021220';
    answer({
      count: count(1),
      list: ok({ total: 1, list: [rune('3:3', big)] }),
      coins: { '3:3': ok([coin('dd', 0, [rune('3:3', big)])]) },
    });
    expect(await getRuneCoins(ADDRESS, NetworkNames.Bitcoin)).toEqual(
      new Set(['dd:0']),
    );
  });

  it('follows the rune list across pages', async () => {
    answer({
      count: count(2),
      list: [
        ok({ total: 2, list: [rune('1:1', '1')] }),
        ok({ total: 2, list: [rune('2:2', '1')] }),
      ],
      coins: {
        '1:1': ok([coin('aa', 0, [rune('1:1', '1')])]),
        '2:2': ok([coin('bb', 0, [rune('2:2', '1')])]),
      },
    });
    expect(await getRuneCoins(ADDRESS, NetworkNames.Bitcoin)).toEqual(
      new Set(['aa:0', 'bb:0']),
    );
  });

  it('skips the lookup on other networks', async () => {
    for (const name of [
      NetworkNames.BitcoinTest,
      NetworkNames.Litecoin,
      NetworkNames.Dogecoin,
    ])
      expect(await getRuneCoins(ADDRESS, name)).toEqual(new Set());
    expect(cacheFetch).not.toHaveBeenCalled();
  });

  describe('rejects rather than guessing', () => {
    const fails = async (replies: Parameters<typeof answer>[0]) => {
      answer(replies);
      await expect(
        getRuneCoins(ADDRESS, NetworkNames.Bitcoin),
      ).rejects.toThrow("can't retrieve runes");
    };

    it('when MEW answers with an error or an outage body', async () => {
      await fails({ count: { code: -1, msg: 'nope' } });
      await fails({ count: { error: { code: -32602 } } });
      await fails({ count: { message: 'Service Unavailable' } });
    });

    it('when MEW stops giving a count', async () => {
      await fails({ count: ok({ list: [] }) });
    });

    it('when Unisat fails', async () => {
      await fails({ count: count(1), list: { code: -1 } });
    });

    it("when MEW counts runes that Unisat doesn't list", async () => {
      await fails({ count: count(1), list: ok({ total: 0, list: [] }) });
    });

    it('on an empty page before the list is complete', async () => {
      await fails({ count: count(2), list: ok({ total: 2, list: [] }) });
    });

    it('when the coin lookup fails', async () => {
      await fails({
        count: count(1),
        list: ok({ total: 1, list: [rune('1:1', '10')] }),
        coins: { '1:1': { code: -1 } },
      });
    });

    it("when the coins don't add up to the balance: the list stops at 500", async () => {
      await fails({
        count: count(1),
        list: ok({ total: 1, list: [rune('1:1', '10')] }),
        coins: { '1:1': ok([coin('aa', 0, [rune('1:1', '4')])]) },
      });
    });

    it('when the network itself fails', async () => {
      cacheFetch.mockRejectedValue(new TypeError('NetworkError'));
      await expect(
        getRuneCoins(ADDRESS, NetworkNames.Bitcoin),
      ).rejects.toThrow('NetworkError');
    });
  });
});
