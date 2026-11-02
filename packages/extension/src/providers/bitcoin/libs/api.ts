import { BTCRawInfo } from '@/types/activity';
import { ProviderAPIInterface } from '@/types/provider';
import { BTCAddressPath } from '@enkryptcom/types';
import {
  BitcoinNetworkInfo,
  HaskoinBalanceType,
  HaskoinTxType,
  HaskoinUnspentType,
  WalletCoin,
} from '../types';
import { toBN } from 'web3-utils';
import { getAddress as getBitcoinAddress } from '../types/bitcoin-network';
import { getHeldCoins } from './coin-holds';
import { filterOutOrdinals } from './filter-ordinals';
import { getRuneCoins } from './filter-runes';
import { isPossibleDust, isSpendable } from './tx-plan';
import {
  AddressStats,
  getHDAccount,
  getHDAccountScan,
  HDAccountScan,
} from './hd-account';
import { EnkryptAccount } from '@enkryptcom/types';

const BATCH_SIZE = 100;
// the transaction limit applies to a whole multi-address request
const TX_BATCH_SIZE = 20;
const TX_LIMIT = 100;
const PARALLEL_REQUESTS = 4;
// nodes that refused a multi-address request; they get one request per address
const noBatchNodes = new Set<string>();

// One retry after a network error or a 5xx, which this node returns now and
// then under bursts of requests.
export const fetchWithRetry = async (
  url: string,
  init?: () => RequestInit,
): Promise<Response> => {
  const res = await fetch(url, init?.()).catch(() => null);
  if (res && res.status < 500) return res;
  await new Promise(resolve => setTimeout(resolve, 500));
  return fetch(url, init?.());
};

export const inParallel = async <T, R>(
  items: T[],
  fn: (item: T) => Promise<R>,
): Promise<R[]> => {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(PARALLEL_REQUESTS, items.length) }, worker),
  );
  return results;
};

/** One list of transactions, each once, pending first and then newest first. */
export const mergeTransactions = (lists: HaskoinTxType[][]): HaskoinTxType[] => {
  const byId = new Map<string, HaskoinTxType>();
  lists.flat().forEach(tx => byId.set(tx.txid, tx));
  return [...byId.values()].sort((a, b) => {
    const aPending = !!a.block.mempool;
    if (aPending !== !!b.block.mempool) return aPending ? -1 : 1;
    return b.time - a.time;
  });
};

/** Bitcoin API wrapper */
class API implements ProviderAPIInterface {
  node: string;
  networkInfo: BitcoinNetworkInfo;
  /** how long callers share one gap-limit scan */
  protected scanKeepMs: number | undefined;
  /** see EsploraOptions.gapLimit */
  protected gapLimit: number | undefined;

  constructor(node: string, networkInfo: BitcoinNetworkInfo) {
    this.node = node;
    this.networkInfo = networkInfo;
  }

  public get api() {
    return this;
  }
  protected getAddress(pubkey: string) {
    return getBitcoinAddress(pubkey, this.networkInfo);
  }

  async init(): Promise<void> {}
  async getRawTransaction(hash: string): Promise<string | null> {
    return fetch(`${this.node}transaction/${hash}/raw`)
      .then(res => res.json())
      .then((tx: { result: string; error: unknown }) => {
        if ((tx as any).error) return null;
        if (!tx.result) return null;
        return `0x${tx.result}`;
      });
  }
  /** A transaction by id, or null if the node doesn't know it. Rejects when the
   * node can't answer. */
  async getTransaction(hash: string): Promise<HaskoinTxType | null> {
    const res = await fetchWithRetry(`${this.node}transaction/${hash}`);
    const tx = await res.json();
    if (tx?.txid) return tx;
    if (tx?.error) return null;
    throw new Error('Transaction lookup failed');
  }
  async getTransactionStatus(hash: string): Promise<BTCRawInfo | null> {
    return fetch(`${this.node}transaction/${hash}`)
      .then(res => res.json())
      .then((tx: HaskoinTxType) => {
        if ((tx as any).error) return null;
        if (tx.block.mempool) return null;
        const rawInfo: BTCRawInfo = {
          blockNumber: tx.block.height!,
          fee: tx.fee,
          inputs: tx.inputs.map(input => ({
            address: input.address,
            value: input.value,
          })),
          outputs: tx.outputs.map(output => ({
            address: output.address,
            value: output.value,
            pkscript: output.pkscript,
          })),
          transactionHash: tx.txid,
          timestamp: tx.time * 1000,
        };
        return rawInfo;
      });
  }
  async getBalance(pubkey: string): Promise<string> {
    const hdAccount = await getHDAccount(pubkey, this.networkInfo);
    // Fork: a failed scan rejects, so the assets view shows its error instead
    // of a balance of 0.
    if (hdAccount)
      return this.getHDScan(hdAccount).then(scan =>
        scan.addresses.reduce((sum, a) => sum + a.balance, 0).toString(),
      );
    const address = pubkey.length < 64 ? pubkey : this.getAddress(pubkey);
    return fetch(`${this.node}address/${address}/balance`)
      .then(res => res.json())
      .then((balance: HaskoinBalanceType) => {
        if ((balance as any).error) return '0';
        return toBN(balance.confirmed).addn(balance.unconfirmed).toString();
      })
      .catch(() => '0');
  }
  // Fork: only an answer with a txid counts as sent. Upstream took anything
  // without an error field as success, including MEW's 200 "Service
  // Unavailable", so the wallet could report a send that never left.
  async broadcastTx(rawtx: string): Promise<boolean> {
    if ((await this.postTransaction(rawtx)) === 'sent') return true;
    return Promise.reject(
      "The network didn't confirm this send. Check the explorer before trying again.",
    );
  }

  /** Rejects when the node refuses the transaction; 'unknown' when its answer
   * doesn't say (an outage, or Haskoin's own 'server-error' on a timeout). */
  protected async postTransaction(rawtx: string): Promise<'sent' | 'unknown'> {
    const response = await fetch(`${this.node}transactions`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'text/plain',
      },
      body: rawtx,
    })
      .then(res => res.json())
      .catch(() => null);
    if (response?.txid) return 'sent';
    if (response?.error && response.error !== 'server-error')
      return Promise.reject(response.message);
    return 'unknown';
  }
  // Fork: rejects when the coins can't be loaded. Upstream returned [], which
  // looked like an empty wallet ("Not enough balance") instead of an error.
  // Fork: a BIP-84 account's coins are spread over its receive and change
  // addresses; each coin carries the address path it is signed with.
  async getUTXOs(pubkey: string): Promise<HaskoinUnspentType[]> {
    return (await this.getCoins(pubkey)).filter(isSpendable);
  }

  /** The account's coins, including the ones getUTXOs leaves out because they
   * carry runes or are on hold. Rejects when a rune lookup fails. */
  async getCoins(pubkey: string): Promise<WalletCoin[]> {
    const hdAccount = await getHDAccount(pubkey, this.networkInfo);
    const held = await getHeldCoins(this.networkInfo.name);
    const toCoins = async (
      address: string,
      txCount: number,
      utxos: HaskoinUnspentType[],
    ): Promise<WalletCoin[]> => {
      if (!utxos.length) return [];
      const runes = await getRuneCoins(address, this.networkInfo.name);
      return utxos.map(u => {
        const outpoint = `${u.txid}:${u.index}`;
        const known = runes.outpoints.has(outpoint);
        return {
          ...u,
          carriesRunes: known || runes.incomplete,
          runesUnchecked: !known && runes.incomplete,
          held: held.has(outpoint),
          possibleDust: isPossibleDust(u.value, txCount),
        };
      });
    };
    if (!hdAccount) {
      const address = pubkey.length < 64 ? pubkey : this.getAddress(pubkey);
      // no scan says how used this address is, so it never reads as dust
      return toCoins(address, 0, await this.getAddressUTXOs(address));
    }
    const scan = await this.getHDScan(hdAccount);
    const funded = scan.addresses.filter(a => a.balance > 0);
    const perAddress = await inParallel(funded, async a => {
      const utxos = (await this.getAddressUTXOs(a.address))
        .map(u => ({ ...u, hdPath: a.path, publicKey: a.publicKey }))
        // Fork: an unconfirmed incoming coin isn't spent: its sender can still
        // replace it. Your own unconfirmed change is fine.
        .filter(u => u.block?.height || u.hdPath?.change === 1);
      return toCoins(a.address, a.txCount, utxos);
    });
    return perAddress.flat().sort((a, b) => a.value - b.value);
  }

  /** The account's used addresses, from cache or a fresh gap-limit scan. */
  getHDScan(account: EnkryptAccount): Promise<HDAccountScan> {
    return getHDAccountScan(
      account,
      this.networkInfo,
      addresses => this.getAddressStats(addresses),
      { keepMs: this.scanKeepMs, gapLimit: this.gapLimit },
    );
  }

  /** Where to receive: the first unused receive address of a BIP-84 account. */
  async getReceiveAddress(pubkey: string): Promise<string> {
    const hdAccount = await getHDAccount(pubkey, this.networkInfo);
    if (!hdAccount) return this.getAddress(pubkey);
    return (await this.getHDScan(hdAccount)).nextReceive.address;
  }

  /** Where change goes: the first unused change address of a BIP-84 account,
   * else back to the sending address. */
  async getChangeAddress(
    pubkey: string,
  ): Promise<{ address: string; path?: BTCAddressPath }> {
    const hdAccount = await getHDAccount(pubkey, this.networkInfo);
    if (!hdAccount) return { address: this.getAddress(pubkey) };
    const { nextChange } = await this.getHDScan(hdAccount);
    return { address: nextChange.address, path: nextChange.path };
  }

  /** Transaction counts and balances, many addresses per request when the
   * node allows it. Rejects on any failed lookup. */
  async getAddressStats(addresses: string[]): Promise<AddressStats[]> {
    const toStats = (b: HaskoinBalanceType): AddressStats => {
      if (typeof b?.address !== 'string' || typeof b.txs !== 'number')
        throw new Error('Unexpected balance response');
      return {
        address: b.address,
        txCount: b.txs,
        balance: b.confirmed + b.unconfirmed,
      };
    };
    if (!noBatchNodes.has(this.node)) {
      const results: AddressStats[] = [];
      for (let i = 0; i < addresses.length; i += BATCH_SIZE) {
        const chunk = addresses.slice(i, i + BATCH_SIZE);
        const res = await fetchWithRetry(
          `${this.node}address/balances?addresses=${chunk.join(',')}`,
        );
        if (res.status >= 400 && res.status < 500) {
          noBatchNodes.add(this.node);
          break;
        }
        if (!res.ok) throw new Error(`Balance lookup failed (${res.status})`);
        const balances = await res.json();
        if (!Array.isArray(balances))
          throw new Error('Unexpected balance response');
        results.push(...balances.map(toStats));
      }
      if (!noBatchNodes.has(this.node)) return results;
    }
    return inParallel(addresses, async address => {
      const res = await fetchWithRetry(
        `${this.node}address/${address}/balance`,
      );
      if (!res.ok) throw new Error(`Balance lookup failed (${res.status})`);
      return toStats(await res.json());
    });
  }

  /**
   * Recent full transactions touching any of the addresses, newest first. For
   * the activity list only: a request that still fails after one retry is
   * left out (and logged) rather than emptying the whole list. The node
   * answers bursts with "Service Temporarily Unavailable" now and then.
   */
  async getTransactions(addresses: string[]): Promise<HaskoinTxType[]> {
    const noBatch = noBatchNodes.has(this.node);
    const groups = noBatch
      ? addresses.map(a => [a])
      : Array.from(
          { length: Math.ceil(addresses.length / TX_BATCH_SIZE) },
          (_, i) =>
            addresses.slice(i * TX_BATCH_SIZE, (i + 1) * TX_BATCH_SIZE),
        );
    const lists = await inParallel(groups, async group => {
      const url = noBatch
        ? `${this.node}address/${group[0]}/transactions/full`
        : `${this.node}address/transactions/full?addresses=${group.join(
            ',',
          )}&limit=${TX_LIMIT}`;
      for (let attempt = 0; attempt < 2; attempt++) {
        const txs = await fetch(url)
          .then(res => res.json())
          .catch(() => null);
        if (Array.isArray(txs)) return txs as HaskoinTxType[];
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      return this.getFailedTransactions(group);
    });
    return mergeTransactions(lists);
  }

  /** Addresses whose history couldn't be loaded. */
  protected async getFailedTransactions(
    addresses: string[],
  ): Promise<HaskoinTxType[]> {
    console.warn('Bitcoin activity: a transaction lookup failed', addresses);
    return [];
  }

  async getAddressUTXOs(
    address: string,
  ): Promise<HaskoinUnspentType[]> {
    const res = await fetch(`${this.node}address/${address}/unspent`);
    if (!res.ok) throw new Error(`UTXO lookup failed (HTTP ${res.status})`);
    const utxos = await res.json();
    if (!Array.isArray(utxos)) throw new Error('UTXO lookup failed');
    const futxos = await filterOutOrdinals(
      address,
      this.networkInfo.name,
      utxos as HaskoinUnspentType[],
    );
    futxos.sort((a, b) => {
      return a.value - b.value;
    });
    return futxos;
  }
}
export { API as HaskoinAPI };
export default API;
