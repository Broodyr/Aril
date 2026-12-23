// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { decode as wifDecode } from 'wif';
import { sha256 } from 'ethereum-cryptography/sha256';
import { secp256k1 } from 'ethereum-cryptography/secp256k1';
import { BitcoinSigner } from '@enkryptcom/signer-bitcoin';
import { bufferToHex } from '@enkryptcom/utils';
import networks from '../networks';
import { BitcoinNetwork } from '../types/bitcoin-network';
import { MessageSigner } from '../ui/libs/signer';

// Each coin has its own first words in a signed message, so that one for one
// chain doesn't count on another.

const { state } = vi.hoisted(() => ({
  state: { sign: async (_hash: string): Promise<string> => '' },
}));
vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock('@/libs/messenger/internal-messenger', () => ({
  default: async ({ params }: any) => ({
    result: JSON.stringify(await state.sign(params[0])),
  }),
}));

const KEY = Buffer.from(
  wifDecode('cUeKHd5orzT3mz8P9pxyREHfsWtVfgsfDjiZZBcjUBAaGk1BTj7N').privateKey,
);
const PUBLIC_KEY = bufferToHex(secp256k1.getPublicKey(KEY, true));
const TEXT = 'This is just a test message';
state.sign = hash =>
  new BitcoinSigner().sign(hash, {
    privateKey: bufferToHex(KEY),
    publicKey: PUBLIC_KEY,
    address: '',
  });

const sign = async (network: BitcoinNetwork, text: string) => {
  const { result } = await MessageSigner({
    account: { address: PUBLIC_KEY } as any,
    network,
    payload: Buffer.from(text, 'utf8'),
    type: 'ecdsa',
  });
  return JSON.parse(result!) as string;
};
/** who signed, for a verifier that puts these words in front */
const signerOf = (signature: string, words: string, text: string) => {
  const bytes = Buffer.from(signature, 'base64');
  const message = Buffer.from(text, 'utf8');
  const hash = sha256(
    sha256(
      Buffer.concat([
        Buffer.from([words.length]),
        Buffer.from(words),
        Buffer.from([message.length]),
        message,
      ]),
    ),
  );
  return bufferToHex(
    secp256k1.Signature.fromCompact(bytes.subarray(1))
      .addRecoveryBit((bytes[0] - 27) & 3)
      .recoverPublicKey(hash)
      .toRawBytes(true),
  );
};

describe('A signed message', () => {
  it.each([
    [
      // test/functional/rpc_signmessagewithprivkey.py of Bitcoin Core
      networks.bitcoin,
      'INbVnW4e6PeRmsv2Qgu8NuopvrVjkcxob+sX8OcZG0SALhWybUjzMLPdAsXI46YZGb0KQTRii+wWIQzRpG/U+S0=',
    ],
    [
      // test/functional/rpc_signmessage.py of Litecoin Core, with the same key
      networks.litecoin,
      'IGve8AOjIcu+a/nYW1PABSfmp2oQlEqLIOwPgNW5/Y5teggr8S0vy4SMdjL2Viv3iuBZjJbhvyBo0tv5m3H63b8=',
    ],
  ])('is as that chain’s own software makes it', async (network, signature) => {
    expect(await sign(network, TEXT)).toBe(signature);
  });

  it.each([
    [networks.bitcoin, 'Bitcoin Signed Message:\n'],
    [networks.bitcoinTest, 'Bitcoin Signed Message:\n'],
    [networks.litecoin, 'Litecoin Signed Message:\n'],
    // strMessageMagic in Dogecoin Core's src/validation.cpp
    [networks.dogecoin, 'Dogecoin Signed Message:\n'],
  ])('starts with the words of its chain', async (network, words) => {
    expect(network.networkInfo.messagePrefix).toBe(
      String.fromCharCode(words.length) + words,
    );
    const text = 'Hello, “world”';
    const signature = await sign(network, text);
    expect(signerOf(signature, words, text)).toBe(PUBLIC_KEY);
  });

  it('for one chain isn’t one for another', async () => {
    const all = await Promise.all(
      [networks.bitcoin, networks.litecoin, networks.dogecoin].map(network =>
        sign(network, TEXT),
      ),
    );
    expect(new Set(all).size).toBe(3);
  });
});
