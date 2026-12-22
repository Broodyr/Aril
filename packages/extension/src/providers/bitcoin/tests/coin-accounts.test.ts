// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Transaction, payments, script } from 'bitcoinjs-lib';
import { verify } from '@noble/secp256k1';
import KeyRing from '@enkryptcom/keyring';
import { deriveChildPublicKey } from '@enkryptcom/signer-bitcoin';
import { Storage } from '@enkryptcom/storage';
import { MemoryStorage } from '@enkryptcom/utils';
import {
  EnkryptAccount,
  NetworkNames,
  RPCRequestType,
  SignerType,
  WalletType,
} from '@enkryptcom/types';
import bitcoinNetworks from '../networks';
import { BitcoinNetwork } from '../types/bitcoin-network';
import { TransactionSigner } from '../ui/libs/signer';
import { getAccountsByNetworkName } from '@/libs/utils/accounts';
import sign from '@/libs/background/internal/sign';

const { litecoin, dogecoin, bitcoin, bitcoinTest } = bitcoinNetworks;

let keyring: KeyRing;
const stored: { accounts: EnkryptAccount[] } = { accounts: [] };

vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock('@enkryptcom/hw-wallets', () => ({ default: class {} }));
vi.mock('@/libs/utils/networks', async () => {
  const networks = (await import('../networks')).default;
  return {
    getNetworkByName: async (name: string) =>
      Object.values(networks).find(n => n.name === name),
  };
});
vi.mock('@/libs/messenger/internal-messenger', () => ({
  default: (request: RPCRequestType) => sign(keyring as any, request),
}));
vi.mock('@/libs/keyring/public-keyring', () => ({
  default: class {
    getAccounts = async (types: SignerType[]) =>
      stored.accounts.filter(a => types.includes(a.signerType));
  },
}));

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

const keyFor = (network: BitcoinNetwork) => ({
  name: '',
  basePath: network.basePath,
  signerType: network.signer[0],
  walletType: WalletType.mnemonic,
});

beforeEach(async () => {
  keyring = new KeyRing(
    new Storage('keyring', { storage: new MemoryStorage() }),
  );
  await keyring.init('password', { mnemonic: MNEMONIC });
  await keyring.unlockMnemonic('password');
}, 20_000);

describe('Each coin has its own accounts', () => {
  it('derives standard addresses from the coin account path', async () => {
    const ltc = await keyring.createAndSaveKey(keyFor(litecoin));
    const doge = await keyring.createAndSaveKey(keyFor(dogecoin));
    expect(litecoin.displayAddress(ltc.address)).toBe(
      'ltc1qjmxnz78nmc8nq77wuxh25n2es7rzm5c2rkk4wh',
    );
    expect(dogecoin.displayAddress(doge.address)).toBe(
      'DBus3bamQjgJULBJtYXpEzDWQRwF5iwxgC',
    );
    expect(ltc.extendedPublicKey).toBeTruthy();
    expect(doge.extendedPublicKey).toBeTruthy();
  }, 20_000);

  it('lists only the accounts of the coin', async () => {
    const accounts: Record<string, EnkryptAccount> = {
      btc: await keyring.createAndSaveKey(keyFor(bitcoin)),
      ltc: await keyring.createAndSaveKey(keyFor(litecoin)),
      doge: await keyring.createAndSaveKey(keyFor(dogecoin)),
      test: await keyring.createAndSaveKey(keyFor(bitcoinTest)),
    };
    // an older single-address account on the coin's path, and an imported key
    const legacy = {
      ...accounts.ltc,
      address: 'legacy',
      basePath: "m/49'/2'/0'/0",
    };
    const imported = {
      ...accounts.btc,
      address: 'imported',
      basePath: 'imported',
      walletType: WalletType.privkey,
    };
    stored.accounts = [...Object.values(accounts), legacy, imported];
    const addressesOn = async (name: NetworkNames) =>
      (await getAccountsByNetworkName(name)).map(a => a.address);
    expect(await addressesOn(NetworkNames.Bitcoin)).toEqual([
      accounts.btc.address,
      'imported',
    ]);
    expect(await addressesOn(NetworkNames.Litecoin)).toEqual([
      accounts.ltc.address,
      'legacy',
      'imported',
    ]);
    expect(await addressesOn(NetworkNames.Dogecoin)).toEqual([
      accounts.doge.address,
      'imported',
    ]);
    expect(await addressesOn(NetworkNames.BitcoinTest)).toEqual([
      accounts.test.address,
      'imported',
    ]);
  }, 40_000);
});

describe('Signing with a change address of a coin account', () => {
  /** a transaction paying 100000 to the script, as a coin to spend */
  const fundingTx = (output: Buffer) => {
    const tx = new Transaction();
    tx.addInput(Buffer.alloc(32, 1), 0);
    tx.addOutput(output, 100000);
    return tx;
  };

  it('signs a Dogecoin P2PKH input from the raw transaction', async () => {
    const account = await keyring.createAndSaveKey(keyFor(dogecoin));
    const hdPath = { change: 1, index: 2 };
    const publicKey = deriveChildPublicKey(
      account.extendedPublicKey!,
      hdPath.change,
      hdPath.index,
    );
    const pubkey = Buffer.from(publicKey.replace('0x', ''), 'hex');
    const { output, address } = payments.p2pkh({
      pubkey,
      network: dogecoin.networkInfo,
    });
    const funding = fundingTx(output!);
    const signed = await TransactionSigner({
      account,
      network: dogecoin,
      payload: {
        inputs: [
          {
            hash: funding.getId(),
            index: 0,
            raw: funding.toHex(),
            witnessUtxo: { script: output!.toString('hex'), value: 100000 },
            hdPath,
            publicKey,
          },
        ],
        outputs: [{ address: address!, value: 99000 }],
      },
    } as any);
    expect(signed.ins[0].sequence).toBe(0xfffffffd);
    const [signature, signer] = script.decompile(signed.ins[0].script)! as [
      Buffer,
      Buffer,
    ];
    expect(signer.equals(pubkey)).toBe(true);
    const hash = signed.hashForSignature(0, output!, Transaction.SIGHASH_ALL);
    const { signature: rs } = script.signature.decode(signature);
    expect(verify(rs, hash, pubkey)).toBe(true);
  }, 20_000);

  it('signs a Litecoin P2WPKH input', async () => {
    const account = await keyring.createAndSaveKey(keyFor(litecoin));
    const hdPath = { change: 1, index: 0 };
    const publicKey = deriveChildPublicKey(
      account.extendedPublicKey!,
      hdPath.change,
      hdPath.index,
    );
    const pubkey = Buffer.from(publicKey.replace('0x', ''), 'hex');
    const { output, address } = payments.p2wpkh({
      pubkey,
      network: litecoin.networkInfo,
    });
    const funding = fundingTx(output!);
    const signed = await TransactionSigner({
      account,
      network: litecoin,
      payload: {
        inputs: [
          {
            hash: funding.getId(),
            index: 0,
            witnessUtxo: { script: output!.toString('hex'), value: 100000 },
            hdPath,
            publicKey,
          },
        ],
        outputs: [{ address: address!, value: 99000 }],
      },
    } as any);
    const [signature, signer] = signed.ins[0].witness;
    expect(signer.equals(pubkey)).toBe(true);
    const scriptCode = payments.p2pkh({ pubkey }).output!;
    const hash = signed.hashForWitnessV0(
      0,
      scriptCode,
      100000,
      Transaction.SIGHASH_ALL,
    );
    const { signature: rs } = script.signature.decode(signature);
    expect(verify(rs, hash, pubkey)).toBe(true);
  }, 20_000);
});
