import { BaseNetwork } from '@/types/base-network';
import { EnkryptAccount } from '@enkryptcom/types';
import { FeeMarketEIP1559Transaction, LegacyTransaction } from '@ethereumjs/tx';
import type { Price } from '@/libs/market-data/types';
import type { ConfirmParams } from '@/providers/common/ui/send-transaction/use-send';
import type { EvmTier, PackedTier } from '../libs/send';
import type { GasFeeInfo } from '@/providers/common/types';

/** What Send passes on to be confirmed. */
export interface EvmConfirmParams extends ConfirmParams {
  /** the transaction of the fee tier on screen */
  prepared: PackedTier;
  tier: EvmTier;
  /** the token's contract, or the stand-in for the coin */
  contract: string;
  toAddress: string;
  /** sends everything, so its amount follows from the fee */
  isMax: boolean;
  coinPrice: Price;
}

export interface SignerTransactionOptions {
  payload: FeeMarketEIP1559Transaction | LegacyTransaction;
  network: BaseNetwork;
  account: EnkryptAccount;
}

export interface SignerMessageOptions {
  payload: Buffer;
  network: BaseNetwork;
  account: EnkryptAccount;
}

export interface SignerTypedMessageOptions {
  typedData: any;
  version: 'V3' | 'V4';
  network: BaseNetwork;
  account: EnkryptAccount;
}

export { GasFeeInfo };
