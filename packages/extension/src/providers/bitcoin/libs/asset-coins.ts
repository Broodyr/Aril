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

export const addLocalAssetCoins = async (
  networkName: string,
  outpoints: string[],
): Promise<void> => {
  await storage().update<{ outpoints: string[] }>(networkName, stored => ({
    outpoints: [...new Set([...(stored?.outpoints ?? []), ...outpoints])],
  }));
};

// The splits themselves, by txid. Speed up and Cancel take their fee from the
// end of a transaction (or drop its last output), and in a split the end can
// hold an inscription, so they refuse these until they confirm.
const txKey = (networkName: string) => `${networkName}:splits`;

export const addAssetSplitTx = async (
  networkName: string,
  txid: string,
): Promise<void> => {
  await storage().update<{ txids: string[] }>(txKey(networkName), stored => ({
    txids: [...new Set([...(stored?.txids ?? []), txid])],
  }));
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
