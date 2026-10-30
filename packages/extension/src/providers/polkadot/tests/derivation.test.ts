// @vitest-environment node
import { describe, it, expect } from 'vitest';
import KeyRing from '@enkryptcom/keyring';
import { Storage } from '@enkryptcom/storage';
import { MemoryStorage, polkadotEncodeAddress } from '@enkryptcom/utils';
import { SignerType, WalletType } from '@enkryptcom/types';
import { Keyring as PolkadotKeyring } from '@polkadot/keyring';
import { cryptoWaitReady } from '@polkadot/util-crypto';
import assetHubDot from '../networks/assethub/assethub-dot';

// Fork: DOT accounts must restore in Nova, Talisman and polkadot-js: sr25519
// from the mnemonic, account 1 at the root ("") and account n at //<n-2>.
// polkadot-js's own keyring derives the reference addresses.
const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

describe('Fork DOT accounts use polkadot-js paths', () => {
  it('derives account 1 at the root and account 2 at //0', async () => {
    await cryptoWaitReady();
    const reference = new PolkadotKeyring({ type: 'sr25519', ss58Format: 0 });
    const root = reference.addFromUri(MNEMONIC).address;
    const child0 = reference.addFromUri(`${MNEMONIC}//0`).address;

    const keyring = new KeyRing(
      new Storage('keyring', { storage: new MemoryStorage() }),
    );
    await keyring.init('password', { mnemonic: MNEMONIC });
    await keyring.unlockMnemonic('password');
    const key = {
      name: '',
      basePath: assetHubDot.basePath,
      signerType: SignerType.sr25519,
      walletType: WalletType.mnemonic,
    };
    const first = await keyring.createAndSaveKey(key);
    const second = await keyring.createAndSaveKey(key);

    expect(assetHubDot.signer[0]).toBe(SignerType.sr25519);
    expect(polkadotEncodeAddress(first.address, assetHubDot.prefix)).toBe(
      root,
    );
    expect(polkadotEncodeAddress(second.address, assetHubDot.prefix)).toBe(
      child0,
    );
    expect(root).not.toBe(child0);
  }, 30_000);
});
