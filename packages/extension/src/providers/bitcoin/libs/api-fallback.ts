import { BTCRawInfo } from '@/types/activity';
import {
  BitcoinNetworkInfo,
  HaskoinTxType,
  HaskoinUnspentType,
} from '../types';
import { HaskoinAPI } from './api';
import EsploraAPI from './api-esplora';
import { AddressStats } from './hd-account';

// Fork: mainnet BTC stays on MEW's Haskoin node, with Blockstream as a second
// source when MEW can't answer. Blockstream sees nothing while MEW works. A
// node refusing a transaction is an answer, not an outage, so it doesn't fall
// back. The ordinals filter stays on MEW either way, and still blocks Send when
// it fails.
const FALLBACK_NODE = 'https://blockstream.info/api/';

class FallbackAPI extends HaskoinAPI {
  private fallback: EsploraAPI;

  constructor(node: string, networkInfo: BitcoinNetworkInfo) {
    super(node, networkInfo);
    this.fallback = new EsploraAPI(FALLBACK_NODE, networkInfo, {});
  }

  private withFallback<T>(
    primary: Promise<T>,
    fallback: () => Promise<T>,
  ): Promise<T> {
    return primary.catch(e => {
      console.warn('Bitcoin: using the fallback node', e);
      return fallback();
    });
  }

  async getAddressStats(addresses: string[]): Promise<AddressStats[]> {
    return this.withFallback(super.getAddressStats(addresses), () =>
      this.fallback.getAddressStats(addresses),
    );
  }

  async getAddressUTXOs(address: string): Promise<HaskoinUnspentType[]> {
    return this.withFallback(super.getAddressUTXOs(address), () =>
      this.fallback.getAddressUTXOs(address),
    );
  }

  protected async getFailedTransactions(
    addresses: string[],
  ): Promise<HaskoinTxType[]> {
    return this.fallback.getTransactions(addresses);
  }

  async getTransaction(hash: string): Promise<HaskoinTxType | null> {
    return this.withFallback(super.getTransaction(hash), () =>
      this.fallback.getTransaction(hash),
    );
  }

  async getRawTransaction(hash: string): Promise<string | null> {
    const raw = await super.getRawTransaction(hash).catch(() => null);
    return raw ?? this.fallback.getRawTransaction(hash);
  }

  async getTransactionStatus(hash: string): Promise<BTCRawInfo | null> {
    return this.withFallback(super.getTransactionStatus(hash), () =>
      this.fallback.getTransactionStatus(hash),
    );
  }

  async broadcastTx(rawtx: string): Promise<boolean> {
    if ((await this.postTransaction(rawtx)) === 'sent') return true;
    return this.fallback.broadcastTx(rawtx);
  }
}

export default FallbackAPI;
