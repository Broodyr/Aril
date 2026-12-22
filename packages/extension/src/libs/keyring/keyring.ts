import KeyRing from '@enkryptcom/keyring';
import { InternalStorageNamespace } from '@/types/provider';
import BrowserStorage from '../common/browser-storage';
import { normalizePassword } from './password';
import {
  EnkryptAccount,
  KeyPairAdd,
  KeyRecordAdd,
  MnemonicWithExtraWord,
  SignerType,
  SignOptions,
  WalletType,
} from '@enkryptcom/types';

// Fork: one unlock is meant to last a day's use; the package's default is 30
// minutes. Counted from the last unlock or use of a key.
const LOCK_TIME = 8 * 60 * 60 * 1000;

/** Fork: the background's, and only its: whoever has one can change the wallet.
 * Pages ask it through `libs/keyring/client`, and read the list of accounts
 * with `PublicKeyRing`. */
export class KeyRingBase {
  #keyring: KeyRing;
  constructor() {
    const browserStorage = new BrowserStorage(InternalStorageNamespace.keyring);
    this.#keyring = new KeyRing(browserStorage, LOCK_TIME);
  }
  init(options: {
    mnemonic: string;
    password: string;
    extraWord?: string;
  }): Promise<void> {
    return this.#keyring.init(normalizePassword(options.password), {
      mnemonic: options.mnemonic,
      extraWord: options.extraWord,
    });
  }
  /** Locks and forgets the seed at once, then removes the wallet. */
  reset(): Promise<void> {
    return this.#keyring.reset();
  }
  getNewAccount(options: {
    basePath: string;
    signerType: SignerType;
  }): Promise<EnkryptAccount> {
    return this.#keyring.createKey({
      name: '',
      basePath: options.basePath,
      signerType: options.signerType,
      walletType: WalletType.mnemonic,
    });
  }
  saveNewAccount(options: KeyRecordAdd): Promise<EnkryptAccount> {
    return this.#keyring.createAndSaveKey(options);
  }
  sign(
    hexMessage: `0x${string}`,
    options: SignOptions,
  ): Promise<`0x${string}`> {
    return this.#keyring
      .sign(hexMessage, options)
      .then((hex: string) => hex as `0x${string}`);
  }
  getEthereumEncryptionPublicKey(options: SignOptions): Promise<string> {
    return this.#keyring.getEthereumEncryptionPublicKey(options);
  }
  ethereumDecrypt(
    encryptedMessage: string,
    options: SignOptions,
  ): Promise<string> {
    return this.#keyring.ethereumDecrypt(encryptedMessage, options);
  }
  getKeysArray(): Promise<EnkryptAccount[]> {
    return this.#keyring.getKeysArray();
  }
  getKeysObject(): Promise<{ [key: string]: EnkryptAccount }> {
    return this.#keyring.getKeysObject();
  }
  addKeyPair(account: KeyPairAdd, password: string): Promise<EnkryptAccount> {
    return this.#keyring.addKeyPair(account, normalizePassword(password));
  }
  isLocked(): boolean {
    return this.#keyring.isLocked();
  }
  unlock(password: string): Promise<void> {
    return this.#keyring.unlockMnemonic(normalizePassword(password));
  }
  lock(): void {
    return this.#keyring.lock();
  }
  getMnemonic(password: string): Promise<MnemonicWithExtraWord> {
    return this.#keyring.getMnemonic(normalizePassword(password));
  }
  isInitialized(): Promise<boolean> {
    return this.#keyring.isInitialized();
  }
  renameAccount(address: string, newName: string): Promise<EnkryptAccount> {
    return this.#keyring.renameAccount(address, newName);
  }
  deleteAccount(address: string): Promise<void> {
    return this.#keyring.deleteAccount(address);
  }
}
export default KeyRingBase;
