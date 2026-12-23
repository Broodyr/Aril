/**
 * Fork (WP7): the combined portfolio. Fetches every account's assets on every
 * pinned network, a few at a time, then their prices, and merges them into
 * per-network groups with one fiat total. Kept free of Vue and of the network classes so the
 * merge, totals and error handling can be tested on their own.
 */
import BigNumber from 'bignumber.js';
import { fromBase } from '@enkryptcom/utils';
import { worth, type PricedAssets } from '@/libs/market-data/prices';
import type { Price } from '@/libs/market-data/types';
import type { AssetsType } from '@/types/provider';

export interface PortfolioAccount {
  address: string;
  name: string;
}

export interface PortfolioSource {
  network: string;
  accounts: PortfolioAccount[];
}

export type FetchStatus = 'loading' | 'ready' | 'error';

export interface AccountResult {
  status: FetchStatus;
  assets: AssetsType[];
  error?: string;
}

/** network name → account address → result */
export type PortfolioState = Record<string, Record<string, AccountResult>>;

export interface PortfolioRow {
  key: string;
  network: string;
  account: PortfolioAccount;
  /** Shown only when the network has more than one account. */
  showAccount: boolean;
  asset: AssetsType;
  /** as a price: null without one, undefined while it isn't known */
  fiat: Price | undefined;
}

/** What rows are worth together, by the ones that have a price. */
export interface Worth {
  /** null when none has one, undefined while that can't be said yet */
  fiat: Price | undefined;
  /** tokens it leaves out: held, but without a price */
  unpriced: number;
  /** some prices are still being looked up */
  pricing: boolean;
}

export interface PortfolioGroup extends Worth {
  network: string;
  status: FetchStatus;
  rows: PortfolioRow[];
  failedAccounts: PortfolioAccount[];
  /** Rows left out because their balance is zero. */
  hiddenZero: number;
}

export interface PortfolioTotal extends Worth {
  loading: number;
  failed: number;
}

export const PORTFOLIO_CONCURRENCY = 4;
export const PORTFOLIO_CACHE_TTL = 60_000;
export const PORTFOLIO_TIMEOUT = 30_000;

/** Identifies a token within one network: the contract when there is one,
 * else the symbol (native coins and Substrate assets). */
export const assetKey = (asset: AssetsType): string =>
  asset.contract ? asset.contract.toLowerCase() : `symbol:${asset.symbol}`;

export const isZeroBalance = (asset: AssetsType): boolean => {
  const balance = new BigNumber(asset.balance);
  return balance.isNaN() || balance.isZero();
};

const sumOf = (rows: PortfolioRow[]): number =>
  rows.reduce((sum, row) => sum + (row.fiat ?? 0), 0);

/** 0 only if nothing is left out of it. */
const toFiat = (
  sum: number,
  { unpriced, isPartial }: { unpriced: number; isPartial: boolean },
): Price | undefined => {
  if (sum > 0) return sum;
  if (isPartial) return undefined;
  return unpriced ? null : 0;
};

/**
 * Groups by network (in `sources` order), then token (largest fiat value
 * first, fetch order on ties), then account (in account order). A network
 * whose lookups failed keeps its status and the accounts that failed, so it
 * reads as an error and never as an empty balance.
 */
export const buildGroups = (
  sources: PortfolioSource[],
  state: PortfolioState,
  showZero: boolean,
): PortfolioGroup[] =>
  sources.map(({ network, accounts }) => {
    const results = state[network] ?? {};
    const tokens = new Map<string, PortfolioRow[]>();
    const failedAccounts: PortfolioAccount[] = [];
    let loading = false;
    let hiddenZero = 0;
    for (const account of accounts) {
      const result = results[account.address];
      // A loading result may carry the previous assets, so a refresh doesn't
      // blank the list.
      if (!result || result.status === 'loading') loading = true;
      if (!result) continue;
      if (result.status === 'error') {
        failedAccounts.push(account);
        continue;
      }
      for (const asset of result.assets) {
        if (!showZero && isZeroBalance(asset)) {
          hiddenZero++;
          continue;
        }
        const key = assetKey(asset);
        const row: PortfolioRow = {
          key: `${network}|${account.address}|${key}`,
          network,
          account,
          showAccount: accounts.length > 1,
          asset,
          fiat: asset.balanceUSD,
        };
        const rows = tokens.get(key);
        if (rows) rows.push(row);
        else tokens.set(key, [row]);
      }
    }
    const byToken = [...tokens.values()].sort((a, b) => sumOf(b) - sumOf(a));
    const rows = byToken.flat();
    const isHeld = ({ asset }: PortfolioRow) => !isZeroBalance(asset);
    const unpriced = byToken.filter(ofToken =>
      ofToken.some(row => isHeld(row) && row.fiat === null),
    ).length;
    const pricing = rows.some(row => isHeld(row) && row.fiat === undefined);
    return {
      network,
      status: loading ? 'loading' : failedAccounts.length ? 'error' : 'ready',
      rows,
      fiat: toFiat(sumOf(rows), {
        unpriced,
        isPartial: pricing || loading || failedAccounts.length > 0,
      }),
      unpriced,
      pricing,
      failedAccounts,
      hiddenZero,
    };
  });

/** Sums what has loaded; `loading` and `failed` count the networks the sum
 * doesn't fully cover yet. */
export const portfolioTotal = (groups: PortfolioGroup[]): PortfolioTotal => {
  const loading = groups.filter(({ status }) => status === 'loading').length;
  const failed = groups.filter(g => g.failedAccounts.length).length;
  const unpriced = groups.reduce((sum, group) => sum + group.unpriced, 0);
  const pricing = groups.some(group => group.pricing);
  const sum = groups.reduce((total, group) => total + (group.fiat ?? 0), 0);
  return {
    fiat: toFiat(sum, {
      unpriced,
      isPartial: pricing || loading + failed > 0,
    }),
    unpriced,
    pricing,
    loading,
    failed,
  };
};

/** Until the new prices are in, assets keep the ones they had. */
export const keepPrices = (
  assets: AssetsType[],
  previous: AssetsType[],
): AssetsType[] => {
  const prices = new Map(previous.map(a => [assetKey(a), a.price]));
  return assets.map(asset => {
    const price = asset.price ?? prices.get(assetKey(asset));
    if (asset.price !== undefined || !price) return asset;
    const value = worth(fromBase(asset.balance, asset.decimals), price);
    return { ...asset, price, balanceUSD: Number(value) };
  });
};

/** Runs `tasks` with at most `limit` in flight; never rejects. */
export const runWithLimit = async (
  tasks: (() => Promise<unknown>)[],
  limit: number,
): Promise<void> => {
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const task = tasks[next++];
      await task().catch(() => undefined);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, tasks.length) }, worker),
  );
};

export const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out')), ms);
    promise.then(
      value => {
        clearTimeout(timer);
        resolve(value);
      },
      error => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });

interface CacheEntry {
  time: number;
  assets: AssetsType[];
  /** its prices needn't be asked for again */
  isPriced: boolean;
}

/** Successful lookups only, kept for `ttl` ms. */
export class PortfolioCache {
  #entries = new Map<string, CacheEntry>();
  constructor(
    private ttl = PORTFOLIO_CACHE_TTL,
    private now: () => number = Date.now,
  ) {}
  get(network: string, address: string): CacheEntry | undefined {
    const entry = this.#entries.get(`${network}|${address}`);
    if (!entry) return undefined;
    if (this.now() - entry.time > this.ttl) {
      this.#entries.delete(`${network}|${address}`);
      return undefined;
    }
    return entry;
  }
  set(network: string, address: string, assets: AssetsType[]): void {
    this.#entries.set(`${network}|${address}`, {
      time: this.now(),
      assets,
      isPriced: false,
    });
  }
  /** After a send: what is kept of the account is no longer true. */
  forget(network: string, address: string): void {
    this.#entries.delete(`${network}|${address}`);
  }
  /** Adds their prices to `assets`, unless there are newer ones by now. */
  setPriced(
    network: string,
    address: string,
    assets: AssetsType[],
    priced: AssetsType[],
  ): void {
    const entry = this.#entries.get(`${network}|${address}`);
    if (entry?.assets === assets)
      Object.assign(entry, { assets: priced, isPriced: true });
  }
}

/** Shared by every visit to the portfolio while the popup stays open. */
export const portfolioCache = new PortfolioCache();

const errorText = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'Lookup failed';
};

/**
 * Looks up every account on every network, `concurrency` at a time, each
 * capped at `timeout` ms so a hung RPC can't hold a slot. `onResult` gets
 * every account's balances as they land, and once more when their prices are
 * in. No balance waits for a price. The returned promise settles when all that
 * is done.
 */
export const fetchPortfolio = async ({
  sources,
  fetchAssets,
  priceAssets,
  onResult,
  cache,
  force = false,
  concurrency = PORTFOLIO_CONCURRENCY,
  timeout = PORTFOLIO_TIMEOUT,
}: {
  sources: PortfolioSource[];
  fetchAssets: (network: string, address: string) => Promise<AssetsType[]>;
  /** never rejects */
  priceAssets: (assets: AssetsType[]) => Promise<PricedAssets>;
  onResult: (network: string, address: string, result: AccountResult) => void;
  cache?: PortfolioCache;
  force?: boolean;
  concurrency?: number;
  timeout?: number;
}): Promise<void> => {
  const tasks: (() => Promise<unknown>)[] = [];
  const pricing: Promise<void>[] = [];
  const addPrices = async (
    network: string,
    address: string,
    assets: AssetsType[],
  ) => {
    const priced = await priceAssets(assets);
    if (!priced.failed)
      cache?.setPriced(network, address, assets, priced.assets);
    onResult(network, address, { status: 'ready', assets: priced.assets });
  };
  for (const { network, accounts } of sources) {
    for (const { address } of accounts) {
      const cached = force ? undefined : cache?.get(network, address);
      if (cached) {
        const { assets, isPriced } = cached;
        onResult(network, address, { status: 'ready', assets });
        if (!isPriced) pricing.push(addPrices(network, address, assets));
        continue;
      }
      onResult(network, address, { status: 'loading', assets: [] });
      tasks.push(() =>
        withTimeout(fetchAssets(network, address), timeout).then(
          assets => {
            cache?.set(network, address, assets);
            onResult(network, address, { status: 'ready', assets });
            pricing.push(addPrices(network, address, assets));
          },
          error =>
            onResult(network, address, {
              status: 'error',
              assets: [],
              error: errorText(error),
            }),
        ),
      );
    }
  }
  await runWithLimit(tasks, concurrency);
  await Promise.all(pricing);
};
