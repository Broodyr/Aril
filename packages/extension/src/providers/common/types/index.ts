import type { toBN } from 'web3-utils';
import type { worth } from '@/libs/market-data/prices';

export interface GasFeeInfo {
  nativeValue: string;
  /** null without a price, undefined while it isn't known yet */
  fiatValue: ReturnType<typeof worth>;
  nativeSymbol: string;
  fiatSymbol: string;
}
export enum GasPriceTypes {
  ECONOMY = 'ECONOMY',
  REGULAR = 'REGULAR',
  FAST = 'FAST',
  FASTEST = 'FASTEST',
}
export interface GasFeeType {
  [GasPriceTypes.ECONOMY]: GasFeeInfo;
  [GasPriceTypes.REGULAR]: GasFeeInfo;
  [GasPriceTypes.FAST]: GasFeeInfo;
  [GasPriceTypes.FASTEST]: GasFeeInfo;
}

export type BNType = ReturnType<typeof toBN>;
