import { ToTokenData } from '@/ui/action/types/token';
import { BTCAddressPath, EnkryptAccount } from '@enkryptcom/types';
import { GasPriceTypes } from '@/providers/common/types';
import { BitcoinNetwork } from '../types/bitcoin-network';
import { NFTItemWithCollectionName } from '@/types/nft';

export interface GasFeeInfo {
  nativeValue: string;
  fiatValue: string;
  nativeSymbol: string;
  fiatSymbol: string;
}
export interface BTCTxInfo {
  inputs: any[];
  outputs: { address: string; value: number }[];
}
export interface GasFeeType {
  [GasPriceTypes.ECONOMY]: GasFeeInfo;
  [GasPriceTypes.REGULAR]: GasFeeInfo;
  [GasPriceTypes.FAST]: GasFeeInfo;
  [GasPriceTypes.FASTEST]: GasFeeInfo;
}

export interface VerifyTransactionParams {
  isNFT: boolean;
  NFTData?: NFTItemWithCollectionName;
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
