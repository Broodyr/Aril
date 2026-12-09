import BrowserStorage from '@/libs/common/browser-storage';
import { InternalStorageNamespace } from '@/types/provider';

// Fork (WP11): the outputs this wallet made to hold an inscription or runes,
// by outpoint (txid:vout). They're locked like any coin the indexers flag, and
// from the moment of broadcast: the wallet's own unconfirmed change is
// spendable, and the ordinals and runes indexers take a while to see a new
// output, so without this record the next send could spend one as plain BTC.
// Kept on this device only; after a restore elsewhere the indexers' view is
// all there is. An entry whose coin was spent is never matched again.

let assetStorage: BrowserStorage | undefined;
const storage = () =>
  (assetStorage ??= new BrowserStorage(
    InternalStorageNamespace.bitcoinAssetCoins,
  ));

export const getLocalAssetCoins = async (
  networkName: string,
): Promise<Set<string>> => {
  const stored: { outpoints: string[] } | undefined =
    await storage().get(networkName);
  return new Set(stored?.outpoints ?? []);
};

let lastWrite: Promise<unknown> = Promise.resolve();

export const addLocalAssetCoins = (
  networkName: string,
  outpoints: string[],
): Promise<void> => {
  const write = lastWrite
    .catch(() => undefined)
    .then(async () => {
      const known = await getLocalAssetCoins(networkName);
      outpoints.forEach(o => known.add(o));
      await storage().set(networkName, { outpoints: [...known] });
    });
  lastWrite = write;
  return write;
};

// The splits themselves, by txid. Speed up and Cancel take their fee from the
// end of a transaction (or drop its last output), and in a split the end can
// hold an inscription, so they refuse these until they confirm.
const txKey = (networkName: string) => `${networkName}:splits`;

export const addAssetSplitTx = (
  networkName: string,
  txid: string,
): Promise<void> => {
  const write = lastWrite
    .catch(() => undefined)
    .then(async () => {
      const stored: { txids: string[] } | undefined = await storage().get(
        txKey(networkName),
      );
      const txids = new Set(stored?.txids ?? []);
      txids.add(txid);
      await storage().set(txKey(networkName), { txids: [...txids] });
    });
  lastWrite = write;
  return write;
};

export const isAssetSplitTx = async (
  networkName: string,
  txid: string,
): Promise<boolean> => {
  const stored: { txids: string[] } | undefined = await storage().get(
    txKey(networkName),
  );
  return !!stored?.txids.includes(txid);
};
