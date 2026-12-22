import BigNumber from 'bignumber.js';
import { fromBase } from '@enkryptcom/utils';
import type { AssetsType } from '@/types/provider';
import Sparkline from '../sparkline';
import { findMarkets } from '.';
import { CoinGeckoTokenMarket, MarketRef, Price } from './types';

const PATIENCE = 3000;

/** What an amount is worth in USD. As its price: null when there is none,
 * undefined when it isn't known yet. */
export const worth = (
  amount: BigNumber.Value,
  price: Price | undefined,
): string | null | undefined =>
  price === null || price === undefined
    ? price
    : new BigNumber(amount).times(price).toFixed();

/** For what can't wait for a price: null if it isn't there within 3 s. */
export const soon = <T>(lookup: Promise<T>): Promise<T | null> => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    lookup.catch(() => null),
    new Promise<null>(resolve => {
      timer = setTimeout(() => resolve(null), PATIENCE);
    }),
  ]).finally(() => clearTimeout(timer));
};

const withPrice = (
  asset: AssetsType,
  market: CoinGeckoTokenMarket | null,
): AssetsType => {
  const price = market?.current_price ?? null;
  const value = worth(fromBase(asset.balance, asset.decimals), price);
  const points = market?.sparkline_in_24h?.price;
  return {
    ...asset,
    icon: (asset.hasMarketIcon && market?.image) || asset.icon,
    price,
    balanceUSD: value ? Number(value) : null,
    priceChangePercentage:
      market?.price_change_percentage_24h_in_currency ?? undefined,
    sparkline: points && new Sparkline(points, 25).dataValues,
  };
};

export interface PricedAssets {
  assets: AssetsType[];
  /** a price may be missing only because the price service didn't answer */
  failed: boolean;
}

/** An account's assets with their prices. The coin stays first; after it comes
 * what is worth most, and last what has no price. Never fails. */
export const priceAssets = async (
  assets: AssetsType[],
): Promise<PricedAssets> => {
  const { markets, failed } = await findMarkets(assets.map(a => a.market));
  const [coin, ...tokens] = assets.map((asset, i) =>
    withPrice(asset, markets[i]),
  );
  tokens.sort((a, b) => (b.balanceUSD ?? -1) - (a.balanceUSD ?? -1));
  return { assets: coin ? [coin, ...tokens] : [], failed };
};

/** Fills in the prices of a send screen's tokens. Never fails. */
export const fillPrices = async (
  tokens: { market?: MarketRef; price?: Price }[],
): Promise<void> => {
  const { markets } = await findMarkets(tokens.map(({ market }) => market));
  tokens.forEach((token, i) => {
    token.price = markets[i]?.current_price ?? null;
  });
};
