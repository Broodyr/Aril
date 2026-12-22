import { BTCAddressPath, NetworkNames } from '@enkryptcom/types';
import type { Provider as InjectedProvider } from '../inject';
import { PaymentType } from './bitcoin-network';

export const BitcoinNetworks = {
  livenet: NetworkNames.Bitcoin,
  testnet: NetworkNames.BitcoinTest,
  litecoin: NetworkNames.Litecoin,
};
/** What sites call one of the wallet's networks; Dogecoin has no name. */
export const toSiteNetworkName = (
  name: NetworkNames,
): keyof typeof BitcoinNetworks | undefined =>
  (Object.keys(BitcoinNetworks) as (keyof typeof BitcoinNetworks)[]).find(
    siteName => BitcoinNetworks[siteName] === name,
  );

export interface BitcoinNetworkInfo {
  name: NetworkNames;
  messagePrefix: string;
  bech32: string;
  bip32: {
    public: number;
    private: number;
  };
  pubKeyHash: number;
  scriptHash: number;
  wif: number;
  dustThreshold: null;
  paymentType: PaymentType;
  maxFeeRate: number;
}

export interface HaskoinBalanceType {
  address: string;
  confirmed: number;
  unconfirmed: number;
  utxo: number;
  txs: number;
  received: number;
}
export interface HaskoinUnspentType {
  address: string;
  block: {
    height: number;
    position: number;
  };
  txid: string;
  index: number;
  pkscript: string;
  value: number;
  raw?: string;
  /** BIP-84 accounts: which address of the account holds it, to sign with */
  hdPath?: BTCAddressPath;
  /** public key of that address */
  publicKey?: string;
  /** Fork: inscriptions the ordinals index puts on this coin (Bitcoin only) */
  inscriptions?: InscriptionRef[];
}
/** Fork: one inscription on a coin. */
export interface InscriptionRef {
  id: string;
  number: string;
  /** which sat of the coin carries it, counted from 0; null when unknown */
  offset: number | null;
}
/** A coin of the account, and what the wallet knows about spending it. */
export interface WalletCoin extends HaskoinUnspentType {
  /** never spent: its runes would go to the recipient */
  carriesRunes: boolean;
  /** treated as carrying runes because its address holds too many to list */
  runesUnchecked: boolean;
  /** the user chose not to spend it */
  held: boolean;
  /** small, and arrived on an address already in use; a warning, not a block */
  possibleDust: boolean;
  /** its address has spent before, so its public key is on the chain */
  keyPublic: boolean;
  /** an asset output this wallet made (WP11), locked even before the
   * indexers see it */
  localAsset: boolean;
}
export interface SSUnspentType {
  txid: string;
  vout: number;
  value: string;
  height: number;
  confirmations: number;
}
export interface HaskoinTxType {
  txid: string;
  size: number;
  version: number;
  locktime: number;
  fee: number;
  weight?: number;
  inputs: {
    txid: string;
    /** index of the spent output in txid */
    output?: number;
    sequence?: number;
    pkscript: string;
    value: number;
    address: string;
  }[];
  outputs: {
    address: string;
    pkscript: string;
    value: number;
    /** only known for a transaction fetched by id */
    spent?: boolean;
  }[];
  block: {
    height?: number;
    position?: number;
    mempool?: number;
  };
  time: number;
}

export interface SSTxType {
  txid: string;
  blockHash: string;
  blockHeight: number;
  timestamp: number;
  confirmations: number;
  fee: string;
  hex: string;
  vin: {
    txid: string;
    vout?: string;
    sequence?: number;
    addresses?: string[];
    value: string;
  }[];
  vout: {
    addresses?: string[];
    value: string;
    scriptPubKey: {
      hex: string;
    };
  }[];
}

export interface RPCTxType {
  to: string;
  value: number;
}

export interface SignPSBTOptions {
  autoFinalized: boolean;
}

export { InjectedProvider };
