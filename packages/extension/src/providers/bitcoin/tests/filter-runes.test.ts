// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NetworkNames } from '@enkryptcom/types';
import { getRuneCoins } from '../libs/filter-runes';

const ADDRESS = 'bc1qowner';
const rune = (runeid: string, amount: string) => ({ runeid, amount });
const coin = (txid: string, vout: number, runes: object[]) => ({
  txid,
  vout,
  runes,
});
const ok = (data: unknown) => ({ code: 0, msg: 'ok', data });
const count = (total: number) => ok({ total, list: [] });
const urls: string[] = [];

/** Answers each service's URL; anything else fails the test. */
const answer = (replies: {
  count?: unknown;
  list?: unknown | unknown[];
  coins?: Record<string, unknown>;
}) => {
  const lists = Array.isArray(replies.list) ? [...replies.list] : null;
  vi.stubGlobal('fetch', async (url: string) => {
    urls.push(url);
    let body: unknown;
    if (url.includes('partners.mewapi.io')) body = replies.count;
    else if (url.includes('wallet-api.unisat.io/v5/runes/list'))
      body = lists ? lists.shift() : replies.list;
    else if (url.includes('wallet-api.unisat.io/v5/runes/utxos'))
      body = replies.coins?.[new URL(url).searchParams.get('runeid')!];
    else throw new Error(`Unexpected request: ${url}`);
    return new Response(JSON.stringify(body));
  });
};
const lookup = () => getRuneCoins(ADDRESS, NetworkNames.Bitcoin);

beforeEach(() => {
  urls.length = 0;
});
afterEach(() => vi.unstubAllGlobals());

describe('getRuneCoins', () => {
  it('stops at MEW when the address holds no runes: Unisat is never asked', async () => {
    answer({ count: count(0) });
    expect(await lookup()).toEqual({ outpoints: new Set(), incomplete: false });
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('partners.mewapi.io');
    expect(urls[0]).toContain(`address=${ADDRESS}`);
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
    expect(await lookup()).toEqual({
      outpoints: new Set(['aa:0', 'bb:1', 'cc:2']),
      incomplete: false,
    });
  });

  it('adds up amounts too large for a JS number', async () => {
    const big = '123456789101112131415161718192021220';
    answer({
      count: count(1),
      list: ok({ total: 1, list: [rune('3:3', big)] }),
      coins: { '3:3': ok([coin('dd', 0, [rune('3:3', big)])]) },
    });
    expect((await lookup()).outpoints).toEqual(new Set(['dd:0']));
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
    expect((await lookup()).outpoints).toEqual(new Set(['aa:0', 'bb:0']));
  });

  it('skips the lookup on other networks', async () => {
    answer({});
    for (const name of [
      NetworkNames.BitcoinTest,
      NetworkNames.Litecoin,
      NetworkNames.Dogecoin,
    ])
      expect((await getRuneCoins(ADDRESS, name)).outpoints.size).toBe(0);
    expect(urls).toHaveLength(0);
  });

  it('asks again every time: a stale "no runes" could spend a new coin', async () => {
    answer({ count: count(0) });
    await lookup();
    await lookup();
    expect(urls).toHaveLength(2);
  });

  it('retries once after a failed request', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(count(0))));
    vi.stubGlobal('fetch', fetchMock);
    expect((await lookup()).incomplete).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("a full coin list that falls short marks the address, it doesn't fail", async () => {
    const full = Array.from({ length: 500 }, (_, i) =>
      coin(`t${i}`, 0, [rune('1:1', '1')]),
    );
    answer({
      count: count(2),
      list: ok({ total: 2, list: [rune('1:1', '900'), rune('2:2', '1')] }),
      coins: {
        '1:1': ok(full),
        '2:2': ok([coin('other', 3, [rune('2:2', '1')])]),
      },
    });
    const { outpoints, incomplete } = await lookup();
    expect(incomplete).toBe(true);
    expect(outpoints.has('t0:0')).toBe(true);
    expect(outpoints.has('other:3')).toBe(true);
  });

  describe('rejects rather than guessing', () => {
    const fails = async (replies: Parameters<typeof answer>[0]) => {
      answer(replies);
      await expect(lookup()).rejects.toThrow("can't retrieve runes");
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

    it("when a short list's coins don't add up to the balance", async () => {
      await fails({
        count: count(1),
        list: ok({ total: 1, list: [rune('1:1', '10')] }),
        coins: { '1:1': ok([coin('aa', 0, [rune('1:1', '4')])]) },
      });
    });

    it('when the network itself fails', async () => {
      vi.stubGlobal('fetch', async () => {
        throw new TypeError('NetworkError');
      });
      await expect(lookup()).rejects.toThrow('NetworkError');
    });
  });
});
