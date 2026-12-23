import { BTCRawInfo } from '@/types/activity';
import {
  BitcoinNetworkInfo,
  HaskoinTxType,
  HaskoinUnspentType,
} from '../types';
import { HaskoinAPI } from './api';
import type { Outcome } from '@/providers/common/libs/send/broadcast';
import EsploraAPI from './api-esplora';
import { FIRST_PATIENCE } from '@/providers/common/libs/send/waits';
import { inTime } from '@/libs/utils/in-time';
import { BitcoinVerdict, judge, noVerdict } from './broadcast';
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

  async getTransactionStatus(hash: string): Promise<BTCRawInfo | null> {
    return this.withFallback(super.getTransactionStatus(hash), () =>
      this.fallback.getTransactionStatus(hash),
    );
  }

  /** A refusal is an answer; only without one the second node is asked. */
  async postTransaction(rawtx: string): Promise<BitcoinVerdict> {
    const verdict = await super.postTransaction(rawtx);
    return verdict.kind === 'unknown'
      ? this.fallback.postTransaction(rawtx)
      : verdict;
  }

  async send(rawtx: string, txid: string, mayBeOut: boolean): Promise<Outcome> {
    const verdict = await inTime(
      super.postTransaction(rawtx),
      FIRST_PATIENCE,
      'No answer',
    ).catch(() => noVerdict());
    if (verdict.kind !== 'unknown')
      return judge(verdict, mayBeOut, () => this.isThere(txid));
    // the first may have passed it on without saying so
    return judge(await this.fallback.postTransaction(rawtx), true, () =>
      this.isThere(txid),
    );
  }

  private isThere(txid: string): Promise<boolean> {
    return this.getTransaction(txid).then(tx => !!tx);
  }
}

export default FallbackAPI;
