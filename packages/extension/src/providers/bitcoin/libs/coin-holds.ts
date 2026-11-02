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

// One write at a time: quick toggles would otherwise lose each other's change.
let lastWrite: Promise<unknown> = Promise.resolve();

export const setCoinHeld = (
  networkName: string,
  outpoint: string,
  held: boolean,
): Promise<void> => {
  const write = lastWrite
    .catch(() => undefined)
    .then(async () => {
      const outpoints = await getHeldCoins(networkName);
      if (held) outpoints.add(outpoint);
      else outpoints.delete(outpoint);
      await storage().set(networkName, { outpoints: [...outpoints] });
    });
  lastWrite = write;
  return write;
};
