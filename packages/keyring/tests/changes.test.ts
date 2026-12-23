import { describe, it, expect, vi } from "vitest";
import { MemoryStorage, bufferToHex, hexToBuffer } from "@enkryptcom/utils";
import { privateToPublic } from "@ethereumjs/util";
import { Storage } from "@enkryptcom/storage";
import { Errors, SignerType, WalletType } from "@enkryptcom/types";
import KeyRing from "../src";
import configs from "../src/configs";

// the real encryption, with a password step that takes no time
vi.mock("ethereum-cryptography/scrypt", async (original) => {
  const { scrypt } = await original<any>();
  return {
    scrypt: (password: any, salt: any, _n: number, ...rest: any[]) =>
      scrypt(password, salt, 1024, ...rest),
  };
});

const { KeyringErrors, OtherErrors } = Errors;
const KEYS = configs.STORAGE_KEYS;
const MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const OTHER = "test test test test test test test test test test test junk";
const PASSWORD = "password";
const EVM = {
  basePath: "m/44'/60'/0'/0",
  signerType: SignerType.secp256k1,
  walletType: WalletType.mnemonic,
};
const timeout = 10_000;

const wallet = async () => {
  const storage = new Storage("keyring", { storage: new MemoryStorage() });
  const keyring = new KeyRing(storage);
  await keyring.init(PASSWORD, { mnemonic: MNEMONIC });
  await keyring.unlockMnemonic(PASSWORD);
  return { storage, keyring };
};
const imported = (n: number) => ({
  address: `0x${`${n}`.repeat(40)}`,
  name: `Imported ${n}`,
  privateKey: `0x${`${n}`.repeat(64)}`,
  publicKey: bufferToHex(privateToPublic(hexToBuffer(`${n}`.repeat(64)))),
  signerType: SignerType.secp256k1,
});

describe.concurrent("Changes to the keyring", () => {
  it("accounts added at once all get their own", { timeout }, async () => {
    const { keyring } = await wallet();
    const added = await Promise.all(
      ["One", "Two", "Three"].map((name) =>
        keyring.createAndSaveKey({ ...EVM, name }),
      ),
    );
    expect(added.map((account) => account.pathIndex)).toEqual([0, 1, 2]);
    expect((await keyring.getKeysArray()).map((a) => a.name)).toEqual([
      "One",
      "Two",
      "Three",
    ]);
  });

  it("a rename and a new account at once both stay", { timeout }, async () => {
    const { keyring } = await wallet();
    const { address } = await keyring.createAndSaveKey({ ...EVM, name: "One" });
    await Promise.all([
      keyring.renameAccount(address, "Savings"),
      keyring.createAndSaveKey({ ...EVM, name: "Two" }),
    ]);
    expect((await keyring.getKeysArray()).map((a) => a.name)).toEqual([
      "Savings",
      "Two",
    ]);
  });

  it(
    "goes on when an account's index was not written",
    { timeout },
    async () => {
      const { storage, keyring } = await wallet();
      await keyring.createAndSaveKey({ ...EVM, name: "One" });
      await storage.remove(KEYS.PATH_INDEXES);
      const two = await keyring.createAndSaveKey({ ...EVM, name: "Two" });
      expect(two.pathIndex).toBe(1);
    },
  );

  it("keys imported at once are all kept", { timeout }, async () => {
    const { storage, keyring } = await wallet();
    await Promise.all(
      [1, 2].map((n) => keyring.addKeyPair(imported(n), PASSWORD)),
    );
    const restarted = new KeyRing(storage);
    await restarted.unlockMnemonic(PASSWORD);
    const accounts = await restarted.getKeysArray();
    expect(accounts.map((a) => [a.name, a.pathIndex])).toEqual([
      ["Imported 1", 0],
      ["Imported 2", 1],
    ]);
    const hash = `0x${"ab".repeat(32)}`;
    const signatures = await Promise.all(
      accounts.map((account) => restarted.sign(hash, account)),
    );
    expect(new Set(signatures).size).toBe(2);
  });

  it(
    "an import that was interrupted doesn't block the next",
    { timeout },
    async () => {
      const { storage, keyring } = await wallet();
      await keyring.addKeyPair(imported(1), PASSWORD);
      // as if closed after storing the key and before its account
      await storage.remove(KEYS.KEY_INFO);
      await storage.remove(KEYS.PATH_INDEXES);
      const second = await keyring.addKeyPair(imported(2), PASSWORD);
      expect(second.pathIndex).toBe(1);
    },
  );

  it("the first import checks the password too", { timeout }, async () => {
    const { storage, keyring } = await wallet();
    await expect(keyring.addKeyPair(imported(1), "wrong")).rejects.toThrow(
      OtherErrors.WrongPassword,
    );
    expect(await storage.get(KEYS.ENCRYPTED_PRIVKEYS)).toBeNull();
    expect(await keyring.getKeysArray()).toEqual([]);
    await new KeyRing(storage).unlockMnemonic(PASSWORD);
  });

  it(
    "a second wallet is refused, also when made at once",
    { timeout },
    async () => {
      const storage = new Storage("keyring", { storage: new MemoryStorage() });
      const keyring = new KeyRing(storage);
      const [first, second] = await Promise.allSettled([
        keyring.init(PASSWORD, { mnemonic: MNEMONIC }),
        keyring.init("another password", { mnemonic: OTHER }),
      ]);
      expect(first.status).toBe("fulfilled");
      expect((second as PromiseRejectedResult).reason.message).toBe(
        KeyringErrors.MnemonicExists,
      );
      expect((await keyring.getMnemonic(PASSWORD)).mnemonic).toBe(MNEMONIC);
    },
  );

  it(
    "a new wallet has nothing of one that was half removed",
    { timeout },
    async () => {
      const { storage, keyring } = await wallet();
      await keyring.createAndSaveKey({ ...EVM, name: "Old" });
      await keyring.addKeyPair(imported(1), PASSWORD);
      await storage.set(KEYS.ENCRYPTED_EXTRA_WORD, { left: "over" });
      await storage.remove(KEYS.ENCRYPTED_MNEMONIC);
      const next = new KeyRing(storage);
      await next.init("new password", { mnemonic: OTHER });
      await next.unlockMnemonic("new password");
      expect(await next.getKeysArray()).toEqual([]);
      expect(await next.getMnemonic("new password")).toEqual({
        mnemonic: OTHER,
      });
    },
  );
});

describe.concurrent("Locking during a change", () => {
  it("wins from an unlock under way", { timeout }, async () => {
    const { keyring } = await wallet();
    keyring.lock();
    const unlock = keyring.unlockMnemonic(PASSWORD);
    keyring.lock();
    await expect(unlock).rejects.toThrow(KeyringErrors.Locked);
    expect(keyring.isLocked()).toBe(true);
  });

  it("a reset forgets the seed and leaves nothing", { timeout }, async () => {
    const { storage, keyring } = await wallet();
    const adding = keyring.createAndSaveKey({ ...EVM, name: "Late" });
    const reset = keyring.reset();
    expect(keyring.isLocked()).toBe(true);
    await Promise.allSettled([adding, reset]);
    for (const key of Object.values(KEYS))
      expect(await storage.get(key)).toBeNull();
    await expect(
      keyring.createAndSaveKey({ ...EVM, name: "Later" }),
    ).rejects.toThrow(KeyringErrors.Locked);
  });
});
