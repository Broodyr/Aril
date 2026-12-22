// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EnkryptAccount, SignerType } from '@enkryptcom/types';
import { InternalMethods } from '@/types/messenger';
import {
  MessageSigner as signEthereumMessage,
  TransactionSigner as signEthereumTransaction,
  TypedMessageSigner as signTypedData,
} from '@/providers/ethereum/ui/libs/signer';
import {
  MessageSigner as signBitcoinMessage,
  PSBTSigner,
} from '@/providers/bitcoin/ui/libs/signer';
import {
  MessageSigner as signPolkadotMessage,
  TransactionSigner as signPolkadotTransaction,
} from '@/providers/polkadot/ui/libs/signer';
import {
  MessageSigner as signSolanaMessage,
  TransactionSigner as signSolanaTransaction,
} from '@/providers/solana/ui/libs/signer';
import sign from '../internal/sign';

vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock('@enkryptcom/hw-wallets', () => ({ default: class {} }));
vi.mock('@/libs/exposed-keys', () => ({ recordExposedKey: vi.fn() }));
vi.mock('@/providers/polkadot/libs/signing-utils', () => ({
  signPayload: () => '0x00',
  payloadSignTransform: () => '0x00',
}));
vi.mock('@/libs/messenger/internal-messenger', () => ({
  default: (request: any) => sign(keyring as any, request),
}));

const keyring = { sign: vi.fn(async () => '0x' + '01'.repeat(65)) };
const accountOf = (signerType: SignerType) =>
  ({ address: '0x02' + '11'.repeat(32), signerType }) as EnkryptAccount;
const request = (...params: unknown[]) => ({
  method: InternalMethods.sign,
  params,
});

beforeEach(() => {
  keyring.sign.mockClear();
});

describe('background sign', () => {
  const account = accountOf(SignerType.ed25519sol);

  it('signs with a key of a type the caller expects', async () => {
    const expected = [SignerType.sr25519, SignerType.ed25519sol];
    const res = await sign(keyring as any, request('0x00', account, expected));
    expect(res.error).toBeUndefined();
    expect(keyring.sign).toHaveBeenCalledWith('0x00', account);
  });

  it.each([
    ['another type', [SignerType.secp256k1]],
    ['no types', []],
    ['nothing', undefined],
    ['null', null],
    ['a bare string', 'ed25519-sol, secp256k1'],
  ])('refuses when the caller expects %s', async (_name, expected) => {
    const res = await sign(keyring as any, request('0x00', account, expected));
    expect(res.error).toBeTruthy();
    expect(keyring.sign).not.toHaveBeenCalled();
  });

  it('refuses a request without an account or key types', async () => {
    for (const params of [
      ['0x00', account],
      ['0x00', undefined, [SignerType.ed25519sol]],
      ['0x00', {}, [null]],
    ])
      expect(
        (await sign(keyring as any, request(...params))).error,
      ).toBeTruthy();
    expect(keyring.sign).not.toHaveBeenCalled();
  });
});

describe('each provider signs only with its own keys', () => {
  const network = { name: 'network', networkInfo: {} } as any;
  const payload = Buffer.alloc(32, 1);
  const signers: [string, SignerType[], (acc: EnkryptAccount) => any][] = [
    [
      'Ethereum transaction',
      [SignerType.secp256k1],
      account =>
        signEthereumTransaction({
          account,
          network,
          payload: {
            getHashedMessageToSign: () => payload,
            addSignature: () => ({}),
          } as any,
        }),
    ],
    [
      'Ethereum message',
      [SignerType.secp256k1],
      account => signEthereumMessage({ account, network, payload }),
    ],
    [
      'Ethereum typed data',
      [SignerType.secp256k1],
      account =>
        signTypedData({
          account,
          network,
          version: 'V4',
          typedData: {
            types: { EIP712Domain: [], Note: [{ name: 'a', type: 'string' }] },
            primaryType: 'Note',
            domain: {},
            message: { a: 'b' },
          },
        }),
    ],
    [
      'Bitcoin input',
      [SignerType.secp256k1btc],
      account => PSBTSigner(account, network).sign(payload),
    ],
    [
      'Bitcoin message',
      [SignerType.secp256k1btc],
      account =>
        signBitcoinMessage({ account, network, payload, type: 'ecdsa' }),
    ],
    [
      'Polkadot transaction',
      [SignerType.sr25519, SignerType.ed25519, SignerType.ecdsa],
      account =>
        signPolkadotTransaction({ account, network, payload: {} as any }),
    ],
    [
      'Polkadot message',
      [SignerType.sr25519, SignerType.ed25519, SignerType.ecdsa],
      account => signPolkadotMessage({ account, payload }),
    ],
    [
      'Solana transaction',
      [SignerType.ed25519sol],
      account =>
        signSolanaTransaction({ account, network, transaction: payload }),
    ],
    [
      'Solana message',
      [SignerType.ed25519sol],
      account => signSolanaMessage({ account, network, payload: '0x00' }),
    ],
  ];

  it.each(signers)('%s', async (_name, own, signWith) => {
    for (const signerType of Object.values(SignerType)) {
      keyring.sign.mockClear();
      const error = await Promise.resolve()
        .then(() => signWith(accountOf(signerType)))
        .then(
          res => res?.error,
          e => e.error ?? e,
        );
      const allowed = own.includes(signerType);
      expect(keyring.sign, signerType).toHaveBeenCalledTimes(allowed ? 1 : 0);
      expect(!error, signerType).toBe(allowed);
    }
  });
});
