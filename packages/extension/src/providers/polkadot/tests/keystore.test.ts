// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { Keyring } from '@polkadot/keyring';
import type { KeyringPair$Json } from '@polkadot/keyring/types';
import { hexToU8a, u8aConcat, u8aToHex } from '@polkadot/util';
import {
  ed25519PairFromSeed,
  encodeAddress,
  jsonEncrypt,
} from '@polkadot/util-crypto';
import { PolkadotSigner } from '@enkryptcom/signer-polkadot';
import { SignerType } from '@enkryptcom/types';
import { getAccountFromJSON } from '../libs/keystore';

const PASSWORD = 'the password of the file';
const HASH = `0x${'12'.repeat(32)}`;
const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY'; // sr25519
const ALICE_ED = '5FA9nQDVg267DEd8m1ZypXLBnvN7SFxYwV7ndqSYGiN9TTpu';
const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

type Type = 'sr25519' | 'ed25519' | 'ecdsa' | 'ethereum';
// as polkadot-js, Talisman and SubWallet export an account
const file = (
  type: Type,
  changes: Partial<KeyringPair$Json> = {},
  prefix = 42,
): KeyringPair$Json => {
  const keyring = new Keyring({ type, ss58Format: prefix });
  const pair =
    type === 'ethereum'
      ? keyring.addFromSeed(new Uint8Array(32).fill(7))
      : keyring.addFromUri('//Alice', { name: 'Alice' });
  return { ...pair.toJson(PASSWORD), ...changes };
};
const importing = (json: KeyringPair$Json) => () =>
  getAccountFromJSON(json, PASSWORD);

describe('A Polkadot keystore file', () => {
  it.each([
    ['sr25519' as const, ALICE],
    ['ed25519' as const, ALICE_ED],
  ])('of the type %s is imported and signs', async (type, address) => {
    const account = getAccountFromJSON(file(type), PASSWORD);
    expect(account).toMatchObject({ address, signerType: type, name: 'Alice' });
    const signer = new PolkadotSigner(type as SignerType);
    const signature = await signer.sign(HASH, account);
    expect(await signer.verify(HASH, signature, account.publicKey)).toBe(true);
  });

  it.each([0, 2, 5, 42, 1284])(
    'can have its address in the format of network %i',
    prefix => {
      const json = file('sr25519', {}, prefix);
      expect(json.address).toBe(encodeAddress(ALICE, prefix));
      expect(getAccountFromJSON(json, PASSWORD).address).toBe(ALICE);
    },
  );

  it('of an old version holds a seed', () => {
    const seed = hexToU8a(`0x${'07'.repeat(32)}`);
    const pair = ed25519PairFromSeed(seed);
    const body = u8aConcat(
      [48, 83, 2, 1, 1, 48, 5, 6, 3, 43, 101, 112, 4, 34, 4, 32],
      seed,
      [161, 35, 3, 33, 0],
      pair.publicKey,
    );
    const json = {
      ...jsonEncrypt(body, ['pkcs8', 'ed25519'], PASSWORD),
      address: encodeAddress(pair.publicKey, 42),
      meta: {},
    } as KeyringPair$Json;
    expect(getAccountFromJSON(json, PASSWORD)).toMatchObject({
      publicKey: u8aToHex(pair.publicKey),
      privateKey: u8aToHex(pair.secretKey),
    });
  });

  it.each([
    ['another account', BOB],
    ['another account, in hex', `0x${'22'.repeat(32)}`],
    ['nothing', ''],
    ['no address', 'hello'],
  ])('is refused if its address is %s', (_name, address) => {
    expect(importing(file('sr25519', { address }))).toThrow(
      /address belongs to another key/,
    );
  });

  it.each([
    ['sr25519' as const, 'ed25519'],
    ['ed25519' as const, 'sr25519'],
  ])('is refused if it holds %s and says %s', (type, claimed) => {
    const json = file(type);
    json.encoding = { ...json.encoding, content: ['pkcs8', claimed as Type] };
    expect(importing(json)).toThrow(/not of the type it gives/);
  });

  it.each(['ecdsa' as const, 'ethereum' as const])(
    'of the type %s is refused, since no network here can use it',
    type => expect(importing(file(type))).toThrow(/Only sr25519 and ed25519/),
  );

  it('needs its password', () => {
    expect(() => getAccountFromJSON(file('sr25519'), 'wrong')).toThrow(
      /passphrase/,
    );
  });
});
