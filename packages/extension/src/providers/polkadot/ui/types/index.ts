import { BaseNetwork } from '@/types/base-network';
import { ToTokenData } from '@/ui/action/types/token';
import { EnkryptAccount } from '@enkryptcom/types';
import type { GasFeeInfo } from '@/providers/common/types';
import { ExtrinsicPayload } from '@polkadot/types/interfaces';

export enum AlertType {
  ED_WARN,
  DESTINATION_BALANCE,
  FEE_FUNDS,
  ERROR,
}

export interface SendTransactionDataType {
  from: string;
  value: string;
  to: string;
  data: `0x${string}`;
}

export interface VerifyTransactionParams {
  fromAddress: string;
  fromAddressName: string;
  toAddress: string;
  toToken: ToTokenData;
  txFee: GasFeeInfo;
  TransactionData: SendTransactionDataType;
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
