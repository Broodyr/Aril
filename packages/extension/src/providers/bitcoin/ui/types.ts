import { ToTokenData } from '@/ui/action/types/token';
import { BTCAddressPath, EnkryptAccount } from '@enkryptcom/types';
import type { GasFeeInfo, GasPriceTypes } from '@/providers/common/types';
import { BitcoinNetwork } from '../types/bitcoin-network';

export interface BTCTxInfo {
  inputs: any[];
  outputs: { address: string; value: number }[];
}

export interface VerifyTransactionParams {
  fromAddress: string;
  fromAddressName: string;
  toAddress: string;
  toToken: ToTokenData;
  gasFee: GasFeeInfo;
  gasPriceType: GasPriceTypes;
  TxInfo: string;
  /** BIP-84 accounts: the change address used, marked used after broadcast */
  changePath?: BTCAddressPath;
  /** Fork (WP11): a split, every output of which is this account's own; the
   * asset outputs are recorded as locked after broadcast */
  splitOutputs?: {
    address: string;
    value: number;
    asset: boolean;
    carries: string[];
  }[];
}

export interface SignerTransactionOptions {
  payload: BTCTxInfo;
  network: BitcoinNetwork;
  account: EnkryptAccount;
}

export interface SignerMessageOptions {
  payload: Buffer;
  network: BitcoinNetwork;
  account: EnkryptAccount;
  type: string;
}
