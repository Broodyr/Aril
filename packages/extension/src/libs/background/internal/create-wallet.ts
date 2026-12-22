import type KeyRingBase from '@/libs/keyring/keyring';
import { InternalOnMessageResponse } from '@/types/messenger';
import { Errors, RPCRequestType } from '@enkryptcom/types';
import type { NewWallet } from '@/libs/keyring/client';
import respond from './respond';

const isSameWallet = async (keyring: KeyRingBase, wallet: NewWallet) => {
  const { mnemonic, extraWord } = await keyring
    .getMnemonic(wallet.password)
    .catch(() => ({ mnemonic: null, extraWord: undefined }));
  return (
    mnemonic === wallet.mnemonic &&
    (extraWord || '') === (wallet.extraWord || '')
  );
};

/** Creates or restores the wallet. The page gives the phrase, since it showed
 * it: if this answers with a result, that phrase is the one in use. */
const createWallet = (
  keyring: KeyRingBase,
  message: RPCRequestType,
): Promise<InternalOnMessageResponse> =>
  respond(async () => {
    const [wallet] = (message.params ?? []) as [NewWallet];
    if (!wallet?.mnemonic || !wallet.password)
      throw new Error('background: invalid params for a new wallet');
    try {
      await keyring.init(wallet);
    } catch (e) {
      // the page may ask again if the answer didn't reach it
      if (
        (e as Error).message === Errors.KeyringErrors.MnemonicExists &&
        (await isSameWallet(keyring, wallet))
      )
        return;
      throw e;
    }
  });

export default createWallet;
