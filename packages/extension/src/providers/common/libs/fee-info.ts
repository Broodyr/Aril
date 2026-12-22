import { worth } from '@/libs/market-data/prices';
import type { Price } from '@/libs/market-data/types';
import { GasFeeInfo } from '../types';

/** A fee for display, by the coin's price. */
export const toFeeInfo = (
  nativeValue: string,
  nativeSymbol: string,
  price: Price | undefined,
): GasFeeInfo => ({
  nativeValue,
  fiatValue: worth(nativeValue, price),
  nativeSymbol,
  fiatSymbol: 'USD',
});
