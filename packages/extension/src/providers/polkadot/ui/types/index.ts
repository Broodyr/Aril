import { BaseNetwork } from '@/types/base-network';
import { EnkryptAccount } from '@enkryptcom/types';
import type { Price } from '@/libs/market-data/types';
import type { ConfirmParams } from '@/providers/common/ui/send-transaction/use-send';
import { ExtrinsicPayload } from '@polkadot/types/interfaces';

/** What Send passes on to be confirmed. */
export interface SubstrateConfirmParams extends ConfirmParams {
  /** the encoded call, which says what is sent and to whom */
  call: `0x${string}`;
  toAddress: string;
  /** in the network's coin, base units */
  fee: string;
  coinPrice: Price;
}

export interface SignerTransactionOptions {
  payload: ExtrinsicPayload;
  network: BaseNetwork;
  account: EnkryptAccount;
}

export interface SignerMessageOptions {
  payload: Buffer;
  account: EnkryptAccount;
}

export interface PalletBalancesAccountData {
  free: string;
  reserved: string;
  miscFrozen: string;
  feeFrozen: string;
}
