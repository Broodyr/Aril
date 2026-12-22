import { describe, it, expect, vi, afterEach } from "vitest";
import { MemoryStorage } from "@enkryptcom/utils";
import { Storage } from "@enkryptcom/storage";
import { SignerType, WalletType } from "@enkryptcom/types";
import KeyRing from "../src";

const unlocked = async (locktime?: number) => {
  const storage = new Storage("keyring", { storage: new MemoryStorage() });
  const keyring = new KeyRing(storage, locktime);
  await keyring.init("password", {
    mnemonic:
      "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await keyring.unlockMnemonic("password");
  return keyring;
};
const use = (keyring: KeyRing) =>
  keyring.createKey({
    basePath: "m/44'/60'/0'/0",
    name: "",
    signerType: SignerType.secp256k1,
    walletType: WalletType.mnemonic,
  });

afterEach(() => {
  vi.useRealTimers();
});

describe("Lock time", () => {
  it("locks that long after the last use", { timeout: 20_000 }, async () => {
    const keyring = await unlocked(1000);
    vi.advanceTimersByTime(999);
    await use(keyring);
    vi.advanceTimersByTime(999);
    expect(keyring.isLocked()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(keyring.isLocked()).toBe(true);
  });

  it("never locks by itself when 0", { timeout: 20_000 }, async () => {
    const keyring = await unlocked(0);
    await use(keyring);
    vi.runAllTimers();
    expect(keyring.isLocked()).toBe(false);
    keyring.lock();
    expect(keyring.isLocked()).toBe(true);
  });
});
