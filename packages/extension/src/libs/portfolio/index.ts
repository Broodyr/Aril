/**
 * Fork (WP7): the combined portfolio. Fetches every account's assets on every
 * pinned network, a few at a time, and merges them into per-network groups
 * with one fiat total. Kept free of Vue and of the network classes so the
 * merge, totals and error handling can be tested on their own.
 */
import BigNumber from 'bignumber.js';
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
  fiat: number;
}

export interface PortfolioGroup {
  network: string;
  status: FetchStatus;
  rows: PortfolioRow[];
  fiat: number;
  failedAccounts: PortfolioAccount[];
  /** Rows left out because their balance is zero. */
  hiddenZero: number;
}

export interface PortfolioTotal {
  fiat: number;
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

const fiatOf = (asset: AssetsType): number =>
  Number.isFinite(asset.balanceUSD) ? asset.balanceUSD : 0;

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
          fiat: fiatOf(asset),
        };
        const rows = tokens.get(key);
        if (rows) rows.push(row);
        else tokens.set(key, [row]);
      }
    }
    const tokenFiat = (rows: PortfolioRow[]) =>
      rows.reduce((sum, row) => sum + row.fiat, 0);
    const rows = [...tokens.values()]
      .sort((a, b) => tokenFiat(b) - tokenFiat(a))
      .flat();
    return {
      network,
      status: loading ? 'loading' : failedAccounts.length ? 'error' : 'ready',
      rows,
      fiat: tokenFiat(rows),
      failedAccounts,
      hiddenZero,
    };
  });

/** Sums what has loaded; `loading` and `failed` count the networks the sum
 * doesn't fully cover yet. */
export const portfolioTotal = (groups: PortfolioGroup[]): PortfolioTotal =>
  groups.reduce<PortfolioTotal>(
    (total, group) => ({
      fiat: total.fiat + group.fiat,
      loading: total.loading + (group.status === 'loading' ? 1 : 0),
      failed: total.failed + (group.failedAccounts.length ? 1 : 0),
    }),
    { fiat: 0, loading: 0, failed: 0 },
  );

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

/** Successful lookups only, kept for `ttl` ms. */
export class PortfolioCache {
  #entries = new Map<string, { time: number; assets: AssetsType[] }>();
  constructor(
    private ttl = PORTFOLIO_CACHE_TTL,
    private now: () => number = Date.now,
  ) {}
  get(network: string, address: string): AssetsType[] | undefined {
    const entry = this.#entries.get(`${network}|${address}`);
    if (!entry) return undefined;
    if (this.now() - entry.time > this.ttl) {
      this.#entries.delete(`${network}|${address}`);
      return undefined;
    }
    return entry.assets;
  }
  set(network: string, address: string, assets: AssetsType[]): void {
    this.#entries.set(`${network}|${address}`, { time: this.now(), assets });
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
 * every account's outcome as it lands; the returned promise settles when all
 * have.
 */
export const fetchPortfolio = async ({
  sources,
  fetchAssets,
  onResult,
  cache,
  force = false,
  concurrency = PORTFOLIO_CONCURRENCY,
  timeout = PORTFOLIO_TIMEOUT,
}: {
  sources: PortfolioSource[];
  fetchAssets: (network: string, address: string) => Promise<AssetsType[]>;
  onResult: (network: string, address: string, result: AccountResult) => void;
  cache?: PortfolioCache;
  force?: boolean;
  concurrency?: number;
  timeout?: number;
}): Promise<void> => {
  const tasks: (() => Promise<unknown>)[] = [];
  for (const { network, accounts } of sources) {
    for (const { address } of accounts) {
      const cached = force ? undefined : cache?.get(network, address);
      if (cached) {
        onResult(network, address, { status: 'ready', assets: cached });
        continue;
      }
      onResult(network, address, { status: 'loading', assets: [] });
      tasks.push(() =>
        withTimeout(fetchAssets(network, address), timeout).then(
          assets => {
            cache?.set(network, address, assets);
            onResult(network, address, { status: 'ready', assets });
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
};
