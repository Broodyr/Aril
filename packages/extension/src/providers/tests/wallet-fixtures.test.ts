// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, beforeAll } from 'vitest';
import { mnemonicToSeedSync } from 'bip39';
import { HDKey } from 'ethereum-cryptography/hdkey';
import { payments, networks } from 'bitcoinjs-lib';
import { bytesToHex, privateToAddress } from '@ethereumjs/util';
import { Keyring as PolkadotKeyring } from '@polkadot/keyring';
import { cryptoWaitReady } from '@polkadot/util-crypto';
import KeyRing from '@enkryptcom/keyring';
import { deriveChildPublicKey } from '@enkryptcom/signer-bitcoin';
import { Storage } from '@enkryptcom/storage';
import { MemoryStorage, polkadotEncodeAddress } from '@enkryptcom/utils';
import { KeyRecordAdd, SignerType, WalletType } from '@enkryptcom/types';
import bitcoinNetworks from '@/providers/bitcoin/networks';
import eth from '@/providers/ethereum/networks/eth';
import base from '@/providers/ethereum/networks/base';
import assetHubDot from '@/providers/polkadot/networks/assethub/assethub-dot';

// Fork (WP6): the addresses the wallet derives for BTC, LTC, DOGE, ETH/Base and
// DOT, cross-checked against independent implementations of the same standards
// (@scure/bip32 via ethereum-cryptography, bitcoinjs-lib, polkadot-js), so
// the seed alone restores them in Sparrow, Electrum-LTC, MetaMask/Rabby and Nova.
//
// With ENKRYPT_FIXTURE_MNEMONIC set (check-wallet-fixtures.ps1 reads it
// masked), the same checks run on that seed and compare it with the addresses
// in wallet-fixtures.local.json next to this file (gitignored; copy the
// .example file). The seed never touches disk and is never printed: failures
// show addresses only.

const PUBLIC_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const ACCOUNTS = 3;
/** receive addresses checked per BTC account */
const RECEIVE = 3;

interface Addresses {
  btc: { receive: string[]; change0: string }[];
  ltc: { receive0: string; change0: string }[];
  doge: { receive0: string; change0: string }[];
  eth: string[];
  dot: string[];
}

const keyAdd = (basePath: string, signerType: SignerType): KeyRecordAdd => ({
  name: '',
  basePath,
  signerType,
  walletType: WalletType.mnemonic,
});

/** what the extension derives: its keyring, its networks' paths and display */
const forkAddresses = async (mnemonic: string): Promise<Addresses> => {
  const keyring = new KeyRing(
    new Storage('keyring', { storage: new MemoryStorage() }),
  );
  await keyring.init('password', { mnemonic });
  await keyring.unlockMnemonic('password');
  const { bitcoin, litecoin, dogecoin } = bitcoinNetworks;
  const result: Addresses = { btc: [], ltc: [], doge: [], eth: [], dot: [] };
  for (let i = 0; i < ACCOUNTS; i++) {
    for (const [network, list] of [
      [litecoin, result.ltc],
      [dogecoin, result.doge],
    ] as const) {
      const { extendedPublicKey } = await keyring.createAndSaveKey(
        keyAdd(network.basePath, network.signer[0]),
      );
      list.push({
        receive0: network.displayAddress(
          deriveChildPublicKey(extendedPublicKey!, 0, 0),
        ),
        change0: network.displayAddress(
          deriveChildPublicKey(extendedPublicKey!, 1, 0),
        ),
      });
    }
    const btc = await keyring.createAndSaveKey(
      keyAdd(bitcoin.basePath, bitcoin.signer[0]),
    );
    const xpub = btc.extendedPublicKey!;
    const receive = Array.from({ length: RECEIVE }, (_, j) =>
      bitcoin.displayAddress(deriveChildPublicKey(xpub, 0, j)),
    );
    expect(bitcoin.displayAddress(btc.address)).toBe(receive[0]);
    result.btc.push({
      receive,
      change0: bitcoin.displayAddress(deriveChildPublicKey(xpub, 1, 0)),
    });
    const evm = await keyring.createAndSaveKey(
      keyAdd(eth.basePath, eth.signer[0]),
    );
    result.eth.push(evm.address.toLowerCase());
    const dot = await keyring.createAndSaveKey(
      keyAdd(assetHubDot.basePath, assetHubDot.signer[0]),
    );
    result.dot.push(polkadotEncodeAddress(dot.address, assetHubDot.prefix));
  }
  keyring.lock();
  return result;
};

/** the same accounts from the standards, without any Enkrypt code */
const referenceAddresses = async (mnemonic: string): Promise<Addresses> => {
  await cryptoWaitReady();
  const root = HDKey.fromMasterSeed(mnemonicToSeedSync(mnemonic));
  const p2wpkh = (path: string) =>
    payments.p2wpkh({
      pubkey: Buffer.from(root.derive(path).publicKey!),
      network: networks.bitcoin,
    }).address!;
  const ltc = (path: string) =>
    payments.p2wpkh({
      pubkey: Buffer.from(root.derive(path).publicKey!),
      network: { ...networks.bitcoin, bech32: 'ltc' },
    }).address!;
  const doge = (path: string) =>
    payments.p2pkh({
      pubkey: Buffer.from(root.derive(path).publicKey!),
      network: { ...networks.bitcoin, pubKeyHash: 0x1e },
    }).address!;
  const polkadot = new PolkadotKeyring({ type: 'sr25519', ss58Format: 0 });
  const result: Addresses = { btc: [], ltc: [], doge: [], eth: [], dot: [] };
  for (let i = 0; i < ACCOUNTS; i++) {
    result.ltc.push({
      receive0: ltc(`m/84'/2'/${i}'/0/0`),
      change0: ltc(`m/84'/2'/${i}'/1/0`),
    });
    result.doge.push({
      receive0: doge(`m/44'/3'/${i}'/0/0`),
      change0: doge(`m/44'/3'/${i}'/1/0`),
    });
    result.btc.push({
      receive: Array.from({ length: RECEIVE }, (_, j) =>
        p2wpkh(`m/84'/0'/${i}'/0/${j}`),
      ),
      change0: p2wpkh(`m/84'/0'/${i}'/1/0`),
    });
    result.eth.push(
      bytesToHex(
        privateToAddress(root.derive(`m/44'/60'/0'/0/${i}`).privateKey!),
      ),
    );
    result.dot.push(
      polkadot.addFromUri(i === 0 ? mnemonic : `${mnemonic}//${i - 1}`)
        .address,
    );
  }
  return result;
};

describe('Fork wallet derivation (public seed)', () => {
  let fork: Addresses;
  beforeAll(async () => {
    fork = await forkAddresses(PUBLIC_MNEMONIC);
  }, 60_000);

  it('matches independent BIP-84, BIP-44 and polkadot-js derivation', async () => {
    expect(fork).toEqual(await referenceAddresses(PUBLIC_MNEMONIC));
  }, 30_000);

  it('matches the published vectors', () => {
    // BIP-84 test vectors
    expect(fork.btc[0].receive[0]).toBe(
      'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu',
    );
    expect(fork.btc[0].receive[1]).toBe(
      'bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g',
    );
    expect(fork.btc[0].change0).toBe(
      'bc1q8c6fshw2dlwun7ekn9qwf37cu2rn755upcp6el',
    );
    // MetaMask's first account for this seed
    expect(fork.eth[0]).toBe('0x9858effd232b4033e47d90003d41ec34ecaeda94');
  });

  it('gives Base the Ethereum address', () => {
    expect(base.basePath).toBe(eth.basePath);
    expect(base.signer).toEqual(eth.signer);
  });
});

const LOCAL_MNEMONIC = process.env.ENKRYPT_FIXTURE_MNEMONIC?.trim()
  .toLowerCase()
  .split(/\s+/)
  .join(' ');

interface LocalFixtures {
  /** Trust Wallet's BTC address */
  btcAccount1Receive0?: string;
  /** Sparrow, P2WPKH m/84'/0'/0', receive #1 */
  btcAccount1Receive1?: string;
  /** SubWallet's derived BTC address (m/84'/0'/1'/0/0) */
  btcAccount2Receive0?: string;
  /** Trust Wallet's ETH address */
  eth0?: string;
  /** Nova / Talisman root address, Polkadot format */
  dot0?: string;
}

const FIXTURES_FILE = fileURLToPath(
  new URL('./wallet-fixtures.local.json', import.meta.url),
);
const fixtures: LocalFixtures =
  LOCAL_MNEMONIC && existsSync(FIXTURES_FILE)
    ? JSON.parse(readFileSync(FIXTURES_FILE, 'utf8'))
    : {};

describe.skipIf(!LOCAL_MNEMONIC)('Fork wallet derivation (your seed)', () => {
  let fork: Addresses;
  beforeAll(async () => {
    fork = await forkAddresses(LOCAL_MNEMONIC!);
  }, 60_000);

  it('matches independent BIP-84, BIP-44 and polkadot-js derivation', async () => {
    expect(fork).toEqual(await referenceAddresses(LOCAL_MNEMONIC!));
  }, 30_000);

  it.skipIf(!fixtures.btcAccount1Receive0)(
    'BTC Account 1 receive #0 is the Trust Wallet address',
    () => {
      expect(fork.btc[0].receive[0]).toBe(fixtures.btcAccount1Receive0);
    },
  );
  it.skipIf(!fixtures.btcAccount1Receive1)(
    "BTC Account 1 receive #1 is Sparrow m/84'/0'/0' receive #1",
    () => {
      expect(fork.btc[0].receive[1]).toBe(fixtures.btcAccount1Receive1);
    },
  );
  it.skipIf(!fixtures.btcAccount2Receive0)(
    'BTC Account 2 is the SubWallet derived address',
    () => {
      expect(fork.btc[1].receive[0]).toBe(fixtures.btcAccount2Receive0);
    },
  );
  it.skipIf(!fixtures.eth0)('ETH account 1 is the Trust Wallet address', () => {
    expect(fork.eth[0]).toBe(fixtures.eth0!.toLowerCase());
  });
  it.skipIf(!fixtures.dot0)('DOT account 1 is the Nova root address', () => {
    expect(fork.dot[0]).toBe(fixtures.dot0);
  });
});
