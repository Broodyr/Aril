import type { Price } from '@/libs/market-data/types';
import type { ConfirmParams } from '@/providers/common/ui/send-transaction/use-send';
import { EnkryptAccount } from '@enkryptcom/types';
import { BaseNetwork } from '@/types/base-network';

/** What Send passes on to be confirmed. */
export interface SolanaConfirmParams extends ConfirmParams {
  encodedTx: string;
  /** the token's mint, or the stand-in for the coin */
  contract: string;
  toAddress: string;
  /** with a new token account's rent, in lamports */
  fee: string;
  coinPrice: Price;
}

export interface SolSignInResponse {
  address: string;
  pubkey: string;
  signature: string;
  signedMessage: string;
  signatureType: 'ed25519';
}

export interface SolSignTransactionRequest {
  hex: string;
  address: string;
  chain?: string;
}

export interface SolInternalSignTransactionRequest {
  transaction: Buffer;
  account: EnkryptAccount;
  network: BaseNetwork;
}

export interface SolInternalSignMessageRequest {
  payload: string;
  account: EnkryptAccount;
  network: BaseNetwork;
}
