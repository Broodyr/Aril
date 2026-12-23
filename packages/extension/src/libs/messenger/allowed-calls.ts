import { InternalMethods } from '@/types/messenger';
import type { WalletPage } from './senders';

/** Which of the wallet's pages may make which call: only those that need it.
 * `action.html` is the wallet itself, `onboard.html` the setup, and
 * `index.html` the popups that sites open. */
export const ALLOWED_CALLS: Record<InternalMethods, readonly WalletPage[]> = {
  [InternalMethods.createWallet]: ['onboard.html'],

  [InternalMethods.unlock]: ['action.html', 'index.html'],
  // also behind "I forgot my password"
  [InternalMethods.resetWallet]: ['action.html', 'index.html'],
  [InternalMethods.sign]: ['action.html', 'index.html'],

  [InternalMethods.ethereumDecrypt]: ['index.html'],
  [InternalMethods.getEthereumEncryptionPublicKey]: ['index.html'],

  [InternalMethods.lock]: ['action.html'],
  [InternalMethods.isLocked]: ['action.html'],
  [InternalMethods.revealPhrase]: ['action.html'],
  [InternalMethods.importAccount]: ['action.html'],
  [InternalMethods.renameAccount]: ['action.html'],
  [InternalMethods.deleteAccount]: ['action.html'],
  [InternalMethods.getNewAccount]: ['action.html'],
  [InternalMethods.saveNewAccount]: ['action.html'],
  [InternalMethods.waitForFoundAccounts]: ['action.html'],
  [InternalMethods.changeNetwork]: ['action.html'],
  [InternalMethods.sendToTab]: ['action.html'],
  [InternalMethods.siteDisconnected]: ['action.html'],
};

export const isAllowed = (page: WalletPage, method: unknown): boolean =>
  Object.values(InternalMethods).includes(method as InternalMethods) &&
  ALLOWED_CALLS[method as InternalMethods].includes(page);
