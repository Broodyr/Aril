import type { Price } from '@/libs/market-data/types';

export interface ToTokenData {
  icon: string;
  symbol: string;
  amount: string;
  /** null without a price */
  valueUSD: string | null;
  decimals: number;
  price: Price;
  name: string;
}
