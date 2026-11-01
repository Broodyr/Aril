import { ApiPromise } from '@polkadot/api';
import { OrmlTokensAccountData } from '../../acala/types/acala-orml-asset';
import { SubmittableExtrinsic } from '@polkadot/api/types';
import { ISubmittableResult } from '@polkadot/types/types';
import { SubstrateToken } from '@/providers/polkadot/types/substrate-token';
import { BaseTokenOptions } from '@/types/base-token';
import { getOrmlSpendable } from '@/providers/polkadot/libs/transferable';

export interface BifrostOrmlAssetOptions extends BaseTokenOptions {
  // The variant and value of a Bifrost CurrencyId: token2 + 0, vsBond2 + [...].
  assetType: string;
  lookupValue: unknown;
  spendable?: string;
}

export class BifrostOrmlAsset extends SubstrateToken {
  public assetType: string;
  public lookupValue: unknown;

  constructor(options: BifrostOrmlAssetOptions) {
    super(options);

    this.assetType = options.assetType;
    this.lookupValue = options.lookupValue;
    this.spendable = options.spendable;
  }

  public get currencyId(): Record<string, unknown> {
    return { [this.assetType]: this.lookupValue };
  }

  public async getLatestUserBalance(
    api: ApiPromise,
    address: any,
  ): Promise<string> {
    return api.query.tokens.accounts(address, this.currencyId).then(res => {
      const data = res as unknown as OrmlTokensAccountData;
      const balance = data.free.toString();
      this.balance = balance;
      this.spendable = getOrmlSpendable(data);
      return balance;
    });
  }

  // Fork: Bifrost has no `currencies` pallet, so upstream's
  // currencies.transfer threw and no token could be sent.
  public async send(
    api: ApiPromise,
    to: string,
    amount: string,
  ): Promise<SubmittableExtrinsic<'promise', ISubmittableResult>> {
    return api.tx.tokens.transfer(to, this.currencyId as any, amount);
  }
}
