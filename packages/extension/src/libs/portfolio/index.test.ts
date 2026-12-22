import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssetsType } from '@/types/provider';
import {
  PortfolioCache,
  PortfolioState,
  buildGroups,
  fetchPortfolio,
  keepPrices,
  portfolioTotal,
  runWithLimit,
  withTimeout,
} from '.';

const asset = (
  symbol: string,
  balance: string,
  balanceUSD: number | null | undefined,
  contract?: string,
): AssetsType => ({
  name: symbol,
  symbol,
  icon: '',
  balance,
  balancef: balance,
  balanceUSD,
  price: balanceUSD && balanceUSD / Number(balance),
  contract,
  decimals: 18,
});
/** prices are in at once, as they were */
const priceAssets = async (assets: AssetsType[]) => ({ assets, failed: false });

const acc1 = { address: '0xa', name: 'EVM Account 1' };
const acc2 = { address: '0xb', name: 'EVM Account 2' };
const btc1 = { address: 'xpub1', name: 'Bitcoin Account 1' };

const ready = (assets: AssetsType[]) => ({ status: 'ready' as const, assets });

describe('buildGroups', () => {
  it('groups by network, then token by value, then account', () => {
    const sources = [
      { network: 'ETH', accounts: [acc1, acc2] },
      { network: 'BITCOIN', accounts: [btc1] },
    ];
    const state: PortfolioState = {
      ETH: {
        '0xa': ready([
          asset('ETH', '1', 10, '0xeeee'),
          asset('USDC', '5', 5, '0xUSDC'),
        ]),
        '0xb': ready([
          asset('ETH', '2', 20, '0xeeee'),
          asset('USDC', '50', 50, '0xusdc'),
        ]),
      },
      BITCOIN: { xpub1: ready([asset('BTC', '3', 300, '')]) },
    };
    const groups = buildGroups(sources, state, false);
    expect(groups.map(g => g.network)).toEqual(['ETH', 'BITCOIN']);
    // USDC (55) outranks ETH (30); the contract match ignores case.
    expect(
      groups[0].rows.map(r => `${r.asset.symbol}:${r.account.address}`),
    ).toEqual(['USDC:0xa', 'USDC:0xb', 'ETH:0xa', 'ETH:0xb']);
    expect(groups[0].rows.every(r => r.showAccount)).toBe(true);
    expect(groups[1].rows[0].showAccount).toBe(false);
    expect(groups[0].fiat).toBe(85);
    expect(groups[0].status).toBe('ready');
  });

  it('hides zero balances unless asked, and counts them', () => {
    const sources = [{ network: 'ETH', accounts: [acc1] }];
    const state: PortfolioState = {
      ETH: {
        '0xa': ready([
          asset('ETH', '0', 0, '0xeeee'),
          asset('DAI', '0x0', 0, '0xdai'),
          asset('USDC', '1', 1, '0xusdc'),
        ]),
      },
    };
    const hidden = buildGroups(sources, state, false)[0];
    expect(hidden.rows.map(r => r.asset.symbol)).toEqual(['USDC']);
    expect(hidden.hiddenZero).toBe(2);
    const shown = buildGroups(sources, state, true)[0];
    expect(shown.rows.map(r => r.asset.symbol)).toEqual(['USDC', 'ETH', 'DAI']);
    expect(shown.hiddenZero).toBe(0);
  });

  it('keeps a tiny balance with no price', () => {
    const state: PortfolioState = {
      ETH: { '0xa': ready([asset('ETH', '1', 0, '0xeeee')]) },
    };
    const group = buildGroups(
      [{ network: 'ETH', accounts: [acc1] }],
      state,
      false,
    )[0];
    expect(group.rows).toHaveLength(1);
  });

  it('marks a network as an error, not as empty, when a lookup fails', () => {
    const sources = [{ network: 'ETH', accounts: [acc1, acc2] }];
    const state: PortfolioState = {
      ETH: {
        '0xa': { status: 'error', assets: [], error: 'RPC down' },
        '0xb': ready([asset('ETH', '2', 20, '0xeeee')]),
      },
    };
    const group = buildGroups(sources, state, false)[0];
    expect(group.status).toBe('error');
    expect(group.failedAccounts).toEqual([acc1]);
    expect(group.rows.map(r => r.account)).toEqual([acc2]);
  });

  it('stays loading until every account has answered', () => {
    const sources = [{ network: 'ETH', accounts: [acc1, acc2] }];
    const state: PortfolioState = {
      ETH: { '0xa': ready([asset('ETH', '1', 10, '0xeeee')]) },
    };
    const group = buildGroups(sources, state, false)[0];
    expect(group.status).toBe('loading');
    expect(group.rows).toHaveLength(1);
  });

  it('keeps showing the previous assets of an account being refreshed', () => {
    const state: PortfolioState = {
      ETH: {
        '0xa': { status: 'loading', assets: [asset('ETH', '1', 10, '0xe')] },
      },
    };
    const group = buildGroups(
      [{ network: 'ETH', accounts: [acc1] }],
      state,
      false,
    )[0];
    expect(group.status).toBe('loading');
    expect(group.fiat).toBe(10);
  });

  describe('what a sum says', () => {
    const groupOf = (assets: AssetsType[]) =>
      buildGroups(
        [{ network: 'ETH', accounts: [acc1] }],
        { ETH: { '0xa': ready(assets) } },
        true,
      )[0];
    const eth = asset('ETH', '1', 10, '0xeeee');

    it('counts the tokens it leaves out', () => {
      const group = groupOf([
        eth,
        asset('SPAM', '5', null, '0x1'),
        asset('GONE', '0', null, '0x2'),
      ]);
      // one without a balance would add nothing
      expect(group).toMatchObject({ fiat: 10, unpriced: 1, pricing: false });
    });

    it('has no value when nothing has a price', () => {
      expect(groupOf([asset('SPAM', '5', null, '0x1')])).toMatchObject({
        fiat: null,
        unpriced: 1,
      });
    });

    it('is not known while prices are on their way', () => {
      const token = asset('USDC', '5', undefined, '0x1');
      expect(groupOf([token])).toMatchObject({
        fiat: undefined,
        unpriced: 0,
        pricing: true,
      });
      expect(groupOf([eth, token])).toMatchObject({ fiat: 10, pricing: true });
    });

    it('is 0 when there is nothing', () => {
      expect(groupOf([])).toMatchObject({ fiat: 0, unpriced: 0 });
    });
  });
});

describe('portfolioTotal', () => {
  it('sums loaded networks and counts the ones it does not cover', () => {
    const sources = [
      { network: 'ETH', accounts: [acc1] },
      { network: 'BASE', accounts: [acc1] },
      { network: 'BITCOIN', accounts: [btc1] },
      { network: 'DOT', accounts: [acc1] },
    ];
    const state: PortfolioState = {
      ETH: { '0xa': ready([asset('ETH', '1', 10.5, '0xeeee')]) },
      BASE: { '0xa': ready([asset('USDC', '2', 2.25, '0xusdc')]) },
      BITCOIN: { xpub1: { status: 'error', assets: [], error: 'down' } },
      DOT: { '0xa': { status: 'loading', assets: [] } },
    };
    expect(portfolioTotal(buildGroups(sources, state, false))).toEqual({
      fiat: 12.75,
      unpriced: 0,
      pricing: false,
      loading: 1,
      failed: 1,
    });
  });

  it('counts hidden zero balances as nothing', () => {
    const state: PortfolioState = {
      ETH: { '0xa': ready([asset('ETH', '0', 0, '0xeeee')]) },
    };
    const groups = buildGroups(
      [{ network: 'ETH', accounts: [acc1] }],
      state,
      false,
    );
    expect(portfolioTotal(groups)).toEqual({
      fiat: 0,
      unpriced: 0,
      pricing: false,
      loading: 0,
      failed: 0,
    });
  });

  it('is never $0 for want of an answer', () => {
    const total = (state: PortfolioState) =>
      portfolioTotal(
        buildGroups([{ network: 'ETH', accounts: [acc1] }], state, false),
      ).fiat;
    const loading = { status: 'loading' as const, assets: [] };
    const failed = { status: 'error' as const, assets: [], error: 'down' };
    expect(total({ ETH: { '0xa': loading } })).toBeUndefined();
    expect(total({ ETH: { '0xa': failed } })).toBeUndefined();
    expect(
      total({ ETH: { '0xa': ready([asset('SPAM', '5', null)]) } }),
    ).toBeNull();
  });
});

describe('runWithLimit', () => {
  it('never runs more than the limit at once, and survives failures', async () => {
    let running = 0;
    let peak = 0;
    const done: number[] = [];
    const tasks = Array.from({ length: 10 }, (_, i) => async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise(r => setTimeout(r, 5 + (i % 3)));
      running--;
      if (i === 3) throw new Error('boom');
      done.push(i);
    });
    await runWithLimit(tasks, 4);
    expect(peak).toBe(4);
    expect(done.sort((a, b) => a - b)).toEqual([0, 1, 2, 4, 5, 6, 7, 8, 9]);
  });

  it('handles no tasks', async () => {
    await expect(runWithLimit([], 4)).resolves.toBeUndefined();
  });
});

describe('withTimeout', () => {
  it('rejects a promise that takes too long', async () => {
    vi.useFakeTimers();
    const slow = withTimeout(new Promise(() => {}), 1000);
    vi.advanceTimersByTime(1000);
    await expect(slow).rejects.toThrow('Timed out');
    vi.useRealTimers();
  });
});

describe('PortfolioCache', () => {
  it('expires entries after the TTL', () => {
    let now = 0;
    const cache = new PortfolioCache(1000, () => now);
    cache.set('ETH', '0xa', [asset('ETH', '1', 1)]);
    now = 1000;
    expect(cache.get('ETH', '0xa')?.assets).toHaveLength(1);
    now = 1001;
    expect(cache.get('ETH', '0xa')).toBeUndefined();
  });
});

describe('fetchPortfolio', () => {
  const sources = [
    { network: 'ETH', accounts: [acc1, acc2] },
    { network: 'BITCOIN', accounts: [btc1] },
  ];

  it('reports loading, then each result, with failures as errors', async () => {
    const state: PortfolioState = {};
    const fetchAssets = vi.fn(async (network: string, address: string) => {
      if (network === 'BITCOIN') throw new Error('Esplora down');
      return [asset('ETH', address === '0xa' ? '1' : '2', 1, '0xeeee')];
    });
    const run = fetchPortfolio({
      priceAssets,
      sources,
      fetchAssets,
      onResult: (network, address, result) => {
        state[network] = { ...state[network], [address]: result };
      },
    });
    expect(state.ETH['0xa'].status).toBe('loading');
    expect(state.BITCOIN.xpub1.status).toBe('loading');
    await run;
    expect(state.ETH['0xa'].status).toBe('ready');
    expect(state.ETH['0xb'].assets[0].balance).toBe('2');
    expect(state.BITCOIN.xpub1).toEqual({
      status: 'error',
      assets: [],
      error: 'Esplora down',
    });
    const groups = buildGroups(sources, state, false);
    expect(groups[1].status).toBe('error');
  });

  it('turns a hung lookup into an error without blocking the others', async () => {
    const state: PortfolioState = {};
    await fetchPortfolio({
      priceAssets,
      sources,
      concurrency: 1,
      timeout: 20,
      fetchAssets: (network, address) =>
        address === '0xa'
          ? new Promise(() => {})
          : Promise.resolve([asset('X', '1', 1)]),
      onResult: (network, address, result) => {
        state[network] = { ...state[network], [address]: result };
      },
    });
    expect(state.ETH['0xa']).toMatchObject({
      status: 'error',
      error: 'Timed out',
    });
    expect(state.ETH['0xb'].status).toBe('ready');
    expect(state.BITCOIN.xpub1.status).toBe('ready');
  });

  it('serves fresh cache hits without fetching, and refetches when forced', async () => {
    const cache = new PortfolioCache();
    const fetchAssets = vi.fn(async () => [asset('ETH', '1', 1, '0xeeee')]);
    const onResult = vi.fn();
    await fetchPortfolio({
      priceAssets,
      sources,
      fetchAssets,
      onResult,
      cache,
    });
    expect(fetchAssets).toHaveBeenCalledTimes(3);
    await fetchPortfolio({
      priceAssets,
      sources,
      fetchAssets,
      onResult,
      cache,
    });
    expect(fetchAssets).toHaveBeenCalledTimes(3);
    await fetchPortfolio({
      priceAssets,
      sources,
      fetchAssets,
      onResult,
      cache,
      force: true,
    });
    expect(fetchAssets).toHaveBeenCalledTimes(6);
  });

  it('does not cache failures', async () => {
    const cache = new PortfolioCache();
    const fetchAssets = vi
      .fn()
      .mockRejectedValueOnce('TOKENBALANCE-MEW: error')
      .mockResolvedValue([asset('ETH', '1', 1, '0xeeee')]);
    const results: string[] = [];
    const one = [{ network: 'ETH', accounts: [acc1] }];
    const onResult = (_n: string, _a: string, r: { status: string }) =>
      results.push(r.status);
    await fetchPortfolio({
      priceAssets,
      sources: one,
      fetchAssets,
      onResult,
      cache,
    });
    await fetchPortfolio({
      priceAssets,
      sources: one,
      fetchAssets,
      onResult,
      cache,
    });
    // balances, then their prices
    expect(results.slice(0, 3)).toEqual(['loading', 'error', 'loading']);
    expect(results.slice(3)).toEqual(['ready', 'ready']);
  });
});

describe('prices in the portfolio', () => {
  const sources = [{ network: 'ETH', accounts: [acc1] }];
  const balances = () => [asset('ETH', '2', undefined, '0xeeee')];
  const priced = (assets: AssetsType[]) =>
    assets.map(a => ({ ...a, price: 5, balanceUSD: Number(a.balance) * 5 }));
  const results: (number | null | undefined)[] = [];
  const onResult = (
    _n: string,
    _a: string,
    { status, assets }: { status: string; assets: AssetsType[] },
  ) => status === 'ready' && results.push(assets[0].price);
  beforeEach(() => (results.length = 0));

  it('shows balances before their prices, and frees the slot', async () => {
    let answer = () => {};
    const waiting = new Promise<void>(resolve => (answer = resolve));
    const two = [
      ...sources,
      { network: 'BASE', accounts: [acc1] },
      { network: 'OP', accounts: [acc1] },
    ];
    const run = fetchPortfolio({
      sources: two,
      concurrency: 1,
      fetchAssets: async () => balances(),
      priceAssets: async assets => {
        await waiting;
        return { assets: priced(assets), failed: false };
      },
      onResult,
    });
    await vi.waitFor(() =>
      expect(results).toEqual([undefined, undefined, undefined]),
    );
    answer();
    await run;
    expect(results.slice(3)).toEqual([5, 5, 5]);
  });

  it('asks again for prices that could not be loaded, not for balances', async () => {
    const cache = new PortfolioCache();
    const fetchAssets = vi.fn(async () => balances());
    const options = { sources, fetchAssets, onResult, cache };
    await fetchPortfolio({
      ...options,
      priceAssets: async assets => ({
        assets: assets.map(a => ({ ...a, price: null, balanceUSD: null })),
        failed: true,
      }),
    });
    expect(results).toEqual([undefined, null]);
    const prices = vi.fn(async (assets: AssetsType[]) => ({
      assets: priced(assets),
      failed: false,
    }));
    await fetchPortfolio({ ...options, priceAssets: prices });
    await fetchPortfolio({ ...options, priceAssets: prices });
    expect(results.slice(2)).toEqual([undefined, 5, 5]);
    expect(prices).toHaveBeenCalledOnce();
    expect(fetchAssets).toHaveBeenCalledOnce();
  });

  it('keeps the old price for a new balance until the new price is in', () => {
    const before = [asset('ETH', '1', 7, '0xEEEE')];
    before[0].price = 7e18;
    const [eth, usdc] = keepPrices(
      [...balances(), asset('USDC', '1', undefined, '0x1')],
      before,
    );
    expect(eth).toMatchObject({ balance: '2', balanceUSD: 14 });
    expect(usdc.price).toBeUndefined();
    const none = { ...balances()[0], price: null, balanceUSD: null };
    expect(keepPrices([none], before)).toEqual([none]);
  });
});
