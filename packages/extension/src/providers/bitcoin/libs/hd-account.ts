import { BTCAddressPath, EnkryptAccount, SignerType } from '@enkryptcom/types';
import { deriveChildPublicKey } from '@enkryptcom/signer-bitcoin';
import BrowserStorage from '@/libs/common/browser-storage';
import { getExposedKeys } from '@/libs/exposed-keys';
import PublicKeyRing from '@/libs/keyring/public-keyring';
import { InternalStorageNamespace } from '@/types/provider';
import { BitcoinNetworkInfo } from '../types';
import { getAddress } from '../types/bitcoin-network';

// Fork: a BTC account is a BIP-84 account (m/84'/0'/<n>'), with a receive
// chain and a change chain. Which addresses are in use is discovered from the
// chain with the standard gap limit, so any BIP-84 wallet restores the same
// coins from the seed alone. The stored state is only a cache of how far each
// chain is used; losing it costs a longer scan, never funds.

/** Unused addresses in a row that end a chain (BIP-44). */
export const GAP_LIMIT = 20;
const SCAN_TTL_MS = 20_000;

export interface AddressStats {
  address: string;
  /** confirmed and mempool transactions */
  txCount: number;
  /** confirmed + unconfirmed, in sats */
  balance: number;
  /**
   * The address has spent a coin (confirmed or pending), so its public key is
   * on the chain and its other coins no longer sit behind the address hash.
   * Undefined when the node's answer doesn't say.
   */
  spent?: boolean;
}

export interface HDAddress extends AddressStats {
  path: BTCAddressPath;
  publicKey: string;
}

export interface HDAccountScan {
  /** used addresses of both chains, plus the first unused one of each */
  addresses: HDAddress[];
  /** first unused receive address */
  nextReceive: HDAddress;
  /** first unused change address */
  nextChange: HDAddress;
  /** the unused change addresses after the last used one, in order (up to
   * the gap limit): a transaction with several outputs to yourself (WP11)
   * gives each its own, and restore still finds them all */
  unusedChange: HDAddress[];
  /** the unused receive addresses after the last used one, in order: the
   * next receive address skips one whose key a site already holds (WP12) */
  unusedReceive: HDAddress[];
}

export type StatsFetcher = (addresses: string[]) => Promise<AddressStats[]>;

/** highest used index per chain, -1 if none: [receive, change] */
type LastUsed = [number, number];

const childKeys = new Map<string, string>();
const childPublicKey = (xpub: string, path: BTCAddressPath): string => {
  const id = `${xpub}/${path.change}/${path.index}`;
  let key = childKeys.get(id);
  if (!key) {
    key = deriveChildPublicKey(xpub, path.change, path.index);
    childKeys.set(id, key);
  }
  return key;
};

/**
 * Walks both chains from index 0 until GAP_LIMIT unused addresses follow the
 * last used one. knownLastUsed (from the cache) only sizes the first request:
 * every address up to it is still checked, because balances are needed anyway.
 * Lookup errors propagate: treating a failed lookup as "unused" would end a
 * chain early and hide coins.
 */
export const scanHDAccount = async (options: {
  extendedPublicKey: string;
  networkInfo: BitcoinNetworkInfo;
  fetchStats: StatsFetcher;
  knownLastUsed?: LastUsed;
  gapLimit?: number;
}): Promise<{ scan: HDAccountScan; lastUsed: LastUsed }> => {
  const { extendedPublicKey, networkInfo, fetchStats } = options;
  const gapLimit = options.gapLimit ?? GAP_LIMIT;
  const lastUsed: LastUsed = options.knownLastUsed
    ? [...options.knownLastUsed]
    : [-1, -1];
  const chains: HDAddress[][] = [[], []];
  for (const change of [0, 1] as const) {
    const chain = chains[change];
    for (;;) {
      const end = lastUsed[change] + gapLimit; // inclusive
      const batch: HDAddress[] = [];
      for (let index = chain.length; index <= end; index++) {
        const path = { change, index };
        const publicKey = childPublicKey(extendedPublicKey, path);
        batch.push({
          path,
          publicKey,
          address: getAddress(publicKey, networkInfo),
          txCount: 0,
          balance: 0,
        });
      }
      if (!batch.length) break;
      const stats = new Map(
        (await fetchStats(batch.map(a => a.address))).map(s => [s.address, s]),
      );
      for (const entry of batch) {
        const found = stats.get(entry.address);
        if (!found) throw new Error(`No data for ${entry.address}`);
        entry.txCount = found.txCount;
        entry.balance = found.balance;
        entry.spent = found.spent;
        chain.push(entry);
        if (entry.txCount > 0)
          lastUsed[change] = Math.max(lastUsed[change], entry.path.index);
      }
      if (lastUsed[change] + gapLimit <= end) break;
    }
  }
  const [receive, change] = chains;
  const nextReceive = receive[lastUsed[0] + 1];
  const nextChange = change[lastUsed[1] + 1];
  return {
    scan: {
      addresses: [
        ...receive.filter(a => a.txCount > 0),
        nextReceive,
        ...change.filter(a => a.txCount > 0),
        nextChange,
      ],
      nextReceive,
      nextChange,
      unusedChange: change.slice(lastUsed[1] + 1),
      unusedReceive: receive.slice(lastUsed[0] + 1),
    },
    lastUsed,
  };
};

let hdStorage: BrowserStorage | undefined;
const storage = () =>
  (hdStorage ??= new BrowserStorage(InternalStorageNamespace.bitcoinHDState));
const storageKey = (networkInfo: BitcoinNetworkInfo, xpub: string) =>
  `${networkInfo.name}:${xpub}`;

/** Only ever moves forward: a scan that started before a broadcast must not
 * take back the change address the broadcast used. */
const saveLastUsed = (key: string, lastUsed: LastUsed) =>
  storage().update<{ lastUsed: LastUsed }>(key, stored => ({
    lastUsed: [
      Math.max(stored?.lastUsed[0] ?? -1, lastUsed[0]),
      Math.max(stored?.lastUsed[1] ?? -1, lastUsed[1]),
    ],
  }));

const recentScans = new Map<
  string,
  { at: number; promise: Promise<HDAccountScan> }
>();

/**
 * Scan with the stored cache, shared between callers for a few seconds (a
 * view asks for the balance, coins and activity of the same account at once).
 */
export const getHDAccountScan = (
  account: EnkryptAccount,
  networkInfo: BitcoinNetworkInfo,
  fetchStats: StatsFetcher,
  options: { keepMs?: number; gapLimit?: number } = {},
): Promise<HDAccountScan> => {
  const keepMs = options.keepMs ?? SCAN_TTL_MS;
  const xpub = account.extendedPublicKey!;
  const key = storageKey(networkInfo, xpub);
  const recent = recentScans.get(key);
  if (recent && Date.now() - recent.at < keepMs) return recent.promise;
  const promise = (async () => {
    const cached: { lastUsed: LastUsed } | undefined = await storage().get(key);
    const { scan, lastUsed } = await scanHDAccount({
      extendedPublicKey: xpub,
      networkInfo,
      fetchStats,
      knownLastUsed: cached?.lastUsed,
      gapLimit: options.gapLimit,
    });
    await saveLastUsed(key, lastUsed);
    return scan;
  })();
  recentScans.set(key, { at: Date.now(), promise });
  promise.catch(() => recentScans.delete(key));
  return promise;
};

/** After a broadcast: the next lookup should see it. */
export const forgetHDScan = (
  account: EnkryptAccount,
  networkInfo: BitcoinNetworkInfo,
): void => {
  recentScans.delete(storageKey(networkInfo, account.extendedPublicKey!));
};

/**
 * Called after a broadcast that paid change to path, so the next send picks a
 * new change address even before the indexer has seen this transaction.
 */
export const markHDAddressUsed = async (
  account: EnkryptAccount,
  networkInfo: BitcoinNetworkInfo,
  path: BTCAddressPath,
): Promise<void> => {
  const key = storageKey(networkInfo, account.extendedPublicKey!);
  recentScans.delete(key);
  await saveLastUsed(
    key,
    path.change === 0 ? [path.index, -1] : [-1, path.index],
  );
};

/** Without asking a server: the first receive address after those that were
 * used when the account was last scanned, skipping any whose key is out. */
export const getLikelyReceiveAddress = async (
  account: EnkryptAccount,
  networkInfo: BitcoinNetworkInfo,
): Promise<string> => {
  const xpub = account.extendedPublicKey!;
  const stored: { lastUsed: LastUsed } | null = await storage().get(
    storageKey(networkInfo, xpub),
  );
  const exposed = await getExposedKeys();
  const next = (stored?.lastUsed[0] ?? -1) + 1;
  const addressAt = (index: number) =>
    getAddress(childPublicKey(xpub, { change: 0, index }), networkInfo);
  for (let index = next; index < next + GAP_LIMIT; index++)
    if (!(addressAt(index).toLowerCase() in exposed)) return addressAt(index);
  return addressAt(next);
};

/** BIP-44 account discovery: whether the account's receive chain has any
 * history within the gap limit. */
export const isHDAccountUsed = async (
  extendedPublicKey: string,
  networkInfo: BitcoinNetworkInfo,
  fetchStats: StatsFetcher,
): Promise<boolean> => {
  const addresses = Array.from({ length: GAP_LIMIT }, (_, index) =>
    getAddress(
      childPublicKey(extendedPublicKey, { change: 0, index }),
      networkInfo,
    ),
  );
  const stats = await fetchStats(addresses);
  return stats.some(s => s.txCount > 0);
};

/** The BIP-84 account behind a BTC public key, or behind its address on this
 * network (the activity view passes addresses), if there is one. */
export const getHDAccount = async (
  pubkeyOrAddress: string,
  networkInfo: BitcoinNetworkInfo,
): Promise<EnkryptAccount | null> => {
  const accounts = await new PublicKeyRing().getAccounts([
    SignerType.secp256k1btc,
  ]);
  return (
    accounts.find(
      a =>
        a.extendedPublicKey &&
        (a.address === pubkeyOrAddress ||
          getAddress(a.address, networkInfo) === pubkeyOrAddress),
    ) ?? null
  );
};
