import { KeyPairAdd, MnemonicWithExtraWord } from '@enkryptcom/types';
import sendUsingInternalMessengers from '@/libs/messenger/internal-messenger';
import { InternalMethods } from '@/types/messenger';

// Fork: what a page can ask of the keyring. Only the background has one, and it
// checks the password itself wherever one is needed.

const call = async <T>(
  method: InternalMethods,
  params: unknown[] = [],
): Promise<T> => {
  const { result, error } = await sendUsingInternalMessengers({
    method,
    params,
  });
  if (error) throw new Error(error.message);
  return JSON.parse(result as string);
};

export interface NewWallet {
  mnemonic: string;
  password: string;
  extraWord?: string;
}

/** Refused if there is a wallet already, unless it is this very one. */
export const createWallet = (wallet: NewWallet): Promise<boolean> =>
  call(InternalMethods.createWallet, [wallet]);

/** Restarts the add-on, so this page closes. Fails only if nothing was reset. */
export const resetWallet = (): Promise<boolean> =>
  call(InternalMethods.resetWallet);

export const unlock = (password: string): Promise<boolean> =>
  call(InternalMethods.unlock, [password]);

/** After an unlock: waits for the scan for more Bitcoin-family accounts, if one
 * is running, and says whether it found any. */
export const waitForFoundAccounts = (): Promise<boolean> =>
  call(InternalMethods.waitForFoundAccounts);

export const revealPhrase = (
  password: string,
): Promise<MnemonicWithExtraWord> =>
  call(InternalMethods.revealPhrase, [password]);

export const importAccount = (
  account: KeyPairAdd,
  password: string,
): Promise<unknown> => call(InternalMethods.importAccount, [account, password]);

export const renameAccount = (
  address: string,
  name: string,
): Promise<unknown> => call(InternalMethods.renameAccount, [address, name]);

export const deleteAccount = (address: string): Promise<unknown> =>
  call(InternalMethods.deleteAccount, [address]);
