import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  MemoryStorage,
  bufferToHex,
  decrypt,
  encrypt,
  hexToBuffer,
} from "@enkryptcom/utils";
import { Storage } from "@enkryptcom/storage";
import { privateToPublic } from "@ethereumjs/util";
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

// Deleting an imported account also deletes its key, but only that one.

const KEYS = configs.STORAGE_KEYS;
const MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const PASSWORD = "password";
const HASH = `0x${"ab".repeat(32)}`;
const key = (n: number) => `0x${`${n}`.repeat(64)}`;
const address = (n: number) => `0x${`${n}`.repeat(40)}`;
const imported = (n: number) => ({
  address: address(n),
  name: `Imported ${n}`,
  privateKey: key(n),
  publicKey: bufferToHex(privateToPublic(hexToBuffer(key(n)))),
  signerType: SignerType.secp256k1,
});

let storage: Storage;
let keyring: KeyRing;
/** a write that is cut off, as when the browser closes */
let cutOff: ((name: string) => boolean) | undefined;

const storedKeys = async (): Promise<string[]> => {
  const encrypted = await storage.get(KEYS.ENCRYPTED_PRIVKEYS);
  if (!encrypted) return [];
  return Object.values(
    JSON.parse((await decrypt(encrypted, PASSWORD)).toString("utf8")),
  );
};
/** once the changes that are waiting are done */
const idle = (of = keyring) => of.renameAccount("nobody", "").catch(() => {});
const restart = async () => {
  cutOff = undefined;
  keyring = new KeyRing(storage);
};
const unlock = async () => {
  await keyring.unlockMnemonic(PASSWORD);
  await idle();
};
const names = async () => (await keyring.getKeysArray()).map((a) => a.name);
const signs = async (n: number) => {
  const account = (await keyring.getKeysArray()).find(
    (a) => a.address === address(n),
  )!;
  // refuses if it is made with another key
  return keyring.sign(HASH, account);
};

beforeEach(async () => {
  storage = new Storage("keyring", { storage: new MemoryStorage() });
  cutOff = undefined;
  for (const method of ["set", "update", "remove"] as const) {
    const original = storage[method].bind(storage) as any;
    (storage as any)[method] = async (name: string, ...rest: any[]) => {
      if (cutOff?.(name)) throw new Error("the browser was closed");
      return original(name, ...rest);
    };
  }
  keyring = new KeyRing(storage);
  await keyring.init(PASSWORD, { mnemonic: MNEMONIC });
  await unlock();
  for (const n of [1, 2, 3]) await keyring.addKeyPair(imported(n), PASSWORD);
});
afterEach(() => vi.restoreAllMocks());

describe("The key of a deleted account", () => {
  it("goes with the next unlock, and the others stay", async () => {
    await keyring.deleteAccount(address(2));
    expect(await storedKeys()).toContain(key(2)); // there is no password yet
    keyring.lock();
    await unlock();
    expect(await storedKeys()).toEqual([key(1), key(3)]);
    expect(await storage.get(KEYS.DELETED_PRIVKEYS)).toBeNull();
    await signs(1);
    await signs(3);
    await restart();
    await unlock();
    await signs(1);
    await signs(3);
  });

  it("goes with the next import", async () => {
    await keyring.deleteAccount(address(2));
    await keyring.addKeyPair(imported(4), PASSWORD);
    expect((await storedKeys()).sort()).toEqual([key(1), key(3), key(4)]);
    expect(await storage.get(KEYS.DELETED_PRIVKEYS)).toBeNull();
    for (const n of [1, 3, 4]) await signs(n);
  });

  it("goes when the phrase is shown", async () => {
    await keyring.deleteAccount(address(2));
    await keyring.getMnemonic(PASSWORD);
    await idle();
    expect(await storedKeys()).toEqual([key(1), key(3)]);
  });

  it("goes from memory at once", async () => {
    const account = (await keyring.getKeysArray())[1];
    await keyring.deleteAccount(address(2));
    // even if its account were still listed
    await storage.update(KEYS.KEY_INFO, (list: any) => ({
      ...list,
      [account.address]: account,
    }));
    await expect(keyring.sign(HASH, account)).rejects.toThrow();
  });

  it("leaves nothing behind when it was the last", async () => {
    for (const n of [1, 2, 3]) await keyring.deleteAccount(address(n));
    await unlock();
    expect(await storage.get(KEYS.ENCRYPTED_PRIVKEYS)).toBeNull();
    await restart();
    await unlock();
    await keyring.addKeyPair(imported(1), PASSWORD);
    await signs(1);
  });

  it("isn't dropped if the same account was imported again", async () => {
    await keyring.deleteAccount(address(2));
    await keyring.addKeyPair(imported(2), PASSWORD);
    await restart();
    await unlock();
    expect((await storedKeys()).sort()).toEqual([key(1), key(2), key(3)]);
    for (const n of [1, 2, 3]) await signs(n);
  });
});

describe("No other key is dropped", () => {
  it("if the list of accounts is missing", async () => {
    await keyring.deleteAccount(address(2));
    await storage.remove(KEYS.KEY_INFO);
    await restart();
    await unlock();
    expect(await storedKeys()).toEqual([key(1), key(3)]);
  });

  it("if the list of accounts can't be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await keyring.deleteAccount(address(2));
    await restart();
    const get = storage.get.bind(storage);
    const broken = vi.spyOn(storage, "get").mockImplementation(async (name) => {
      if (name === KEYS.KEY_INFO) throw new Error("unreadable");
      return get(name);
    });
    await unlock();
    expect(keyring.isLocked()).toBe(false);
    broken.mockRestore();
    expect(await storedKeys()).toEqual([key(1), key(2), key(3)]);
    await unlock();
    expect(await storedKeys()).toEqual([key(1), key(3)]);
  });

  it("if there is one without an account for another reason", async () => {
    // an import that was cut off, or a list from which accounts went missing
    await storage.update(
      KEYS.KEY_INFO,
      ({ [address(3)]: _, ...others }: any) => others,
    );
    await keyring.deleteAccount(address(2));
    await unlock();
    expect(await storedKeys()).toEqual([key(1), key(3)]);
  });

  it("if deleting was cut off before the account was gone", async () => {
    cutOff = (name) => name === KEYS.KEY_INFO;
    await expect(keyring.deleteAccount(address(2))).rejects.toThrow("closed");
    await restart();
    await unlock();
    expect(await names()).toContain("Imported 2");
    expect(await storage.get(KEYS.DELETED_PRIVKEYS)).toBeNull();
    await signs(2);
    await storage.remove(KEYS.KEY_INFO);
    await unlock();
    expect(await storedKeys()).toEqual([key(1), key(2), key(3)]);
  });

  // the account that takes the place of a deleted one, when the counter of
  // places was lost
  it.each([
    ["the keys", KEYS.ENCRYPTED_PRIVKEYS],
    ["the account", KEYS.KEY_INFO],
    ["the counter", KEYS.PATH_INDEXES],
    ["the note", KEYS.DELETED_PRIVKEYS],
  ])("if an import is cut off at %s", async (_name, entry) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await keyring.deleteAccount(address(3));
    await storage.remove(KEYS.PATH_INDEXES);
    cutOff = (name) => name === entry;
    await keyring.addKeyPair(imported(4), PASSWORD).catch(() => {});
    for (let i = 0; i < 2; i += 1) {
      await restart();
      await unlock();
    }
    if (!(await names()).includes("Imported 4"))
      await keyring.addKeyPair(imported(4), PASSWORD);
    await restart();
    await unlock();
    for (const n of [1, 2, 4]) await signs(n);
    expect(await storedKeys()).not.toContain(key(3));
  });

  it.each([
    ["the keys", KEYS.ENCRYPTED_PRIVKEYS],
    ["the note", KEYS.DELETED_PRIVKEYS],
  ])("if the clean-up is cut off at %s", async (_name, entry) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await keyring.deleteAccount(address(3));
    await storage.remove(KEYS.PATH_INDEXES);
    await restart();
    cutOff = (name) => name === entry;
    await unlock();
    cutOff = undefined;
    await keyring.addKeyPair(imported(4), PASSWORD);
    await restart();
    await unlock();
    for (const n of [1, 2, 4]) await signs(n);
    expect((await storedKeys()).sort()).toEqual([key(1), key(2), key(4)]);
  });
});

describe("The clean-up", () => {
  it("doesn't bring keys back into a wallet that was locked", async () => {
    await keyring.deleteAccount(address(2));
    const account = (await keyring.getKeysArray())[0];
    await keyring.unlockMnemonic(PASSWORD);
    keyring.lock();
    await idle();
    expect(keyring.isLocked()).toBe(true);
    await expect(keyring.sign(HASH, account)).rejects.toThrow(
      Errors.KeyringErrors.Locked,
    );
    expect(await storedKeys()).toEqual([key(1), key(3)]);
  });

  it("leaves nothing after a reset", async () => {
    await keyring.deleteAccount(address(2));
    await keyring.unlockMnemonic(PASSWORD);
    await keyring.reset();
    await idle();
    for (const name of Object.values(KEYS))
      expect(await storage.get(name)).toBeNull();
  });

  it("does nothing with a wrong password", async () => {
    await keyring.deleteAccount(address(2));
    await expect(keyring.unlockMnemonic("wrong")).rejects.toThrow();
    await idle();
    expect(await storedKeys()).toEqual([key(1), key(2), key(3)]);
  });

  it("writes nothing when nothing was deleted", async () => {
    const before = await storage.get(KEYS.ENCRYPTED_PRIVKEYS);
    await unlock();
    expect(await storage.get(KEYS.ENCRYPTED_PRIVKEYS)).toEqual(before);
  });

  it("an unlock doesn't undo an import that ends during it", async () => {
    const get = storage.get.bind(storage);
    let importing: Promise<unknown> | undefined;
    vi.spyOn(storage, "get").mockImplementation(async (name) => {
      const value = await get(name);
      if (name === KEYS.ENCRYPTED_PRIVKEYS && !importing) {
        importing = keyring.addKeyPair(imported(4), PASSWORD);
        await importing;
      }
      return value;
    });
    await keyring.unlockMnemonic(PASSWORD);
    await signs(4);
  });

  it("only applies to imported accounts", async () => {
    const own = await keyring.createAndSaveKey({
      name: "Own",
      basePath: "m/44'/60'/0'/0",
      signerType: SignerType.secp256k1,
      walletType: WalletType.mnemonic,
    });
    await expect(keyring.deleteAccount(own.address)).rejects.toThrow(
      Errors.KeyringErrors.CantRemoveMnemonicAddress,
    );
    expect(await storage.get(KEYS.DELETED_PRIVKEYS)).toBeNull();
  });
});

// a wallet of an older build: a key whose account was deleted without a note
it("A key that was left by an older build stays until a reset", async () => {
  await storage.set(
    KEYS.ENCRYPTED_PRIVKEYS,
    await encrypt(
      Buffer.from(JSON.stringify({ 0: key(1), 7: key(7) })),
      PASSWORD,
    ),
  );
  await unlock();
  expect(await storedKeys()).toEqual([key(1), key(7)]);
});
