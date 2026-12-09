import BrowserStorage from '@/libs/common/browser-storage';
import { InternalStorageNamespace, ProviderName } from '@/types/provider';
import type { BaseNetwork } from '@/types/base-network';

// Fork (WP12): the account the owner set aside for dApps. Connect popups pick
// it first and warn before another account with funds behind a still-hidden
// key is connected. One for all EVM chains (they share accounts), one per
// Bitcoin-family network (mainnet and testnet keys differ). Stored as the
// account's keyring address (for Bitcoin, the receive #0 public key).

let dappStorage: BrowserStorage | undefined;
const storage = () =>
  (dappStorage ??= new BrowserStorage(InternalStorageNamespace.dappAccounts));

/** Where a network's dApp account is kept; null where dApps can't use one. */
export const dappAccountKey = (
  network: Pick<BaseNetwork, 'provider' | 'name'>,
): string | null => {
  if (network.provider === ProviderName.ethereum) return 'ethereum';
  if (network.provider === ProviderName.bitcoin) return network.name;
  return null;
};

export const getDappAccount = async (key: string): Promise<string | null> => {
  const stored: { address: string } | null = await storage().get(key);
  return stored?.address ?? null;
};

/** null clears it. */
export const setDappAccount = async (
  key: string,
  address: string | null,
): Promise<void> => {
  if (address === null) await storage().remove(key);
  else await storage().set(key, { address: address.toLowerCase() });
};

export const isDappAccount = (stored: string | null, address: string) =>
  !!stored && stored === address.toLowerCase();
