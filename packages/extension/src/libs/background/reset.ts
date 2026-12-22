import Browser from 'webextension-polyfill';
import BrowserStorage from '@/libs/common/browser-storage';
import type KeyRingBase from '@/libs/keyring/keyring';
import openOnboard from '@/libs/utils/open-onboard';
import { PolkadotStorageNamespace } from '@/providers/polkadot/types';
import { InternalStorageNamespace } from '@/types/provider';

// Fork: a reset restarts the add-on, which ends everything that knew the old
// wallet: open pages, scans, timers, connected sites. Whatever they wrote until
// then is cleared by the new background before it does anything else. The note
// that a reset is due is written first, so one that is interrupted goes on at
// the next start.

export const WALLET_NAMESPACES: string[] = [
  ...Object.values(InternalStorageNamespace),
  ...Object.values(PolkadotStorageNamespace),
];
const PENDING = 'pending';
const resetState = () => new BrowserStorage('WalletReset');

const clearWallet = async () => {
  // the keyring first: without it the rest is of no use
  await new BrowserStorage(InternalStorageNamespace.keyring).clear();
  await Promise.all(
    WALLET_NAMESPACES.map(name => new BrowserStorage(name).clear()),
  );
};

export const resetWallet = async (keyring: KeyRingBase): Promise<void> => {
  keyring.lock();
  await resetState().set(PENDING, { since: Date.now() });
  try {
    await keyring.reset(); // after a change under way
    await clearWallet();
  } catch (e) {
    console.error('The reset goes on after the restart', e);
  }
  Browser.runtime.reload();
};

/** At start, before anything reads storage: completes a reset, if one is due. */
export const finishReset = async (): Promise<void> => {
  const state = resetState();
  if (!(await state.get(PENDING))) return;
  await clearWallet();
  await state.remove(PENDING);
  await openOnboard();
};
