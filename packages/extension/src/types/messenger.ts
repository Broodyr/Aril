import type { ProviderName } from './provider';
import type { ProviderError } from '@enkryptcom/types';

/** What the wallet's own pages can ask of the background. Which page may ask
 * what is in `libs/messenger/allowed-calls.ts`. */
export enum InternalMethods {
  getEthereumEncryptionPublicKey = 'enkrypt_eth_encryption_pubkey',
  ethereumDecrypt = 'enkrypt_eth_decrypt',
  sign = 'enkrypt_sign_hash',
  unlock = 'enkrypt_unlock_keyring',
  lock = 'enkrypt_lock_keyring',
  isLocked = 'enkrypt_is_locked_keyring',
  sendToTab = 'enkrypt_sendToTab',
  getNewAccount = 'enkrypt_getNewAccount',
  saveNewAccount = 'enkrypt_saveNewAccount',
  changeNetwork = 'enkrypt_changeNetwork',
  siteDisconnected = 'enkrypt_siteDisconnected',
  createWallet = 'enkrypt_createWallet',
  resetWallet = 'enkrypt_resetWallet',
  revealPhrase = 'enkrypt_revealPhrase',
  importAccount = 'enkrypt_importAccount',
  renameAccount = 'enkrypt_renameAccount',
  deleteAccount = 'enkrypt_deleteAccount',
  waitForFoundAccounts = 'enkrypt_waitForFoundAccounts',
}
/** What the wallet's page scripts ask for themselves, on any page. */
export enum PageMethods {
  getSettings = 'enkrypt_getAllSettings',
  resume = 'enkrypt_resume',
}

/** The page in a tab that a call is about: only that site's, so that nothing
 * reaches another one the tab has moved on to. */
export interface SiteInTab {
  provider: ProviderName;
  tabId: number;
  origin: string;
}
export interface InternalMessage extends Partial<SiteInTab> {
  /** an RPCRequestType as JSON */
  message: string;
}
export interface InternalOnMessageResponse {
  result?: string;
  error?: ProviderError;
}
