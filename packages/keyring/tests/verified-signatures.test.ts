import { describe, it, expect, vi } from "vitest";
import { MemoryStorage, bufferToHex, hexToBuffer } from "@enkryptcom/utils";
import { Storage } from "@enkryptcom/storage";
import {
  EnkryptAccount,
  Errors,
  KeyPairAdd,
  SignerType,
  WalletType,
} from "@enkryptcom/types";
import { getPublicKey } from "@noble/secp256k1";
import { importPublic } from "@ethereumjs/util";
import {
  ed25519PairFromSeed,
  secp256k1PairFromSeed,
  sr25519PairFromSeed,
  sr25519Verify,
} from "@polkadot/util-crypto";
import KeyRing from "../src";
import configs from "../src/configs";
import signatures from "./signatures.json";

// the real encryption, with a password step that takes no time
vi.mock("ethereum-cryptography/scrypt", async (original) => {
  const { scrypt } =
    await original<typeof import("ethereum-cryptography/scrypt")>();
  return {
    scrypt: (
      password: Uint8Array,
      salt: Uint8Array,
      _n: number,
      p: number,
      r: number,
      length: number,
    ) => scrypt(password, salt, 1024, p, r, length),
  };
});

// Every signature is checked against the account's stored public key. None of
// the ways an account got its key may stop it from signing, and what it signs
// has to stay the same.

const PASSWORD = "helloworld";
const PHRASE =
  "bottom drive obey lake curtain smoke basket hold race lonely fit walk";
const SEED = hexToBuffer(
  "9777ca05af8d998bc9e36b4ca3d98a4ec816671df645dc970124f5df265ff003",
);
const HASH =
  "0x82ff40c0a986c6a5cfad4ddf4c3aa6996f1a7837f9c398e17e5de5cbd5a12b28";
const HASHES = Array.from(
  { length: 300 },
  (_, i) => `0x${(i + 1).toString(16).padStart(64, "0")}`,
);
const MNEMONIC_PATHS: [SignerType, string][] = [
  [SignerType.secp256k1, "m/44'/60'/0'/0"],
  [SignerType.secp256k1btc, "m/84'/0'"], // an account of its own per index
  [SignerType.secp256k1btc, "m/49'/0'/0'/0"], // as upstream had it
  [SignerType.sr25519, "//"],
  [SignerType.ed25519, "//"],
  [SignerType.ecdsa, "//"],
  [SignerType.ed25519kda, "m/44'/626'"],
  [SignerType.ed25519sol, "m/44'/501'"],
];

const full = getPublicKey(SEED);
const compressed = getPublicKey(SEED, true);
const sr = sr25519PairFromSeed(SEED);
const ed = ed25519PairFromSeed(SEED);
const ec = secp256k1PairFromSeed(SEED);
/** what each way to import a key has stored, in this and in older builds */
const IMPORTED: [string, SignerType, Uint8Array, Uint8Array][] = [
  ["Ethereum", SignerType.secp256k1, SEED, importPublic(full)],
  ["Ethereum, whole", SignerType.secp256k1, SEED, full],
  ["Ethereum, compressed", SignerType.secp256k1, SEED, compressed],
  ["Bitcoin", SignerType.secp256k1btc, SEED, full],
  ["Bitcoin, compressed", SignerType.secp256k1btc, SEED, compressed],
  ["Solana", SignerType.ed25519sol, ed.secretKey, ed.publicKey],
  ["Kadena", SignerType.ed25519kda, ed.secretKey, ed.publicKey],
  ["sr25519 file", SignerType.sr25519, sr.secretKey, sr.publicKey],
  ["ed25519 file", SignerType.ed25519, ed.secretKey, ed.publicKey],
  ["old ed25519 file", SignerType.ed25519, SEED, ed.publicKey],
  ["ecdsa file", SignerType.ecdsa, SEED, ec.publicKey],
  // the library that reads the file cuts the key off after 32 bytes
  ["old ecdsa file", SignerType.ecdsa, SEED, ec.publicKey.slice(0, 32)],
];

const makeKeyring = async (extraWord?: string) => {
  const storage = new Storage("keyring", { storage: new MemoryStorage() });
  const keyring = new KeyRing(storage, 0);
  await keyring.init(PASSWORD, { mnemonic: PHRASE, extraWord });
  await keyring.unlockMnemonic(PASSWORD);
  return { keyring, storage };
};
const add = (
  keyring: KeyRing,
  name: string,
  signerType: SignerType,
  privateKey: Uint8Array,
  publicKey: Uint8Array,
): Promise<EnkryptAccount> =>
  keyring.addKeyPair(
    {
      address: `address of ${name}`,
      name,
      privateKey: bufferToHex(privateKey),
      publicKey: bufferToHex(publicKey),
      signerType,
    } as KeyPairAdd,
    PASSWORD,
  );

/** sr25519 signatures differ each time: they are verified instead */
const compare = (name: string, account: EnkryptAccount, signature: string) => {
  if (account.signerType === SignerType.sr25519)
    expect(sr25519Verify(HASH, signature, account.publicKey), name).toBe(true);
  else
    expect(signature, name).toBe((signatures as Record<string, string>)[name]);
};

describe("Checked signatures", { timeout: 120_000 }, () => {
  it.each([undefined, "an extra word"])(
    "stay the same for the accounts of the phrase (%s)",
    async (extraWord) => {
      const { keyring } = await makeKeyring(extraWord);
      for (const [signerType, basePath] of MNEMONIC_PATHS)
        for (const index of [0, 1]) {
          const account = await keyring.createAndSaveKey({
            name: `${index}`,
            basePath,
            signerType,
            walletType: WalletType.mnemonic,
          });
          compare(
            `${signerType} ${basePath} ${index} ${extraWord ?? ""}`,
            account,
            await keyring.sign(HASH, account),
          );
        }
    },
  );

  it("stay the same for an address inside a Bitcoin account", async () => {
    const { keyring } = await makeKeyring();
    const account = await keyring.createAndSaveKey({
      name: "Bitcoin",
      basePath: "m/84'/0'",
      signerType: SignerType.secp256k1btc,
      walletType: WalletType.mnemonic,
    });
    const addressPath = { change: 1, index: 7 };
    compare(
      "inside a Bitcoin account",
      account,
      await keyring.sign(HASH, { ...account, addressPath }),
    );
  });

  it.each(IMPORTED)(
    "stay the same for an imported key: %s",
    async (name, signerType, privateKey, publicKey) => {
      const { keyring } = await makeKeyring();
      const account = await add(
        keyring,
        name,
        signerType,
        privateKey,
        publicKey,
      );
      compare(name, account, await keyring.sign(HASH, account));
    },
  );

  it("are made for every message", async () => {
    const { keyring } = await makeKeyring();
    for (const [name, signerType, privateKey, publicKey] of IMPORTED) {
      if (/whole|compressed|Kadena|old ed/.test(name)) continue; // same keys
      const account = await add(
        keyring,
        name,
        signerType,
        privateKey,
        publicKey,
      );
      for (const hash of HASHES)
        expect(await keyring.sign(hash, account)).toMatch(/^0x[0-9a-f]+$/);
    }
  });

  it.each(IMPORTED)(
    "are refused if they aren’t the account’s: %s",
    async (name, signerType, privateKey, publicKey) => {
      const { keyring, storage } = await makeKeyring();
      const account = await add(
        keyring,
        name,
        signerType,
        privateKey,
        publicKey,
      );
      const OTHER = Buffer.from(SEED).reverse();
      const other: Partial<Record<SignerType, Uint8Array>> = {
        [SignerType.secp256k1]: importPublic(getPublicKey(OTHER)),
        [SignerType.secp256k1btc]: getPublicKey(OTHER),
        [SignerType.ecdsa]: secp256k1PairFromSeed(OTHER).publicKey,
        [SignerType.sr25519]: sr25519PairFromSeed(OTHER).publicKey,
      };
      const wrong = {
        ...account,
        publicKey: bufferToHex(
          other[signerType] ?? ed25519PairFromSeed(OTHER).publicKey,
        ),
      };
      await storage.set(configs.STORAGE_KEYS.KEY_INFO, {
        [account.address]: wrong,
      });
      await expect(keyring.sign(HASH, wrong)).rejects.toThrow(
        Errors.SigningErrors.UnableToVerify,
      );
    },
  );
});
