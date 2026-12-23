import { BTCRawInfo } from '@/types/activity';
import {
  HaskoinTxType,
  HaskoinUnspentType,
  SSTxType,
  SSUnspentType,
} from '../types';
import cacheFetch from '@/libs/cache-fetch';
import { markInscriptions } from './filter-ordinals';
import { HaskoinAPI, inParallel, mergeTransactions } from './api';
import { fetchWithRetry, request } from './request';
import { BitcoinVerdict, noVerdict, readRefusal } from './broadcast';
import { AddressStats, getHDAccount } from './hd-account';

// Fork: Litecoin and Dogecoin through MEW's ShapeShift Unchained node, shaped
// like the Haskoin API so accounts, send and activity are the code Bitcoin uses.
// An API error is a 200 with only a `message`, so res.ok proves nothing here.
// An address's `balance` is its confirmed coins; there's no unconfirmed figure
// (upstream added a missing `unconfirmedBalance`, which threw and read as 0).

const TX_PAGE_SIZE = 40;
// history pages read to find out whether an address has spent
const SPENT_CHECK_PAGES = 5;

const NODE_REFUSAL =
  /-2[2567]\b|txn-|bad-txns|script-verify|dust|relay fee|min(imum)? fee|insufficient (fee|priority)|absurdly|decode|non-?final|scriptsig|scriptpubkey|missing ?inputs|tx-size|already/i;

const toHaskoinTx = (tx: SSTxType): HaskoinTxType => {
  const now = Math.floor(Date.now() / 1000);
  return {
    txid: tx.txid,
    size: tx.hex.length / 2,
    version: 0,
    locktime: 0,
    fee: Number(tx.fee),
    // a coinbase input or a data output has no address; the activity list
    // handles that
    inputs: tx.vin.map(input => ({
      txid: input.txid,
      output: input.vout === undefined ? undefined : Number(input.vout),
      sequence: input.sequence,
      pkscript: '',
      value: Number(input.value ?? 0),
      address: input.addresses?.[0] as string,
    })),
    outputs: tx.vout.map(output => ({
      address: output.addresses?.[0] as string,
      pkscript: output.scriptPubKey.hex,
      value: Number(output.value),
    })),
    block:
      tx.blockHeight > 0
        ? { height: tx.blockHeight, position: 0 }
        : { mempool: now },
    time: tx.timestamp || now,
  };
};

/** Fork: coins are signed with what this says, and it is kept for a day, so
 * it has to be the transaction that was asked for, whole. */
const checkTransaction = (tx: SSTxType, txid: string) => {
  if (tx?.txid?.toLowerCase?.() !== txid.toLowerCase())
    throw new Error('Transaction lookup failed');
  if (!/^([0-9a-f]{2})+$/i.test(tx.hex ?? '') || !Array.isArray(tx.vout))
    throw new Error('Transaction lookup failed: the answer is incomplete');
};

class API extends HaskoinAPI {
  private async get<T>(path: string): Promise<T> {
    const res = await fetchWithRetry(`${this.node}/api/v1/${path}`);
    if (!res.ok) throw new Error(`Lookup failed (HTTP ${res.status})`);
    const json = await res.json();
    if (json?.message) throw new Error(`Lookup failed: ${json.message}`);
    return json;
  }

  async getTransaction(hash: string): Promise<HaskoinTxType | null> {
    const res = await fetchWithRetry(`${this.node}/api/v1/tx/${hash}`);
    const tx = await res.json();
    if (tx?.txid) return toHaskoinTx(tx);
    if (/not found/i.test(tx?.message ?? '')) return null;
    throw new Error('Transaction lookup failed');
  }

  async getTransactionStatus(hash: string): Promise<BTCRawInfo | null> {
    return request(`${this.node}/api/v1/tx/${hash}`)
      .then(res => res.json())
      .then((tx: SSTxType) => {
        if ((tx as any).message) return null;
        if (tx.blockHeight < 0) return null;
        const rawInfo: BTCRawInfo = {
          blockNumber: tx.blockHeight,
          fee: Number(tx.fee),
          inputs: tx.vin
            .filter(t => t.addresses && t.addresses.length)
            .map(input => ({
              address: input.addresses![0],
              value: Number(input.value),
            })),
          outputs: tx.vout
            .filter(t => t.addresses && t.addresses.length)
            .map(output => ({
              address: output.addresses![0],
              value: Number(output.value),
              pkscript: output.scriptPubKey.hex,
            })),
          transactionHash: tx.txid,
          timestamp: tx.timestamp * 1000,
        };
        return rawInfo;
      });
  }

  private async getAddressBalance(address: string): Promise<string> {
    const { balance } = await this.get<{ balance: string }>(
      `account/${address}`,
    );
    if (typeof balance !== 'string')
      throw new Error('Unexpected balance response');
    return balance;
  }

  async getBalance(pubkey: string): Promise<string> {
    if (await getHDAccount(pubkey, this.networkInfo))
      return super.getBalance(pubkey);
    return this.getAddressBalance(
      pubkey.length < 64 ? pubkey : this.getAddress(pubkey),
    );
  }

  // Only an answer with a txid counts as sent. Both a refusal and an outage
  // arrive as a message, so only the node software's own words are a refusal.
  async postTransaction(rawtx: string): Promise<BitcoinVerdict> {
    const res = await fetch(`${this.node}/api/v1/send`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ hex: rawtx }),
    }).catch(() => null);
    const text = res ? await res.text().catch(() => '') : '';
    if (res?.ok && /^"?[0-9a-f]{64}"?$/i.test(text.trim()))
      return { kind: 'accepted' };
    let message = '';
    try {
      message = String(JSON.parse(text).message ?? '');
    } catch {
      // not JSON: an outage page, or nothing at all
    }
    if (!message) return noVerdict();
    return NODE_REFUSAL.test(message)
      ? readRefusal(message)
      : noVerdict(message);
  }

  async getAddressStats(addresses: string[]): Promise<AddressStats[]> {
    return inParallel(addresses, async address => {
      const { txs } = await this.get<{ txs: SSTxType[] }>(
        `account/${address}/txs?pageSize=1`,
      );
      if (!Array.isArray(txs)) throw new Error('Unexpected history response');
      if (!txs.length) return { address, txCount: 0, balance: 0 };
      // only "any or none" matters for the scan, so one page says enough
      return {
        address,
        txCount: txs.length,
        balance: Number(await this.getAddressBalance(address)),
      };
    });
  }

  // The balance answer doesn't say whether an address has spent, so read its
  // history for a transaction that spends from it. Only funded addresses get
  // here. A full page without a cursor can't be followed: "can't tell".
  protected async addressHasSpent(
    address: string,
  ): Promise<boolean | undefined> {
    let cursor = '';
    for (let page = 0; page < SPENT_CHECK_PAGES; page++) {
      const { txs, cursor: next } = await this.get<{
        txs: SSTxType[];
        cursor?: string;
      }>(
        `account/${address}/txs?pageSize=${TX_PAGE_SIZE}` +
          (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''),
      );
      if (!Array.isArray(txs)) return undefined;
      if (txs.some(tx => tx.vin.some(i => i.addresses?.includes(address))))
        return true;
      if (txs.length < TX_PAGE_SIZE) return false;
      if (!next) return undefined;
      cursor = next;
    }
    return undefined;
  }

  /** The newest page per address. A failed address is left out; when all of
   * them fail, this rejects so that it doesn't read as "no activity". */
  async getTransactions(addresses: string[]): Promise<HaskoinTxType[]> {
    let failures = 0;
    const lists = await inParallel(addresses, address =>
      this.get<{ txs: SSTxType[] }>(
        `account/${address}/txs?pageSize=${TX_PAGE_SIZE}`,
      )
        .then(({ txs }) => txs.map(toHaskoinTx))
        .catch(e => {
          failures++;
          console.warn('Activity: a transaction lookup failed', address, e);
          return [] as HaskoinTxType[];
        }),
    );
    if (addresses.length && failures === addresses.length)
      throw new Error('Activity lookup failed');
    return mergeTransactions(lists);
  }

  async SSToHaskoinUTXOs(
    SSUTXOs: SSUnspentType[],
    address: string,
  ): Promise<HaskoinUnspentType[]> {
    const ret: HaskoinUnspentType[] = [];
    for (const utx of SSUTXOs) {
      const res = (await cacheFetch({
        url: `${this.node}/api/v1/tx/${utx.txid}`,
        check: tx => checkTransaction(tx, utx.txid),
      })) as SSTxType;
      const pkscript = res.vout[utx.vout]?.scriptPubKey?.hex;
      if (!pkscript)
        throw new Error('Transaction lookup failed: the coin is not in it');
      ret.push({
        address,
        block: {
          height: utx.height,
          position: 0,
        },
        index: utx.vout,
        pkscript,
        txid: utx.txid,
        value: Number(utx.value),
        raw: res.hex,
      });
    }
    return ret;
  }

  async getAddressUTXOs(address: string): Promise<HaskoinUnspentType[]> {
    const utxos = await this.get<SSUnspentType[]>(`account/${address}/utxos`);
    if (!Array.isArray(utxos)) throw new Error('UTXO lookup failed');
    if (!utxos.length) return [];
    const coins = await markInscriptions(
      address,
      this.networkInfo.name,
      await this.SSToHaskoinUTXOs(utxos, address),
    );
    return coins.sort((a, b) => a.value - b.value);
  }
}
export default API;
