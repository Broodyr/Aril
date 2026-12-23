import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryStorage, bufferToHex, hexToBuffer } from "@enkryptcom/utils";
import { Storage } from "@enkryptcom/storage";
import { privateToAddress, privateToPublic } from "@ethereumjs/util";
import { EnkryptAccount, SignerType, WalletType } from "@enkryptcom/types";
import KeyRing from "../src";

// the real encryption, with a password step that takes no time
vi.mock("ethereum-cryptography/scrypt", async (original) => {
  const { scrypt } = await original<any>();
  return {
    scrypt: (password: any, salt: any, _n: number, ...rest: any[]) =>
      scrypt(password, salt, 1024, ...rest),
  };
});

// Bob, in the tests of MetaMask's eth-sig-util (src/encryption.test.ts)
const KEY =
  "0x7e5374ec2ef0d91761a6e72fdf8f6ac665519bfdf6da0a2329cf0d804514b816";
const ENCRYPTION_KEY = "C5YMNdqE4kLgxQhJO1MfuQcHP5hjVSXzamzd/TxlR0U=";
const MESSAGE = "My name is Satoshi Buterin";
const ENCRYPTED = {
  version: "x25519-xsalsa20-poly1305",
  nonce: "1dvWO7uOnBnO7iNDJ9kO9pTasLuKNlej",
  ephemPublicKey: "FBH1/pAEHOOW14Lu3FWkgV3qOEcuL78Zy+qW1RwzMXQ=",
  ciphertext: "f8kBcl/NCyf3sybfbwAKk/np2Bzt9lRVkZejr6uh5FgnNlH/ic62DZzy",
};
const asHex = bufferToHex(Buffer.from(JSON.stringify(ENCRYPTED), "utf8"));

describe("Encrypted messages", () => {
  let keyring: KeyRing;
  let imported: EnkryptAccount;
  let own: EnkryptAccount;
  beforeEach(async () => {
    keyring = new KeyRing(
      new Storage("keyring", { storage: new MemoryStorage() }),
      0,
    );
    await keyring.init("password", {
      mnemonic: "test test test test test test test test test test test junk",
    });
    await keyring.unlockMnemonic("password");
    own = await keyring.createAndSaveKey({
      name: "Own",
      basePath: "m/44'/60'/0'/0",
      signerType: SignerType.secp256k1,
      walletType: WalletType.mnemonic,
    });
    imported = await keyring.addKeyPair(
      {
        name: "Bob",
        privateKey: KEY,
        publicKey: bufferToHex(privateToPublic(hexToBuffer(KEY))),
        address: bufferToHex(privateToAddress(hexToBuffer(KEY))),
        signerType: SignerType.secp256k1,
      },
      "password",
    );
  });

  it("use the key of an imported account", async () => {
    expect(await keyring.getEthereumEncryptionPublicKey(imported)).toBe(
      ENCRYPTION_KEY,
    );
    expect(await keyring.ethereumDecrypt(asHex, imported)).toBe(MESSAGE);
  });

  it("use the key of the phrase for its accounts", async () => {
    // the first account of this phrase, 0xac0974bec39a17e3…, in the same way
    expect(await keyring.getEthereumEncryptionPublicKey(own)).toBe(
      "mtrHp1WHZM9rxF2Ilot9Hie5XmQcKCf7oDQ1DpGkTSI=",
    );
    await expect(keyring.ethereumDecrypt(asHex, own)).rejects.toThrow();
  });

  it("can't use an account that was deleted", async () => {
    await keyring.deleteAccount(imported.address);
    await expect(
      keyring.getEthereumEncryptionPublicKey(imported),
    ).rejects.toThrow("Address doesnt exists");
    await expect(
      keyring.sign(`0x${"11".repeat(32)}`, imported),
    ).rejects.toThrow("Address doesnt exists");
  });
});
