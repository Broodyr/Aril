import { describe, expect, it, vi } from 'vitest';
import type { AssetsType } from '@/types/provider';
import {
  PortfolioCache,
  PortfolioState,
  buildGroups,
  fetchPortfolio,
  portfolioTotal,
  runWithLimit,
  withTimeout,
} from '.';

const asset = (
  symbol: string,
  balance: string,
  balanceUSD: number,
  contract?: string,
): AssetsType => ({
  name: symbol,
  symbol,
  icon: '',
  balance,
  balancef: balance,
  balanceUSD,
  balanceUSDf: String(balanceUSD),
  value: '0',
  valuef: '0',
  contract,
  decimals: 18,
  sparkline: '',
  priceChangePercentage: 0,
});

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

  it('treats a missing or non-finite fiat value as 0', () => {
    const state: PortfolioState = {
      ETH: { '0xa': ready([asset('ETH', '1', NaN, '0xeeee')]) },
    };
    const group = buildGroups(
      [{ network: 'ETH', accounts: [acc1] }],
      state,
      false,
    )[0];
    expect(group.fiat).toBe(0);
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
    expect(portfolioTotal(groups)).toEqual({ fiat: 0, loading: 0, failed: 0 });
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
    expect(cache.get('ETH', '0xa')).toHaveLength(1);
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
    await fetchPortfolio({ sources, fetchAssets, onResult, cache });
    expect(fetchAssets).toHaveBeenCalledTimes(3);
    await fetchPortfolio({ sources, fetchAssets, onResult, cache });
    expect(fetchAssets).toHaveBeenCalledTimes(3);
    await fetchPortfolio({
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
    await fetchPortfolio({ sources: one, fetchAssets, onResult, cache });
    await fetchPortfolio({ sources: one, fetchAssets, onResult, cache });
    expect(results).toEqual(['loading', 'error', 'loading', 'ready']);
  });
});
