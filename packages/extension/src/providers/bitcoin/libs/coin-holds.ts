import BrowserStorage from '@/libs/common/browser-storage';
import { InternalStorageNamespace } from '@/types/provider';

// Fork: coins the user chose not to spend, by outpoint (txid:vout). Kept only on
// this device: a restore elsewhere starts with no holds. An entry whose coin was
// spent some other way is just never matched again.

let holdsStorage: BrowserStorage | undefined;
const storage = () =>
  (holdsStorage ??= new BrowserStorage(
    InternalStorageNamespace.bitcoinCoinHolds,
  ));

export const getHeldCoins = async (
  networkName: string,
): Promise<Set<string>> => {
  const stored: { outpoints: string[] } | undefined =
    await storage().get(networkName);
  return new Set(stored?.outpoints ?? []);
};

export const setCoinHeld = async (
  networkName: string,
  outpoint: string,
  held: boolean,
): Promise<void> => {
  await storage().update<{ outpoints: string[] }>(networkName, stored => {
    const others = (stored?.outpoints ?? []).filter(o => o !== outpoint);
    return { outpoints: held ? [...others, outpoint] : others };
  });
};
