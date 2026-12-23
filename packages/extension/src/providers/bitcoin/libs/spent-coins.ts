import BrowserStorage from '@/libs/common/browser-storage';
import { InternalStorageNamespace } from '@/types/provider';

// Fork: the coins this wallet has just spent. A server may list a coin until the
// transaction that spends it is in a block, and a second send that took it again
// would replace the first. So they are left out until their transaction is
// confirmed (the server stops listing them), refused, or gone. Kept on this
// device only.

interface Spend {
  txid: string;
  time: number;
  /** `<txid>:<index>` */
  coins: string[];
}

/** after this long a transaction the network doesn't know isn't coming */
const SETTLED_MS = 10 * 60_000;
/** longer than any node keeps a transaction that isn't confirmed */
const KEEP_MS = 30 * 24 * 60 * 60_000;

let spentStorage: BrowserStorage | undefined;
const storage = () =>
  (spentStorage ??= new BrowserStorage(
    InternalStorageNamespace.bitcoinSpentCoins,
  ));
const change = (network: string, edit: (spends: Spend[]) => Spend[]) =>
  storage().update<{ spends: Spend[] }>(network, stored => ({
    spends: edit(stored?.spends ?? []).filter(
      ({ time }) => time > Date.now() - KEEP_MS,
    ),
  }));

/** Before a transaction leaves the wallet. */
export const noteSpend = async (
  network: string,
  txid: string,
  inputs: { hash: string; index: number }[],
): Promise<void> => {
  const coins = inputs.map(({ hash, index }) => `${hash}:${index}`);
  await change(network, spends => [
    ...spends.filter(s => s.txid !== txid),
    { txid, time: Date.now(), coins },
  ]);
};

/** After it was refused: its coins are free again. */
export const forgetSpend = async (
  network: string,
  txid: string,
): Promise<void> => {
  await change(network, spends => spends.filter(s => s.txid !== txid));
};

/** The coins that no transaction of this wallet is spending. */
export const withoutSpent = async <T extends { txid: string; index: number }>(
  network: string,
  coins: T[],
  /** whether the network has a transaction, waiting or confirmed */
  isThere: (txid: string) => Promise<boolean>,
): Promise<T[]> => {
  const idOf = ({ txid, index }: T) => `${txid}:${index}`;
  const listed = new Set(coins.map(idOf));
  const stored: { spends: Spend[] } | undefined = await storage().get(network);
  const taken = new Set<string>();
  for (const { txid, time, coins: spent } of stored?.spends ?? []) {
    if (!spent.some(id => listed.has(id))) continue;
    // a failed lookup says nothing, so they stay out
    const isGone =
      Date.now() > time + SETTLED_MS &&
      !(await isThere(txid).catch(() => true));
    if (isGone) await forgetSpend(network, txid);
    else spent.forEach(id => taken.add(id));
  }
  return coins.filter(coin => !taken.has(idOf(coin)));
};
