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
import { getAddress as getBitcoinAddress } from '../types/bitcoin-network';
import { getHeldCoins } from './coin-holds';
import { markInscriptions } from './filter-ordinals';
import { getLocalAssetCoins } from './asset-coins';
import { getExposedKeys } from '@/libs/exposed-keys';
import { getRuneCoins } from './filter-runes';
import type { Outcome } from '@/providers/common/libs/send/broadcast';
import { BitcoinVerdict, judge, noVerdict, readRefusal } from './broadcast';
import { fetchWithRetry, isHang, request } from './request';
import { withoutSpent } from './spent-coins';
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
/** what the node lists of anything when it isn't given a limit */
const DEFAULT_LIMIT = 100;
const COINS_PAGE = 1000;
// nodes that refused a multi-address request; they get one request per address
const noBatchNodes = new Set<string>();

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
export const mergeTransactions = (
  lists: HaskoinTxType[][],
): HaskoinTxType[] => {
  const byId = new Map<string, HaskoinTxType>();
  lists.flat().forEach(tx => byId.set(tx.txid, tx));
  return [...byId.values()].sort((a, b) => {
    const aPending = !!a.block.mempool;
    if (aPending !== !!b.block.mempool) return aPending ? -1 : 1;
    return b.time - a.time;
  });
};

/** Coins on addresses whose public key is on the chain (see AddressStats.spent). */
export interface ExposedFunds {
  /** sats on such addresses, confirmed and pending */
  sats: number;
  /** how many such addresses hold coins */
  addresses: number;
  /** funded addresses the node couldn't say anything about */
  unchecked: number;
  /** the account has fresh addresses to move them to (a BIP-84 account) */
  hasFreshAddresses: boolean;
}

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
    return request(`${this.node}transaction/${hash}`)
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
    // Fork: a failed lookup rejects, so the assets view and the portfolio
    // show an error instead of a balance of 0. A single address goes through
    // getAddressStats, which on mainnet also falls back to Blockstream.
    if (hdAccount)
      return this.getHDScan(hdAccount).then(scan =>
        scan.addresses.reduce((sum, a) => sum + a.balance, 0).toString(),
      );
    const address = pubkey.length < 64 ? pubkey : this.getAddress(pubkey);
    return this.getAddressStats([address]).then(([stats]) =>
      stats.balance.toString(),
    );
  }
  /** Fork: hands a signed transaction to the network. `mayBeOut`: it may
   * already have been sent. */
  async send(rawtx: string, txid: string, mayBeOut: boolean): Promise<Outcome> {
    return judge(await this.postTransaction(rawtx), mayBeOut, () =>
      this.isKnown(txid),
    );
  }

  /**
   * Fork: only an answer with a txid counts as sent. Upstream took anything
   * without an error field as success, including MEW's 200 "Service
   * Unavailable", so the wallet could report a send that never left. An outage,
   * or Haskoin's own 'server-error' and time-out, says nothing either way.
   */
  protected async postTransaction(rawtx: string): Promise<BitcoinVerdict> {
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
    if (response?.txid) return { kind: 'accepted' };
    const { error, message } = response ?? {};
    if (!error || /server-(error|timeout)/.test(error)) return noVerdict();
    return readRefusal(String(message ?? error));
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
    return withoutSpent(
      this.networkInfo.name,
      await this.getListedCoins(pubkey),
      txid => this.isKnown(txid),
    );
  }

  /** Fork: whether the network has a transaction, waiting or confirmed. */
  protected async isKnown(txid: string): Promise<boolean> {
    return !!(await this.getTransaction(txid));
  }

  private async getListedCoins(pubkey: string): Promise<WalletCoin[]> {
    const hdAccount = await getHDAccount(pubkey, this.networkInfo);
    const [held, localAssets, exposed] = await Promise.all([
      getHeldCoins(this.networkInfo.name),
      getLocalAssetCoins(this.networkInfo.name),
      getExposedKeys(),
    ]);
    const toCoins = async (
      address: string,
      txCount: number,
      keyPublic: boolean,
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
          keyPublic,
          localAsset: localAssets.has(outpoint),
        };
      });
    };
    if (!hdAccount) {
      const address = pubkey.length < 64 ? pubkey : this.getAddress(pubkey);
      const [utxos, [stats]] = await Promise.all([
        this.getAddressUTXOs(address),
        this.getAddressStats([address]),
      ]);
      // no scan says how used this address is, so it never reads as dust
      return toCoins(
        address,
        0,
        !!(await this.keyPublicOf(stats, exposed)),
        utxos,
      );
    }
    const scan = await this.getHDScan(hdAccount);
    const funded = scan.addresses.filter(a => a.balance > 0);
    const perAddress = await inParallel(funded, async a => {
      const keyPublic = !!(await this.keyPublicOf(a, exposed));
      const utxos = (await this.getAddressUTXOs(a.address))
        .map(u => ({ ...u, hdPath: a.path, publicKey: a.publicKey }))
        // Fork: an unconfirmed incoming coin isn't spent: its sender can still
        // replace it. Your own unconfirmed change is fine.
        .filter(u => u.block?.height || u.hdPath?.change === 1);
      return toCoins(a.address, a.txCount, keyPublic, utxos);
    });
    return perAddress.flat().sort((a, b) => a.value - b.value);
  }

  /**
   * Whether an address has spent a coin, for nodes whose balance answer
   * doesn't say (AddressStats.spent undefined). Undefined: can't tell.
   */
  protected async addressHasSpent(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _address: string,
  ): Promise<boolean | undefined> {
    return undefined;
  }

  private async spentOf(stats: AddressStats): Promise<boolean | undefined> {
    if (stats.spent !== undefined) return stats.spent;
    return this.addressHasSpent(stats.address).catch(() => undefined);
  }

  /** Fork (WP12): whether the address's key is out: it has spent, or this
   * wallet gave the key to a site or signed with it off-chain. Undefined:
   * can't tell. */
  private async keyPublicOf(
    stats: AddressStats,
    exposed: Record<string, unknown>,
  ): Promise<boolean | undefined> {
    if (stats.address.toLowerCase() in exposed) return true;
    return this.spentOf(stats);
  }

  /** Whether one address's key is out (see keyPublicOf), for the connect
   * popup; undefined if the node can't tell. */
  async isKeyPublic(address: string): Promise<boolean | undefined> {
    const [exposed, [stats]] = await Promise.all([
      getExposedKeys(),
      this.getAddressStats([address]),
    ]);
    return this.keyPublicOf(stats, exposed);
  }

  /**
   * Fork: coins whose address has already spent, so its public key is on the
   * chain. Hidden behind the address hash, a key resists a future break of
   * elliptic-curve signatures (quantum or otherwise); once published, only
   * moving the coins to an unused address restores that. Uses the balance
   * scan, so it costs no extra requests on Bitcoin. Rejects like getBalance.
   */
  async getExposedFunds(pubkey: string): Promise<ExposedFunds> {
    const hdAccount = await getHDAccount(pubkey, this.networkInfo);
    const stats = hdAccount
      ? (await this.getHDScan(hdAccount)).addresses
      : await this.getAddressStats([
          pubkey.length < 64 ? pubkey : this.getAddress(pubkey),
        ]);
    const funded = stats.filter(a => a.balance > 0);
    const exposed = await getExposedKeys();
    const spent = await inParallel(funded, a => this.keyPublicOf(a, exposed));
    const result: ExposedFunds = {
      sats: 0,
      addresses: 0,
      unchecked: 0,
      hasFreshAddresses: !!hdAccount,
    };
    funded.forEach((a, i) => {
      if (spent[i] === undefined) result.unchecked++;
      else if (spent[i]) {
        result.sats += a.balance;
        result.addresses++;
      }
    });
    return result;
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
    const [scan, exposed] = await Promise.all([
      this.getHDScan(hdAccount),
      getExposedKeys(),
    ]);
    // Fork (WP12): never hand out an unused address whose key is already out
    // (receive #0 after a site read it). The scan's gap limit still covers it.
    const fresh = scan.unusedReceive.find(
      a => !(a.address.toLowerCase() in exposed),
    );
    return (fresh ?? scan.nextReceive).address;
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

  /** Fork (WP11): the unused change addresses of a BIP-84 account, in order,
   * for a transaction with several outputs to yourself. Empty for a
   * single-address account, which has none to give. */
  async getUnusedChangeAddresses(
    pubkey: string,
  ): Promise<{ address: string; path: BTCAddressPath }[]> {
    const hdAccount = await getHDAccount(pubkey, this.networkInfo);
    if (!hdAccount) return [];
    const { unusedChange } = await this.getHDScan(hdAccount);
    return unusedChange.map(a => ({ address: a.address, path: a.path }));
  }

  /** Transaction counts and balances, many addresses per request when the
   * node allows it. Rejects on any failed lookup. */
  async getAddressStats(addresses: string[]): Promise<AddressStats[]> {
    const toStats = (b: HaskoinBalanceType): AddressStats => {
      if (typeof b?.address !== 'string' || typeof b.txs !== 'number')
        throw new Error('Unexpected balance response');
      const balance = b.confirmed + b.unconfirmed;
      return {
        address: b.address,
        txCount: b.txs,
        balance,
        // received counts pending coins too, so anything short of it was spent
        spent:
          typeof b.received === 'number' ? b.received > balance : undefined,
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
          (_, i) => addresses.slice(i * TX_BATCH_SIZE, (i + 1) * TX_BATCH_SIZE),
        );
    const lists = await inParallel(groups, async group => {
      const url = noBatch
        ? `${this.node}address/${group[0]}/transactions/full`
        : `${this.node}address/transactions/full?addresses=${group.join(
            ',',
          )}&limit=${TX_LIMIT}`;
      for (let attempt = 0; attempt < 2; attempt++) {
        const txs = await request(url)
          .then(res => res.json())
          .catch(e => (isHang(e) ? 'hang' : null));
        if (Array.isArray(txs)) return txs as HaskoinTxType[];
        if (txs === 'hang') break;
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

  /**
   * Fork: every coin of an address, page by page. Without a limit the node lists
   * 100 and doesn't say that there are more, so a list of that length or longer
   * is also checked against the number of coins the address has.
   */
  private async getWholeCoinList(
    address: string,
  ): Promise<HaskoinUnspentType[]> {
    const get = async (path: string) => {
      const res = await fetchWithRetry(
        `${this.node}address/${address}/${path}`,
      );
      if (!res.ok) throw new Error(`UTXO lookup failed (HTTP ${res.status})`);
      return res.json();
    };
    const coins = new Map<string, HaskoinUnspentType>();
    let known: number;
    let page: HaskoinUnspentType[];
    do {
      known = coins.size;
      page = await get(`unspent?limit=${COINS_PAGE}&offset=${known}`);
      if (!Array.isArray(page)) throw new Error('UTXO lookup failed');
      // a coin that arrives meanwhile moves the others on by one
      page.forEach(coin => coins.set(`${coin.txid}:${coin.index}`, coin));
    } while (page.length >= DEFAULT_LIMIT && coins.size > known);
    if (coins.size >= DEFAULT_LIMIT) {
      const { utxo } = (await get('balance')) as HaskoinBalanceType;
      if (!(coins.size >= utxo))
        throw new Error(
          `The server listed only ${coins.size} of the ${utxo} coins on ${address}`,
        );
    }
    return [...coins.values()];
  }

  async getAddressUTXOs(address: string): Promise<HaskoinUnspentType[]> {
    const futxos = await markInscriptions(
      address,
      this.networkInfo.name,
      await this.getWholeCoinList(address),
    );
    futxos.sort((a, b) => {
      return a.value - b.value;
    });
    return futxos;
  }
}
export { API as HaskoinAPI };
export default API;
