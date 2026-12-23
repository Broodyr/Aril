import {
  Errors,
  SignerInterface,
  SignerType,
  SignOptions,
  EnkryptAccount,
  KeyRecordAdd,
  HWwalletType,
  KeyPairAdd,
  WalletType,
  KeyPair,
  MnemonicWithExtraWord,
} from "@enkryptcom/types";
import { Storage } from "@enkryptcom/storage";
import { entropyToMnemonic, generateMnemonic, mnemonicToEntropy } from "bip39";
import { hexToBuffer, encrypt, decrypt, utf8ToHex } from "@enkryptcom/utils";
import { PolkadotSigner } from "@enkryptcom/signer-polkadot";
import { EthereumSigner } from "@enkryptcom/signer-ethereum";
import { BitcoinSigner } from "@enkryptcom/signer-bitcoin";
import { KadenaSigner } from "@enkryptcom/signer-kadena";
import assert from "assert";
import configs from "./configs";
import { isBTCAccountBasePath, pathParser } from "./utils";

type Accounts = { [address: string]: EnkryptAccount };

/** What a page may know of the keyring: the public list of accounts, and
 * whether there is a wallet. */
class KeyRingReader {
  #storage: Pick<Storage, "get">;

  constructor(storage: Pick<Storage, "get">) {
    this.#storage = storage;
  }

  async isInitialized(): Promise<boolean> {
    return !!(await this.#storage.get(configs.STORAGE_KEYS.ENCRYPTED_MNEMONIC));
  }

  async getKeysObject(): Promise<Accounts> {
    return (await this.#storage.get(configs.STORAGE_KEYS.KEY_INFO)) ?? {};
  }

  async getKeysArray(): Promise<EnkryptAccount[]> {
    return Object.values(await this.getKeysObject());
  }
}

/** Only the background has one of these: it is what holds the seed. */
class KeyRing extends KeyRingReader {
  #storage: Storage;

  #isLocked: boolean;

  #signers: Record<string, SignerInterface>;

  #mnemonic: MnemonicWithExtraWord;

  #privkeys: Record<string, string>;

  #autoLock: ReturnType<typeof setTimeout>;

  /** counts the locks, so that an unlock under way doesn't undo one */
  #locks = 0;

  /** counts what happened to the imported keys, so that an unlock under way
   * doesn't bring back how they were */
  #keyChanges = 0;

  #lastChange: Promise<unknown> = Promise.resolve();

  readonly autoLockTime: number;

  constructor(storage: Storage, locktime = 30 * 60 * 1000) {
    super(storage);
    this.#storage = storage;
    this.#isLocked = true;
    this.autoLockTime = locktime;
    this.#privkeys = {};
    this.#signers = {
      [SignerType.secp256k1]: new EthereumSigner(),
      [SignerType.ecdsa]: new PolkadotSigner(SignerType.ecdsa),
      [SignerType.ed25519]: new PolkadotSigner(SignerType.ed25519),
      [SignerType.sr25519]: new PolkadotSigner(SignerType.sr25519),
      [SignerType.secp256k1btc]: new BitcoinSigner(),
      [SignerType.ed25519kda]: new KadenaSigner(),
      [SignerType.ed25519sol]: new KadenaSigner(),
    };
  }

  /** One change at a time: they read and write several entries that belong
   * together. */
  #change<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.#lastChange.then(fn);
    this.#lastChange = run.catch(() => undefined);
    return run;
  }

  async init(
    password: string,
    {
      strength = configs.MNEMONIC_STRENGTH,
      mnemonic = generateMnemonic(strength),
      extraWord = undefined,
    }: { strength?: number; mnemonic?: string; extraWord?: string } = {},
  ): Promise<void> {
    const keys = configs.STORAGE_KEYS;
    return this.#change(async () => {
      const assertNoWallet = (stored: unknown) =>
        assert(!stored, Errors.KeyringErrors.MnemonicExists);
      assertNoWallet(await this.#storage.get(keys.ENCRYPTED_MNEMONIC));
      assert(password, Errors.KeyringErrors.NoPassword);
      const entropy = hexToBuffer(mnemonicToEntropy(mnemonic));
      const encrypted = await encrypt(entropy, password);
      const encryptedExtraWord = extraWord
        ? await encrypt(hexToBuffer(utf8ToHex(extraWord)), password)
        : null;
      // The phrase goes last: until it is there, there is no wallet. Anything
      // found before that is left from one that can't be unlocked any more.
      await this.#storage.remove(keys.KEY_INFO);
      await this.#storage.remove(keys.PATH_INDEXES);
      await this.#storage.remove(keys.ENCRYPTED_PRIVKEYS);
      await this.#storage.remove(keys.DELETED_PRIVKEYS);
      if (encryptedExtraWord)
        await this.#storage.set(keys.ENCRYPTED_EXTRA_WORD, encryptedExtraWord);
      else await this.#storage.remove(keys.ENCRYPTED_EXTRA_WORD);
      await this.#storage.update(keys.ENCRYPTED_MNEMONIC, (stored) => {
        assertNoWallet(stored);
        return encrypted;
      });
    });
  }

  #resetTimeout(): void {
    clearTimeout(this.#autoLock);
    if (this.autoLockTime === 0) return; // never lock by itself
    this.#autoLock = setTimeout(() => this.lock(), this.autoLockTime);
  }

  async #getPathIndex(basePath: string): Promise<number> {
    const pathIndexes =
      (await this.#storage.get(configs.STORAGE_KEYS.PATH_INDEXES)) || {};
    // the accounts count too: the index is written after its account, so it
    // stays behind if the browser is closed in between
    const used = (await this.getKeysArray())
      .filter((account) => account.basePath === basePath)
      .map((account) => account.pathIndex);
    return Math.max(pathIndexes[basePath] ?? -1, ...used) + 1;
  }

  async #getMnemonic(password: string): Promise<MnemonicWithExtraWord> {
    const encrypted = await this.#storage.get(
      configs.STORAGE_KEYS.ENCRYPTED_MNEMONIC,
    );
    assert(encrypted, Errors.KeyringErrors.NotInitialized);
    const decryptedEntropy = await decrypt(encrypted, password);
    const encryptedExtraWord = await this.#storage.get(
      configs.STORAGE_KEYS.ENCRYPTED_EXTRA_WORD,
    );
    const decryptedMnemonic = entropyToMnemonic(decryptedEntropy);
    if (encryptedExtraWord) {
      const decryptedExtraWord = await decrypt(encryptedExtraWord, password);
      return {
        mnemonic: decryptedMnemonic,
        extraWord: decryptedExtraWord.toString("utf8"),
      };
    }
    return {
      mnemonic: decryptedMnemonic,
    };
  }

  async unlockMnemonic(password: string): Promise<void> {
    const locks = this.#locks;
    let changes: number;
    let mnemonic: MnemonicWithExtraWord;
    let privkeys: Record<string, string>;
    do {
      changes = this.#keyChanges;
      [mnemonic, privkeys] = await Promise.all([
        this.#getMnemonic(password),
        this.#getPrivateKeys(password),
      ]);
      // locked, or reset, while this was reading the phrase
      assert(locks === this.#locks, Errors.KeyringErrors.Locked);
    } while (changes !== this.#keyChanges);
    this.#mnemonic = mnemonic;
    this.#privkeys = privkeys;
    this.#isLocked = false;
    this.#resetTimeout();
    this.#dropDeletedKeys(password);
  }

  async getMnemonic(password: string): Promise<MnemonicWithExtraWord> {
    const mnemonic = await this.#getMnemonic(password);
    this.#dropDeletedKeys(password);
    return mnemonic;
  }

  async createKey(key: KeyRecordAdd): Promise<EnkryptAccount> {
    assert(!this.#isLocked, Errors.KeyringErrors.Locked);
    this.#resetTimeout();
    const mnemonic = this.#mnemonic;
    const nextIndex = await this.#getPathIndex(key.basePath);
    let keypair: KeyPair;
    if (key.walletType === WalletType.privkey) {
      keypair = {
        privateKey: "", // we will manually set these
        publicKey: "",
        address: "",
      };
    } else {
      keypair = await this.#signers[key.signerType].generate(
        mnemonic,
        pathParser(key.basePath, nextIndex, key.signerType),
      );
    }
    const account: EnkryptAccount = {
      address: keypair.address,
      basePath: key.basePath,
      name: key.name,
      pathIndex: nextIndex,
      publicKey: keypair.publicKey,
      signerType: key.signerType,
      walletType: key.walletType,
      isHardware: false,
    };
    if (
      key.walletType === WalletType.mnemonic &&
      isBTCAccountBasePath(key.basePath, key.signerType)
    ) {
      account.extendedPublicKey = await (
        this.#signers[SignerType.secp256k1btc] as BitcoinSigner
      ).getExtendedPublicKey(mnemonic, `${key.basePath}/${nextIndex}'`);
    }
    return account;
  }

  async createAndSaveKey(key: KeyRecordAdd): Promise<EnkryptAccount> {
    return this.#change(async () => {
      const keyRecord = await this.createKey(key);
      await this.#saveKeyRecord(keyRecord);
      return keyRecord;
    });
  }

  async #saveKeyRecord(keyRecord: EnkryptAccount): Promise<void> {
    await this.#storage.update<Accounts>(
      configs.STORAGE_KEYS.KEY_INFO,
      (accounts) => {
        assert(
          !accounts?.[keyRecord.address],
          Errors.KeyringErrors.AddressExists,
        );
        return { ...accounts, [keyRecord.address]: keyRecord };
      },
    );
    await this.#storage.update<Record<string, number>>(
      configs.STORAGE_KEYS.PATH_INDEXES,
      (indexes) => ({ ...indexes, [keyRecord.basePath]: keyRecord.pathIndex }),
    );
  }

  async sign(msgHash: string, options: SignOptions): Promise<string> {
    assert(!this.#isLocked, Errors.KeyringErrors.Locked);
    this.#resetTimeout();
    assert(
      !Object.values(HWwalletType).includes(
        options.walletType as unknown as HWwalletType,
      ),
      Errors.KeyringErrors.CannotUseKeyring,
    );
    let keypair: KeyPair;
    if (options.walletType === WalletType.privkey) {
      const pubKey = (await this.getKeysArray()).find(
        (i) =>
          i.basePath === options.basePath && i.pathIndex === options.pathIndex,
      ).publicKey;
      keypair = {
        privateKey: this.#privkeys[options.pathIndex.toString()],
        publicKey: pubKey,
      };
    } else {
      keypair = await this.#signers[options.signerType].generate(
        this.#mnemonic,
        pathParser(
          options.basePath,
          options.pathIndex,
          options.signerType,
          options.addressPath,
        ),
      );
    }
    return this.#signers[options.signerType].sign(msgHash, keypair);
  }

  async getEthereumEncryptionPublicKey(options: SignOptions): Promise<string> {
    assert(!this.#isLocked, Errors.KeyringErrors.Locked);
    this.#resetTimeout();
    assert(
      !Object.values(HWwalletType).includes(
        options.walletType as unknown as HWwalletType,
      ),
      Errors.KeyringErrors.CannotUseKeyring,
    );
    assert(
      options.signerType === SignerType.secp256k1,
      Errors.KeyringErrors.EnckryptDecryptNotSupported,
    );
    const keypair = await this.#signers[options.signerType].generate(
      this.#mnemonic,
      pathParser(options.basePath, options.pathIndex, options.signerType),
    );
    return (
      this.#signers[options.signerType] as EthereumSigner
    ).getEncryptionPublicKey(keypair);
  }

  async ethereumDecrypt(
    encryptedMessage: string,
    options: SignOptions,
  ): Promise<string> {
    assert(!this.#isLocked, Errors.KeyringErrors.Locked);
    this.#resetTimeout();
    assert(
      !Object.values(HWwalletType).includes(
        options.walletType as unknown as HWwalletType,
      ),
      Errors.KeyringErrors.CannotUseKeyring,
    );
    assert(
      options.signerType === SignerType.secp256k1,
      Errors.KeyringErrors.EnckryptDecryptNotSupported,
    );
    const keypair = await this.#signers[options.signerType].generate(
      this.#mnemonic,
      pathParser(options.basePath, options.pathIndex, options.signerType),
    );
    return (this.#signers[options.signerType] as EthereumSigner).decrypt(
      encryptedMessage,
      keypair,
    );
  }

  async renameAccount(
    address: string,
    newName: string,
  ): Promise<EnkryptAccount> {
    return this.#change(async () => {
      const accounts = await this.#storage.update<Accounts>(
        configs.STORAGE_KEYS.KEY_INFO,
        (stored) => {
          assert(stored?.[address], Errors.KeyringErrors.AddressDoesntExists);
          return {
            ...stored,
            [address]: { ...stored[address], name: newName },
          };
        },
      );
      return accounts![address];
    });
  }

  /** Deletes an imported account. Its key goes from memory at once. In storage
   * all keys are encrypted together, so there it goes with the next step that
   * has the password. */
  async deleteAccount(address: string): Promise<void> {
    const check = (accounts: Accounts | null): EnkryptAccount => {
      const account = accounts?.[address];
      assert(account, Errors.KeyringErrors.AddressDoesntExists);
      assert(
        account.walletType !== WalletType.mnemonic,
        Errors.KeyringErrors.CantRemoveMnemonicAddress,
      );
      return account;
    };
    await this.#change(async () => {
      const { walletType, pathIndex } = check(await this.getKeysObject());
      // first: if the browser closes before the account is gone, the account
      // stays and so does its key
      if (walletType === WalletType.privkey)
        await this.#storage.update<number[]>(
          configs.STORAGE_KEYS.DELETED_PRIVKEYS,
          (deleted) => [...new Set(deleted ?? []).add(pathIndex)],
        );
      await this.#storage.update<Accounts>(
        configs.STORAGE_KEYS.KEY_INFO,
        (stored) => {
          check(stored);
          const { [address]: _deleted, ...others } = stored!;
          return others;
        },
      );
      if (walletType === WalletType.privkey) {
        delete this.#privkeys[pathIndex];
        this.#keyChanges += 1;
      }
    });
  }

  async #getDeletedKeys(): Promise<number[]> {
    return (
      (await this.#storage.get(configs.STORAGE_KEYS.DELETED_PRIVKEYS)) ?? []
    );
  }

  /** Takes the keys of deleted accounts out of these. Only what was recorded as
   * deleted: a key without an account isn't enough, because the list of
   * accounts could be what is missing. */
  async #withoutDeleted(
    keys: Record<string, string>,
    deleted: number[],
  ): Promise<Record<string, string>> {
    const inUse = (await this.getKeysArray())
      .filter((account) => account.walletType === WalletType.privkey)
      .map((account) => account.pathIndex);
    return Object.fromEntries(
      Object.entries(keys).filter(
        ([index]) =>
          !deleted.includes(Number(index)) || inUse.includes(Number(index)),
      ),
    );
  }

  /** After the keys were stored without these. */
  async #forgetDeleted(done: number[]): Promise<void> {
    await this.#storage.update<number[]>(
      configs.STORAGE_KEYS.DELETED_PRIVKEYS,
      (deleted) => {
        const left = (deleted ?? []).filter((index) => !done.includes(index));
        return left.length ? left : null;
      },
    );
  }

  /** Nobody waits for this. What fails or is cut short is done the next time
   * the password is there. */
  #dropDeletedKeys(password: string): void {
    this.#change(async () => {
      const deleted = await this.#getDeletedKeys();
      if (!deleted.length) return;
      const stored = await this.#getPrivateKeys(password);
      const left = await this.#withoutDeleted(stored, deleted);
      const gone = Object.keys(stored).filter((index) => !(index in left));
      gone.forEach((index) => delete this.#privkeys[index]);
      if (gone.length) await this.#setPrivateKeys(left, password);
      this.#keyChanges += 1;
      await this.#forgetDeleted(deleted);
    }).catch((e) =>
      console.error("Removing the keys of deleted accounts failed", e),
    );
  }

  async #setPrivateKeys(
    keys: Record<string, string>,
    keyringPassword: string,
  ): Promise<void> {
    const name = configs.STORAGE_KEYS.ENCRYPTED_PRIVKEYS;
    if (!Object.keys(keys).length) {
      await this.#storage.remove(name);
      return;
    }
    const encrypted = await encrypt(
      Buffer.from(JSON.stringify(keys), "utf-8"),
      keyringPassword,
    );
    await this.#storage.set(name, encrypted);
  }

  async #getPrivateKeys(
    keyringPassword: string,
  ): Promise<Record<string, string>> {
    const encrypted = await this.#storage.get(
      configs.STORAGE_KEYS.ENCRYPTED_PRIVKEYS,
    );
    if (!encrypted) return {};
    const decrypted = await decrypt(encrypted, keyringPassword);
    return JSON.parse(decrypted.toString("utf-8"));
  }

  async addKeyPair(
    keyPair: KeyPairAdd,
    keyringPassword: string,
  ): Promise<EnkryptAccount> {
    return this.#change(async () => {
      const address = keyPair.address.toLowerCase();
      assert(
        !(await this.getKeysArray()).some(
          (account) => account.address.toLowerCase() === address,
        ),
        Errors.KeyringErrors.AddressExists,
      );
      const locks = this.#locks;
      const kpAcc = await this.createKey({
        basePath: configs.PRIVEY_BASE_PATH,
        name: keyPair.name,
        signerType: keyPair.signerType,
        walletType: WalletType.privkey,
      });
      kpAcc.address = keyPair.address;
      kpAcc.publicKey = keyPair.publicKey;
      // the password is only checked by the phrase when this is the first key,
      // and a key under another password would stop the wallet from unlocking
      await this.#getMnemonic(keyringPassword);
      const stored = await this.#getPrivateKeys(keyringPassword);
      const deleted = await this.#getDeletedKeys();
      // A key can be there without its account: one that was deleted, or whose
      // import was interrupted. Its place isn't used again, and neither is one
      // that is recorded as deleted: the new key would go with it.
      while (stored[kpAcc.pathIndex] || deleted.includes(kpAcc.pathIndex))
        kpAcc.pathIndex += 1;
      const allKeys = {
        ...(await this.#withoutDeleted(stored, deleted)),
        [kpAcc.pathIndex]: keyPair.privateKey,
      };
      await this.#setPrivateKeys(allKeys, keyringPassword);
      await this.#saveKeyRecord(kpAcc);
      // not into a keyring that was locked meanwhile
      if (locks === this.#locks) this.#privkeys = allKeys;
      this.#keyChanges += 1;
      // the account is there: a failure here leaves something to do later
      if (deleted.length)
        await this.#forgetDeleted(deleted).catch(console.error);
      return kpAcc;
    });
  }

  /** Locks at once, and clears storage after the change under way, if any. */
  async reset(): Promise<void> {
    this.lock();
    await this.#change(async () => {
      for (const name of Object.values(configs.STORAGE_KEYS))
        await this.#storage.remove(name);
    });
  }

  isLocked(): boolean {
    return this.#isLocked;
  }

  lock(): void {
    this.#locks += 1;
    clearTimeout(this.#autoLock);
    this.#mnemonic = null;
    this.#privkeys = {};
    this.#isLocked = true;
  }
}

export { isBTCAccountBasePath, KeyRingReader };
export default KeyRing;
