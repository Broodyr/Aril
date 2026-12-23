import { beforeEach, describe, expect, it, vi } from 'vitest';
import { payments } from 'bitcoinjs-lib';
import { secp256k1 } from 'ethereum-cryptography/secp256k1';
import networks from '../networks';
import { TransactionSigner } from '../ui/libs/signer';

// Fork: every signature is checked before a transaction is finished.

const { state } = vi.hoisted(() => {
  // jsdom brings its own binary types, which the crypto libraries refuse
  globalThis.Uint8Array = Object.getPrototypeOf(Buffer);
  return { state: { sign: (_hash: string): string => '' } };
});
vi.mock('@/libs/messenger/internal-messenger', () => ({
  default: async ({ params }: any) => ({
    result: JSON.stringify(state.sign(params[0])),
  }),
}));

const { bitcoin } = networks;
const key = (n: number) => Buffer.alloc(32, n);
const publicKey = (n: number) =>
  Buffer.from(secp256k1.getPublicKey(key(n), true));
const signWith = (n: number) => (hash: string) =>
  `0x${Buffer.from(
    secp256k1
      .sign(Buffer.from(hash.slice(2), 'hex'), key(n))
      .toCompactRawBytes(),
  ).toString('hex')}00`;
const paymentOf = (n: number) =>
  payments.p2wpkh({ pubkey: publicKey(n), network: bitcoin.networkInfo });

const sign = () =>
  TransactionSigner({
    account: { address: `0x${publicKey(1).toString('hex')}` } as any,
    network: bitcoin,
    payload: {
      inputs: [
        {
          hash: 'ab'.repeat(32),
          index: 0,
          witnessUtxo: {
            script: paymentOf(1).output!.toString('hex'),
            value: 10_000,
          },
        },
      ],
      outputs: [{ address: paymentOf(3).address!, value: 9_000 }],
    },
  });

describe('Bitcoin signer', () => {
  beforeEach(() => {
    state.sign = signWith(1);
  });

  it('finishes a transaction that is signed right', async () => {
    const tx = await sign();
    expect(tx.outs).toHaveLength(1);
    expect(tx.ins[0].witness).toHaveLength(2);
  });

  it('refuses one signed with another key', async () => {
    state.sign = signWith(2);
    await expect(sign()).rejects.toThrow('signature');
  });
});
