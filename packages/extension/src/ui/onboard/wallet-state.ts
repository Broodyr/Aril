import { defineStore } from 'pinia';
import { ref } from 'vue';
import { Errors } from '@enkryptcom/types';
import { createWallet, NewWallet } from '@/libs/keyring/client';
import PublicKeyRing from '@/libs/keyring/public-keyring';
import { useOnboardStore } from './create-wallet/store';
import { useRestoreStore } from './restore-wallet/store';

// Fork: there is one wallet, and another tab may have made it. This stops the
// setup in this one, and says so if it showed a phrase that is not in use.
export const useWalletState = defineStore('walletState', () => {
  const newWallet = useOnboardStore();
  const restored = useRestoreStore();
  const exists = ref(false);
  const hasUnusedPhrase = ref(false);
  /** this tab asked for its wallet: whether it is the one that exists is for
   * the background to say */
  let isAsked = false;
  let isMade = false;

  const forget = () => {
    newWallet.setMnemonic('');
    newWallet.setPassword('');
    restored.setMnemonic('');
    restored.setPassword('');
    restored.setExtraWord('');
  };

  const stop = () => {
    if (exists.value) return;
    hasUnusedPhrase.value = !isMade && !!newWallet.mnemonic;
    exists.value = true;
    forget();
  };

  const check = async () => {
    const isInitialized = await new PublicKeyRing().isInitialized();
    if (isInitialized && (!isAsked || isMade)) stop();
  };

  /** Makes the wallet and returns true, or stops the setup and returns false.
   * Throws if it failed otherwise; asking again is safe. */
  const create = async (wallet: NewWallet): Promise<boolean> => {
    isAsked = true;
    try {
      await createWallet(wallet);
    } catch (e) {
      if (!(e as Error).message.includes(Errors.KeyringErrors.MnemonicExists))
        throw e;
      stop();
      return false;
    }
    isMade = true;
    forget();
    return true;
  };

  return { exists, hasUnusedPhrase, check, create };
});
