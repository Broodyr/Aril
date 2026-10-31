import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { BTCRawInfo } from '@/types/activity';
import { AddressStats, getHDAccount } from './hd-account';
import { filterOutOrdinals } from './filter-ordinals';
import { HaskoinAPI, fetchWithRetry, mergeTransactions } from './api';
import { HaskoinTxType, HaskoinUnspentType } from '../types';

// Fork: Esplora's HTTP API (mempool.space, or anyone's own electrs/mempool
// instance), shaped like the Haskoin API so accounts, send and activity don't
// change. Added for testnet4: MEW's Haskoin testnet node is gone. There are no
// multi-address requests here, so a scan is one request per address (40+), and
// mempool.space answers a burst with 429 and then stops answering this IP for
// a while. So requests are spaced, wait when told to, and scans are kept longer.

interface EsploraAddress {
  chain_stats: EsploraAddressStats;
  mempool_stats: EsploraAddressStats;
}
interface EsploraAddressStats {
  funded_txo_sum: number;
  spent_txo_sum: number;
  tx_count: number;
}
interface EsploraStatus {
  confirmed: boolean;
  block_height?: number;
  block_time?: number;
}
interface EsploraUTXO {
  txid: string;
  vout: number;
  value: number;
  status: EsploraStatus;
}
interface EsploraOutput {
  scriptpubkey: string;
  scriptpubkey_address?: string;
  value: number;
}
interface EsploraTx {
  txid: string;
  version: number;
  locktime: number;
  size: number;
  fee: number;
  vin: { txid: string; prevout: EsploraOutput | null }[];
  vout: EsploraOutput[];
  status: EsploraStatus;
}

const REQUEST_SPACING_MS = 1000;
const REQUEST_TIMEOUT_MS = 20_000;
const RATE_LIMIT_RETRIES = 3;
const SCAN_KEEP_MS = 5 * 60_000;

let nextSlot = 0;
const waitForSlot = async () => {
  const now = Date.now();
  const slot = Math.max(now, nextSlot);
  nextSlot = slot + REQUEST_SPACING_MS;
  if (slot > now)
    await new Promise(resolve => setTimeout(resolve, slot - now));
};

const fetchPaced = async (url: string): Promise<Response> => {
  for (let attempt = 0; ; attempt++) {
    await waitForSlot();
    const res = await fetchWithRetry(url, () => ({
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }));
    if (res.status !== 429 || attempt === RATE_LIMIT_RETRIES) return res;
    const retryAfter = Number(res.headers.get('Retry-After') ?? NaN);
    const seconds = Number.isFinite(retryAfter) ? retryAfter : 5 * 2 ** attempt;
    nextSlot = Math.max(nextSlot, Date.now() + seconds * 1000);
  }
};

const inSequence = async <T, R>(
  items: T[],
  fn: (item: T) => Promise<R>,
): Promise<R[]> => {
  const results: R[] = [];
  for (const item of items) results.push(await fn(item));
  return results;
};

const toHaskoinTx = (tx: EsploraTx): HaskoinTxType => {
  const now = Math.floor(Date.now() / 1000);
  return {
    txid: tx.txid,
    size: tx.size,
    version: tx.version,
    locktime: tx.locktime,
    fee: tx.fee,
    // a coinbase input has no prevout; the activity list handles no address
    inputs: tx.vin.map(input => ({
      txid: input.txid,
      pkscript: input.prevout?.scriptpubkey ?? '',
      value: input.prevout?.value ?? 0,
      address: input.prevout?.scriptpubkey_address as string,
    })),
    outputs: tx.vout.map(output => ({
      address: output.scriptpubkey_address as string,
      pkscript: output.scriptpubkey,
      value: output.value,
    })),
    block: tx.status.confirmed
      ? { height: tx.status.block_height, position: 0 }
      : { mempool: now },
    time: tx.status.block_time ?? now,
  };
};

class EsploraAPI extends HaskoinAPI {
  protected scanKeepMs = SCAN_KEEP_MS;

  async getRawTransaction(hash: string): Promise<string | null> {
    const res = await fetchPaced(`${this.node}tx/${hash}/hex`);
    return res.ok ? `0x${await res.text()}` : null;
  }

  async getTransactionStatus(hash: string): Promise<BTCRawInfo | null> {
    const res = await fetchPaced(`${this.node}tx/${hash}`);
    if (!res.ok) return null;
    const tx = (await res.json()) as EsploraTx;
    if (!tx.status.confirmed) return null;
    const { inputs, outputs, block, fee, txid, time } = toHaskoinTx(tx);
    return {
      blockNumber: block.height!,
      fee,
      inputs: inputs.map(({ address, value }) => ({ address, value })),
      outputs,
      transactionHash: txid,
      timestamp: time * 1000,
    };
  }

  async getBalance(pubkey: string): Promise<string> {
    if (await getHDAccount(pubkey, this.networkInfo))
      return super.getBalance(pubkey);
    const address = pubkey.length < 64 ? pubkey : this.getAddress(pubkey);
    return this.getAddressStats([address])
      .then(([stats]) => stats.balance.toString())
      .catch(() => '0');
  }

  async broadcastTx(rawtx: string): Promise<boolean> {
    const res = await fetch(`${this.node}tx`, { method: 'POST', body: rawtx });
    if (!res.ok) return Promise.reject(await res.text());
    return true;
  }

  async getAddressStats(addresses: string[]): Promise<AddressStats[]> {
    return inSequence(addresses, async address => {
      const res = await fetchPaced(`${this.node}address/${address}`);
      if (!res.ok) throw new Error(`Balance lookup failed (${res.status})`);
      const { chain_stats: chain, mempool_stats: mempool } =
        (await res.json()) as EsploraAddress;
      return {
        address,
        txCount: chain.tx_count + mempool.tx_count,
        balance:
          chain.funded_txo_sum -
          chain.spent_txo_sum +
          mempool.funded_txo_sum -
          mempool.spent_txo_sum,
      };
    });
  }

  /** The newest page per address, which is plenty for the activity list. */
  async getTransactions(addresses: string[]): Promise<HaskoinTxType[]> {
    const lists = await inSequence(addresses, async address => {
      const res = await fetchPaced(`${this.node}address/${address}/txs`);
      if (res.ok) return ((await res.json()) as EsploraTx[]).map(toHaskoinTx);
      console.warn('Bitcoin activity: a transaction lookup failed', address);
      return [];
    });
    return mergeTransactions(lists);
  }

  protected async getAddressUTXOs(
    address: string,
  ): Promise<HaskoinUnspentType[]> {
    const res = await fetchPaced(`${this.node}address/${address}/utxo`);
    if (!res.ok) throw new Error(`UTXO lookup failed (HTTP ${res.status})`);
    const utxos = await res.json();
    if (!Array.isArray(utxos)) throw new Error('UTXO lookup failed');
    const pkscript = bitcoinAddress
      .toOutputScript(address, this.networkInfo)
      .toString('hex');
    const coins = (utxos as EsploraUTXO[]).map(utxo => ({
      address,
      block: { height: utxo.status.block_height ?? 0, position: 0 },
      txid: utxo.txid,
      index: utxo.vout,
      pkscript,
      value: utxo.value,
    }));
    const unfiltered = await filterOutOrdinals(
      address,
      this.networkInfo.name,
      coins,
    );
    return unfiltered.sort((a, b) => a.value - b.value);
  }
}

export default EsploraAPI;
