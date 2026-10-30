// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  BitcoinSigner,
  deriveChildPublicKey,
} from '@enkryptcom/signer-bitcoin';
import KeyRing from '@enkryptcom/keyring';
import { Storage } from '@enkryptcom/storage';
import { MemoryStorage } from '@enkryptcom/utils';
import { SignerType, WalletType } from '@enkryptcom/types';
import bitcoinNetworks from '../networks';

// Official BIP-84 test vectors:
// https://github.com/bitcoin/bips/blob/master/bip-0084.mediawiki#test-vectors
const MNEMONIC = {
  mnemonic:
    'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
};
const RECEIVE_0 = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
const RECEIVE_1 = 'bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g';
const CHANGE_0 = 'bc1q8c6fshw2dlwun7ekn9qwf37cu2rn755upcp6el';

const bitcoin = bitcoinNetworks.bitcoin;

const newKeyring = async () => {
  const keyring = new KeyRing(
    new Storage('keyring', { storage: new MemoryStorage() }),
  );
  await keyring.init('password', { mnemonic: MNEMONIC.mnemonic });
  await keyring.unlockMnemonic('password');
  return keyring;
};
const btcKey = {
  name: '',
  basePath: bitcoin.basePath,
  signerType: SignerType.secp256k1btc,
  walletType: WalletType.mnemonic,
};
const HASH = `0x${'ab'.repeat(32)}`;

describe('Fork BTC accounts are BIP-84 accounts', () => {
  const signer = new BitcoinSigner();

  it('uses the account-level base path', () => {
    expect(bitcoin.basePath).toBe("m/84'/0'");
    expect(bitcoinNetworks.bitcoinTest.basePath).toBe("m/84'/1'");
  });

  it('account 1 is m/84h/0h/0h and its address is receive #0', async () => {
    const keyring = await newKeyring();
    const account = await keyring.createAndSaveKey(btcKey);
    expect(account.pathIndex).toBe(0);
    expect(bitcoin.displayAddress(account.address)).toBe(RECEIVE_0);
    expect(account.extendedPublicKey).toBe(
      await signer.getExtendedPublicKey(MNEMONIC, "m/84'/0'/0'"),
    );
  }, 20_000);

  it('the account xpub derives the receive and change vectors', async () => {
    const xpub = await signer.getExtendedPublicKey(MNEMONIC, "m/84'/0'/0'");
    const address = (change: number, index: number) =>
      bitcoin.displayAddress(deriveChildPublicKey(xpub, change, index));
    expect(address(0, 0)).toBe(RECEIVE_0);
    expect(address(0, 1)).toBe(RECEIVE_1);
    expect(address(1, 0)).toBe(CHANGE_0);
  });

  it('account 2 is the next BIP-84 account, m/84h/0h/1h', async () => {
    const keyring = await newKeyring();
    await keyring.createAndSaveKey(btcKey);
    const second = await keyring.createAndSaveKey(btcKey);
    const expected = await signer.generate(MNEMONIC, "m/84'/0'/1'/0/0");
    expect(second.pathIndex).toBe(1);
    expect(second.address).toBe(expected.address);
    expect(second.extendedPublicKey).toBe(
      await signer.getExtendedPublicKey(MNEMONIC, "m/84'/0'/1'"),
    );
  }, 20_000);

  it('signs with the key of the address path it is given', async () => {
    const keyring = await newKeyring();
    const account = await keyring.createAndSaveKey(btcKey);
    const changeKey = await signer.generate(MNEMONIC, "m/84'/0'/0'/1/0");
    const receiveKey = await signer.generate(MNEMONIC, "m/84'/0'/0'/0/0");
    expect(
      await keyring.sign(HASH, {
        ...account,
        addressPath: { change: 1, index: 0 },
      }),
    ).toBe(await signer.sign(HASH, changeKey));
    expect(await keyring.sign(HASH, account)).toBe(
      await signer.sign(HASH, receiveKey),
    );
  }, 20_000);

  it('refuses an address path that is not a plain chain and index', async () => {
    const keyring = await newKeyring();
    const account = await keyring.createAndSaveKey(btcKey);
    for (const addressPath of [
      { change: 2, index: 0 },
      { change: 0, index: -1 },
      { change: 0, index: 1.5 },
      { change: 0, index: 2 ** 31 },
    ])
      await expect(
        keyring.sign(HASH, { ...account, addressPath } as any),
      ).rejects.toThrow('Invalid BTC address path');
  }, 20_000);

  it('keeps single-address accounts on older base paths', async () => {
    const keyring = await newKeyring();
    const legacy = await keyring.createAndSaveKey({
      ...btcKey,
      basePath: "m/84'/0'/0'/0",
    });
    expect(legacy.extendedPublicKey).toBeUndefined();
    expect(bitcoin.displayAddress(legacy.address)).toBe(RECEIVE_0);
  }, 20_000);
});
