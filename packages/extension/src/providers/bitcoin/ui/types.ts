import { BTCAddressPath, EnkryptAccount } from '@enkryptcom/types';
import type { ConfirmParams } from '@/providers/common/ui/send-transaction/use-send';
import type { SplitOutput } from '../libs/send';
import { BitcoinNetwork } from '../types/bitcoin-network';

export interface BTCTxInfo {
  inputs: any[];
  outputs: { address: string; value: number }[];
}

/** What Send passes on to be confirmed. */
export interface BitcoinConfirmParams extends ConfirmParams {
  txInfo: BTCTxInfo;
  /** the first output's; not for a split, which pays only this account */
  toAddress?: string;
  /** the second output's, if there is one */
  changeAddress?: string;
  /** BIP-84 accounts: the change address used, marked used after broadcast */
  changePath?: BTCAddressPath;
  /** Fork (WP11): a split, every output of which is this account's own; the
   * asset outputs are recorded as locked before it is sent */
  splitOutputs?: SplitOutput[];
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
