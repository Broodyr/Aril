import EvmAPI from '@/providers/ethereum/libs/api';
import type { MarketRef, Price } from '@/libs/market-data/types';
import { ApiPromise } from '@polkadot/api';
import BitcoinAPI from '@/providers/bitcoin/libs/api';
import { BNType } from '@/providers/common/types';

export type TransferType = 'keepAlive' | 'all' | 'allKeepAlive' | 'transfer';

export interface SendOptions {
  type: TransferType;
}

export interface BaseTokenOptions {
  name: string;
  symbol: string;
  decimals: number;
  icon: string;
  coingeckoID?: string;
  existentialDeposit?: BNType;
  balance?: string;
  /** where its price can be looked up, if not under coingeckoID */
  market?: MarketRef;
  /** null when there is none, left out while it isn't known */
  price?: Price;
}

export abstract class BaseToken {
  public name: string;
  public symbol: string;
  public decimals: number;
  public icon: string;
  public coingeckoID: string | undefined;
  public existentialDeposit: BNType | undefined;
  public balance?: string;
  public market?: MarketRef;
  public price?: Price;

  constructor(options: BaseTokenOptions) {
    this.name = options.name;
    this.symbol = options.symbol;
    this.decimals = options.decimals;
    this.icon = options.icon;
    this.coingeckoID = options.coingeckoID;
    this.existentialDeposit = options.existentialDeposit;
    this.market =
      options.market ??
      (options.coingeckoID ? { id: options.coingeckoID } : undefined);
    this.price = options.price;
    this.balance = options.balance;
  }

  public abstract getLatestUserBalance(
    api: EvmAPI | ApiPromise | BitcoinAPI,
    address: string,
  ): Promise<string>;

  public abstract send(
    api: EvmAPI | ApiPromise,
    to: string,
    amount: string,
    options?: SendOptions,
  ): Promise<any>;
}
