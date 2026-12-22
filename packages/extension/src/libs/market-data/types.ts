import { CoingeckoPlatform } from '@enkryptcom/types';

export enum StorageKeys {
  lastTimestamp = 'last-time-stamp',
  allTokens = 'all-tokens',
  fiatInfo = 'fiat-info',
  market = 'market',
}

export interface CoinGeckoToken {
  id: string;
  symbol: string;
  name: string;
  /** contract by platform */
  platforms: Record<string, string>;
}
export interface CoinGeckoTokenMarket {
  id: string;
  symbol: string;
  name: string;
  image: string;
  /** more than 0, or null when there is none */
  current_price: number | null;
  price_change_percentage_24h: number | null;
  price_change_percentage_24h_in_currency: number | null;
  /** null without at least two points */
  sparkline_in_24h: { price: number[] } | null;
}
export interface FiatMarket {
  fiat_currency: string;
  exchange_rate: number;
  img: string;
}

/** Where the price of something can be looked up. */
export type MarketRef =
  { id: string } | { platform: CoingeckoPlatform; contract: string };

/** What one unit costs in USD: a number, or null when there is no price. Never
 * 0 for want of one. Where it is optional, a missing one isn't known yet. */
export type Price = number | null;
