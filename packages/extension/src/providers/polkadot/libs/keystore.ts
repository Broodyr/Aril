import { decodePair } from '@polkadot/keyring/pair/decode';
import type { KeyringPair$Json } from '@polkadot/keyring/types';
import { hexToU8a, isHex, u8aEq, u8aToHex } from '@polkadot/util';
import {
  decodeAddress,
  ed25519PairFromSeed,
  sr25519PairFromSeed,
  sr25519Sign,
  sr25519Verify,
} from '@polkadot/util-crypto';
import { polkadotEncodeAddress } from '@enkryptcom/utils';
import { KeyPairAdd, SignerType } from '@enkryptcom/types';

// Fork: only the key in a keystore file is protected by its password. The
// address and the key type next to it can be changed by anyone, so both are
// checked against the key.

type Pair = { publicKey: Uint8Array; secretKey: Uint8Array };

const NOT_ITS_KEY =
  'This file was damaged or changed, so it was not imported: ';

/** The pair that belongs to the secret key, which older files give as a seed. */
const pairOf = (type: SignerType, { publicKey, secretKey }: Pair): Pair => {
  if (type === SignerType.ed25519)
    return ed25519PairFromSeed(secretKey.slice(0, 32));
  if (secretKey.length === 32) return sr25519PairFromSeed(secretKey);
  // the public key can't be worked out here, but a signature shows whether the
  // one in the file is right
  const message = new Uint8Array(32);
  const signature = sr25519Sign(message, { publicKey, secretKey });
  if (!sr25519Verify(message, signature, publicKey))
    throw new Error('the public key is not that of the secret key');
  return { publicKey, secretKey };
};

const isAddressOf = (address: string, publicKey: Uint8Array): boolean => {
  try {
    // any network's format of the same key
    return u8aEq(decodeAddress(address), publicKey);
  } catch {
    return false;
  }
};

const getAccountFromJSON = (
  json: KeyringPair$Json,
  password: string,
): KeyPairAdd => {
  if (!json.encoding || !json.encoded)
    throw new Error('Invalid substrate keystore file');
  const type = (
    Array.isArray(json.encoding.content)
      ? json.encoding.content[1]
      : SignerType.ed25519
  ) as SignerType;
  // Accounts of other types can't be used on any network here. They were
  // imported all the same, and then never listed.
  if (type !== SignerType.ed25519 && type !== SignerType.sr25519)
    throw new Error(
      `This file holds a key of the type "${type}". Only sr25519 and ed25519 keys can be used here.`,
    );
  const inFile = decodePair(
    password,
    isHex(json.encoded)
      ? hexToU8a(json.encoded)
      : Buffer.from(json.encoded, 'base64'),
    json.encoding.type,
  );
  let pair: Pair;
  try {
    pair = pairOf(type, inFile);
    if (!u8aEq(pair.publicKey, inFile.publicKey))
      throw new Error('the public key is not that of the secret key');
  } catch {
    throw new Error(`${NOT_ITS_KEY}its key is not of the type it gives.`);
  }
  if (!isAddressOf(json.address, pair.publicKey))
    throw new Error(`${NOT_ITS_KEY}its address belongs to another key.`);
  return {
    address: polkadotEncodeAddress(pair.publicKey),
    publicKey: u8aToHex(pair.publicKey),
    privateKey: u8aToHex(pair.secretKey),
    signerType: type,
    name: (json.meta?.name as string) || '',
  };
};

export { getAccountFromJSON };
