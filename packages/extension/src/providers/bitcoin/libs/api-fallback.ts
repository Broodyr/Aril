import { BTCRawInfo } from '@/types/activity';
import {
  BitcoinNetworkInfo,
  HaskoinTxType,
  HaskoinUnspentType,
} from '../types';
import { HaskoinAPI } from './api';
import type { Outcome } from '@/providers/common/libs/send/broadcast';
import EsploraAPI from './api-esplora';
import {
  FIRST_PATIENCE,
  SEEN_GAP,
  SEEN_PATIENCE,
} from '@/providers/common/libs/send/waits';
import { inTime } from '@/libs/utils/in-time';
import { isHang } from './request';
import { BitcoinVerdict, judge, noVerdict } from './broadcast';
import { AddressStats } from './hd-account';

// Fork: mainnet BTC stays on MEW's Haskoin node, with Blockstream as a second
// source when MEW can't answer. Blockstream sees nothing while MEW works. A
// node refusing a transaction is an answer, not an outage, so it doesn't fall
// back. The ordinals filter stays on MEW either way, and still blocks Send when
// it fails.
const FALLBACK_NODE = 'https://blockstream.info/api/';

/** One lookup takes many requests, so after one that got no answer at all MEW's
 * node isn't waited for again for a while. */
const REST_MS = 60_000;
let restsUntil = 0;
export const forgetHang = () => (restsUntil = 0);

class FallbackAPI extends HaskoinAPI {
  private fallback: EsploraAPI;

  constructor(node: string, networkInfo: BitcoinNetworkInfo) {
    super(node, networkInfo);
    this.fallback = new EsploraAPI(FALLBACK_NODE, networkInfo, {});
  }

  private withFallback<T>(
    primary: () => Promise<T>,
    fallback: () => Promise<T>,
  ): Promise<T> {
    if (Date.now() < restsUntil) return fallback().catch(primary);
    return primary().catch(e => {
      console.warn('Bitcoin: using the fallback node', e);
      if (isHang(e)) restsUntil = Date.now() + REST_MS;
      return fallback();
    });
  }

  async getAddressStats(addresses: string[]): Promise<AddressStats[]> {
    return this.withFallback(
      () => super.getAddressStats(addresses),
      () => this.fallback.getAddressStats(addresses),
    );
  }

  async getAddressUTXOs(address: string): Promise<HaskoinUnspentType[]> {
    return this.withFallback(
      () => super.getAddressUTXOs(address),
      () => this.fallback.getAddressUTXOs(address),
    );
  }

  protected async getFailedTransactions(
    addresses: string[],
  ): Promise<HaskoinTxType[]> {
    return this.fallback.getTransactions(addresses);
  }

  async getTransaction(hash: string): Promise<HaskoinTxType | null> {
    return this.withFallback(
      () => super.getTransaction(hash),
      () => this.fallback.getTransaction(hash),
    );
  }

  async getTransactionStatus(hash: string): Promise<BTCRawInfo | null> {
    return this.withFallback(
      () => super.getTransactionStatus(hash),
      () => this.fallback.getTransactionStatus(hash),
    );
  }

  /**
   * A refusal is an answer; without one the second node is asked. A yes counts
   * once the first node has the transaction: some versions of its software only
   * pass it on to a few others and give back its ID, whatever those make of it.
   */
  async send(rawtx: string, txid: string, mayBeOut: boolean): Promise<Outcome> {
    const verdict = await inTime(
      super.postTransaction(rawtx),
      FIRST_PATIENCE,
      'No answer',
    ).catch(() => noVerdict());
    const isSure =
      verdict.kind === 'accepted'
        ? await this.isSeen(txid)
        : verdict.kind !== 'unknown';
    if (isSure) return judge(verdict, mayBeOut, () => this.isThere(txid));
    // the first may have passed it on without saying so
    return judge(await this.fallback.postTransaction(rawtx), true, () =>
      this.isKnown(txid),
    );
  }

  /** Whether the first node shows it. The second isn't asked. */
  private async isSeen(txid: string): Promise<boolean> {
    const end = Date.now() + SEEN_PATIENCE;
    const look = async () => {
      while (Date.now() < end) {
        if (await super.getTransaction(txid).catch(() => null)) return true;
        await new Promise(resolve => setTimeout(resolve, SEEN_GAP));
      }
      return false;
    };
    return inTime(look(), SEEN_PATIENCE, '').catch(() => false);
  }

  private isThere(txid: string): Promise<boolean> {
    return this.getTransaction(txid).then(tx => !!tx);
  }

  /** Only the second node may have it: the first can pass one on, or leave it to
   * the second, without keeping it. */
  protected async isKnown(txid: string): Promise<boolean> {
    return (
      (await this.isThere(txid)) || !!(await this.fallback.getTransaction(txid))
    );
  }
}

export default FallbackAPI;
