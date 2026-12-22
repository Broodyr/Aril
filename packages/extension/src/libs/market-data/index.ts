import { InternalStorageNamespace } from '@/types/provider';
import { CoingeckoPlatform } from '@enkryptcom/types';
import BrowserStorage from '../common/browser-storage';
import { fetchJson } from '../cache-fetch/fetch-json';
import {
  StorageKeys,
  CoinGeckoToken,
  CoinGeckoTokenMarket,
  FiatMarket,
  MarketRef,
  Price,
} from './types';
import { fetchAllTokens, fetchMarkets } from './ethvm';

/**
 * Prices. Everything here is nice to have: no lookup fails, it only finds
 * nothing. What a failed one would have replaced stays: the list of coins and
 * the exchange rates for as long as it takes, a price for an hour.
 */
const FIAT_EXCHANGE_RATE_ENDPOINT =
  'https://mainnet.mewwallet.dev/v2/prices/exchange-rates?includeImages=true';
const FIAT_TIMEOUT = 10_000;
const REFRESH_DELAY = 1000 * 60 * 10;
const MAX_PRICE_AGE = 1000 * 60 * 60;

interface StoredMarket {
  time: number;
  market: CoinGeckoTokenMarket;
}
/** contract → coin ID, for one platform */
type ContractIds = Map<string, string>;

export interface FoundMarkets {
  /** one for each that was asked for, null when there is none */
  markets: (CoinGeckoTokenMarket | null)[];
  /** some may be null only because the price service didn't answer */
  failed: boolean;
}

const storage = () => new BrowserStorage(InternalStorageNamespace.marketData);

/** Solana's addresses are case-sensitive, hex ones are not. */
const contractKey = (platform: string, contract: string) =>
  platform === CoingeckoPlatform.Solana ? contract : contract.toLowerCase();

let coinList: { time: number; byPlatform: Map<string, ContractIds> } | null =
  null;
let coinListLoading: Promise<Map<string, ContractIds>> | null = null;

const indexContracts = (tokens: CoinGeckoToken[]) => {
  const byPlatform = new Map<string, ContractIds>();
  for (const { id, platforms } of tokens)
    for (const [platform, contract] of Object.entries(platforms ?? {})) {
      if (typeof contract !== 'string') continue;
      if (!byPlatform.has(platform)) byPlatform.set(platform, new Map());
      byPlatform.get(platform)!.set(contractKey(platform, contract), id);
    }
  return byPlatform;
};

const loadCoinList = async () => {
  const store = storage();
  const time: number =
    (await store.get(StorageKeys.lastTimestamp))?.timestamp ?? 0;
  const readStored = async () => {
    const tokens: Record<string, CoinGeckoToken> | null = await store.get(
      StorageKeys.allTokens,
    );
    return tokens && indexContracts(Object.values(tokens));
  };
  if (time > Date.now() - REFRESH_DELAY) {
    const byPlatform = await readStored();
    if (byPlatform) {
      coinList = { time, byPlatform };
      return byPlatform;
    }
  }
  try {
    const tokens = await fetchAllTokens();
    const now = Date.now();
    const byPlatform = indexContracts(tokens);
    coinList = { time: now, byPlatform };
    await store
      .set(
        StorageKeys.allTokens,
        Object.fromEntries(tokens.map(token => [token.id, token])),
      )
      .then(() => store.set(StorageKeys.lastTimestamp, { timestamp: now }))
      .catch(e => console.error('Could not keep the list of coins', e));
    return byPlatform;
  } catch (e) {
    const old = coinList?.byPlatform ?? (await readStored());
    if (!old) throw e;
    console.warn('Using an older list of coins', e);
    return old;
  }
};

const getContractIds = async (platform: string): Promise<ContractIds> => {
  if (!coinList || coinList.time <= Date.now() - REFRESH_DELAY) {
    coinListLoading ??= loadCoinList().finally(() => (coinListLoading = null));
    return (await coinListLoading).get(platform) ?? new Map();
  }
  return coinList.byPlatform.get(platform) ?? new Map();
};

const marketKey = (id: string) => `${StorageKeys.market}/${id}`;
const readMarket = async (
  id: string,
  maxAge: number,
): Promise<CoinGeckoTokenMarket | null> => {
  const stored: StoredMarket | null = await storage().get(marketKey(id));
  return stored && stored.time > Date.now() - maxAge ? stored.market : null;
};

/** lookups under way, so that accounts loading together ask once */
const marketsLoading = new Map<
  string,
  Promise<{ market: CoinGeckoTokenMarket | null; failed: boolean }>
>();

const lookUpMarkets = async (ids: string[]) => {
  try {
    const markets = await fetchMarkets(ids);
    await Promise.all(
      markets
        .filter(({ current_price }) => current_price !== null)
        .map(market =>
          storage().set(marketKey(market.id), {
            time: Date.now(),
            market,
          } satisfies StoredMarket),
        ),
    ).catch(e => console.error('Could not keep prices', e));
    return { markets, failed: false };
  } catch (e) {
    console.warn('Could not look up prices', e);
    return { markets: [], failed: true };
  }
};

const findMarketsById = async (ids: string[]) => {
  const known = await Promise.all(
    ids.map(async id => [id, await readMarket(id, REFRESH_DELAY)] as const),
  );
  const missing = known
    .filter(([id, market]) => !market && !marketsLoading.has(id))
    .map(([id]) => id);
  if (missing.length) {
    const answer = lookUpMarkets(missing);
    missing.forEach(id =>
      marketsLoading.set(
        id,
        answer
          .then(async ({ markets, failed }) => {
            const market = markets.find(found => found.id === id) ?? null;
            if (market?.current_price) return { market, failed };
            const older = await readMarket(id, MAX_PRICE_AGE);
            return { market: older ?? market, failed: failed && !older };
          })
          .finally(() => marketsLoading.delete(id)),
      ),
    );
  }
  return new Map(
    await Promise.all(
      known.map(
        async ([id, market]) =>
          [
            id,
            market ? { market, failed: false } : await marketsLoading.get(id)!,
          ] as const,
      ),
    ),
  );
};

/** Never fails. */
export const findMarkets = async (
  refs: (MarketRef | undefined)[],
): Promise<FoundMarkets> => {
  let failed = false;
  const ids = await Promise.all(
    refs.map(async ref => {
      if (!ref) return undefined;
      if ('id' in ref) return ref.id || undefined;
      try {
        return (await getContractIds(ref.platform)).get(
          contractKey(ref.platform, ref.contract),
        );
      } catch (e) {
        console.warn('Could not load the list of coins', e);
        failed = true;
        return undefined;
      }
    }),
  );
  const wanted = [...new Set(ids.filter(id => id !== undefined))];
  try {
    const found = wanted.length ? await findMarketsById(wanted) : new Map();
    return {
      markets: ids.map(id => (id && found.get(id)?.market) || null),
      failed: failed || [...found.values()].some(result => result.failed),
    };
  } catch (e) {
    console.error(e);
    return { markets: ids.map(() => null), failed: true };
  }
};

const toRates = (json: any): FiatMarket[] =>
  Array.isArray(json)
    ? json
        .map(rate => ({ ...rate, exchange_rate: Number(rate?.exchange_rate) }))
        .filter(
          ({ fiat_currency, exchange_rate }) =>
            typeof fiat_currency === 'string' &&
            Number.isFinite(exchange_rate) &&
            exchange_rate > 0,
        )
    : [];

class MarketData {
  /** In the order they were asked for. */
  async getMarketData(
    coingeckoIDs: string[],
  ): Promise<(CoinGeckoTokenMarket | null)[]> {
    return (await findMarkets(coingeckoIDs.map(id => ({ id })))).markets;
  }
  /** Has an entry for every contract, null when it has no market. */
  async getMarketInfoByContracts(
    contracts: string[],
    platform: CoingeckoPlatform | undefined,
  ): Promise<Record<string, CoinGeckoTokenMarket | null>> {
    const { markets } = await findMarkets(
      contracts.map(contract => platform && { platform, contract }),
    );
    return Object.fromEntries(
      contracts.map((contract, idx) => [contract, markets[idx]]),
    );
  }
  async getTokenPrice(coingeckoID: string): Promise<Price> {
    const [market] = await this.getMarketData([coingeckoID]);
    return market?.current_price ?? null;
  }
  /** What a dollar is in other currencies. Empty when that was never known. */
  async getExchangeRates(): Promise<FiatMarket[]> {
    try {
      const { ok, status, json } = await fetchJson(
        FIAT_EXCHANGE_RATE_ENDPOINT,
        {},
        FIAT_TIMEOUT,
      );
      const rates = ok ? toRates(json) : [];
      if (!rates.length)
        throw new Error(`No exchange rates in the answer (HTTP ${status})`);
      await storage()
        .set(
          StorageKeys.fiatInfo,
          Object.fromEntries(rates.map(rate => [rate.fiat_currency, rate])),
        )
        .catch(e => console.error('Could not keep the exchange rates', e));
      return rates;
    } catch (e) {
      console.warn('Could not load exchange rates', e);
      const stored = await storage()
        .get(StorageKeys.fiatInfo)
        .catch(() => null);
      return toRates(Object.values(stored ?? {}));
    }
  }
}
export default MarketData;
