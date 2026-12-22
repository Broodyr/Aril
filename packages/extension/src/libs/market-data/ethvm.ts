import { fetchJson } from '../cache-fetch/fetch-json';
import { CoinGeckoToken, CoinGeckoTokenMarket, Price } from './types';

const ETHVM_BASE = 'https://api-v3.ethvm.dev';
const MARKET_TIMEOUT = 10_000;
/** 4.6 MB */
const LIST_TIMEOUT = 20_000;

/** An error, unless the answer holds the list that was asked for. */
const askForList = async (
  name: string,
  query: string,
  timeout: number,
): Promise<any[]> => {
  const { ok, status, json } = await fetchJson(
    ETHVM_BASE,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operationName: null, variables: {}, query }),
    },
    timeout,
  );
  if (!ok) throw new Error(`The price service answered HTTP ${status}`);
  const list = json?.data?.[name];
  if (!Array.isArray(list))
    throw new Error(
      `The price service answered: ${json?.errors?.[0]?.message ?? 'no data'}`,
    );
  return list;
};

const isText = (value: unknown): value is string =>
  typeof value === 'string' && value !== '';
const asNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
/** Nothing on a market costs 0: that is another way of having no price. */
const asPrice = (value: unknown): Price => {
  const price = asNumber(value);
  return price !== null && price > 0 ? price : null;
};
const asText = (value: unknown): string => (isText(value) ? value : '');

const toMarket = (raw: any): CoinGeckoTokenMarket | null => {
  if (!isText(raw?.id)) return null;
  const points = raw.sparkline_in_24h?.price;
  const price = Array.isArray(points)
    ? points.filter(point => asNumber(point) !== null)
    : [];
  return {
    id: raw.id,
    symbol: asText(raw.symbol),
    name: asText(raw.name),
    image: asText(raw.image),
    current_price: asPrice(raw.current_price),
    price_change_percentage_24h: asNumber(raw.price_change_percentage_24h),
    price_change_percentage_24h_in_currency: asNumber(
      raw.price_change_percentage_24h_in_currency,
    ),
    sparkline_in_24h: price.length > 1 ? { price } : null,
  };
};

/** Every coin the price service knows, with its contracts. */
export const fetchAllTokens = async (): Promise<CoinGeckoToken[]> => {
  const list = await askForList(
    'getCoinGeckoTokenInfoAll',
    '{ getCoinGeckoTokenInfoAll { id symbol name platforms { platform address } } }',
    LIST_TIMEOUT,
  );
  const tokens = list
    .filter(token => isText(token?.id) && Array.isArray(token.platforms))
    .map(({ id, symbol, name, platforms }) => ({
      id,
      symbol: asText(symbol),
      name: asText(name),
      platforms: Object.fromEntries(
        platforms
          .filter((p: any) => isText(p?.platform) && isText(p.address))
          .map((p: any) => [p.platform, p.address]),
      ),
    }));
  if (!tokens.length) throw new Error('The price service listed no coins');
  return tokens;
};

/** The markets it has of these coins, in no particular order. */
export const fetchMarkets = async (
  ids: string[],
): Promise<CoinGeckoTokenMarket[]> => {
  const list = await askForList(
    'getCoinGeckoTokenMarketDataByIds',
    `{ getCoinGeckoTokenMarketDataByIds(coinGeckoTokenIds: ${JSON.stringify(ids)}) { id symbol name image price_change_percentage_24h sparkline_in_24h { price } price_change_percentage_24h_in_currency current_price } }`,
    MARKET_TIMEOUT,
  );
  // null is a coin it has nothing on; anything else has to be a market
  const markets = list.filter(raw => raw !== null).map(toMarket);
  if (!markets.every(market => market !== null))
    throw new Error('The price service answered something else');
  return markets;
};
