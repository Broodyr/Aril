import BrowserStorage from '@/libs/common/browser-storage';
import { InternalStorageNamespace } from '@/types/provider';

// Fork (WP12): addresses whose public key this wallet gave out somewhere the
// chain doesn't show: to a site (btc_getPublicKey), in a signed message or
// typed data, in a PSBT a site may never broadcast, or (EVM) in any signed
// transaction, which covers chains where the nonce doesn't show it yet.
// Bitcoin counts these like an address that has spent (WP4-G): the warning,
// Move, and the next receive address all see them. EVM uses them to tell
// whether an account's key is still hidden. Kept on this device only.

export type ExposedVia =
  | 'site-key' // a site read the key (btc_getPublicKey)
  | 'message' // signed a message for a site
  | 'typed-data' // signed typed data (EVM permits, logins)
  | 'psbt' // signed a site's PSBT
  | 'transaction'; // signed a transaction (EVM)

export interface ExposedKey {
  via: ExposedVia;
  domain?: string;
  at: number;
}

const KEY = 'addresses';

let exposedStorage: BrowserStorage | undefined;
const storage = () =>
  (exposedStorage ??= new BrowserStorage(InternalStorageNamespace.exposedKeys));

const norm = (address: string) => address.trim().toLowerCase();

/** Every recorded address (lowercase) with how its key got out first. */
export const getExposedKeys = async (): Promise<Record<string, ExposedKey>> => {
  const stored: { entries: Record<string, ExposedKey> } | null =
    await storage().get(KEY);
  return stored?.entries ?? {};
};

export const isKeyExposed = async (address: string): Promise<boolean> =>
  norm(address) in (await getExposedKeys());

let lastWrite: Promise<unknown> = Promise.resolve();

/** Records an address; the first way its key got out is kept. Never throws:
 * a failed write must not fail the signature it follows. */
export const recordExposedKey = (
  address: string,
  via: ExposedVia,
  domain?: string,
): Promise<void> => {
  const write = lastWrite
    .catch(() => undefined)
    .then(async () => {
      if (!address) return;
      const entries = await getExposedKeys();
      if (entries[norm(address)]) return;
      entries[norm(address)] = {
        via,
        at: Date.now(),
        ...(domain && { domain }),
      };
      await storage().set(KEY, { entries });
    })
    .catch(e => console.error('Could not record an exposed key', e));
  lastWrite = write;
  return write;
};
