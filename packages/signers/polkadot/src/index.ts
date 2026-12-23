/* eslint-disable class-methods-use-this */
import {
  SignerInterface,
  Errors,
  SignerType,
  KeyPair as KRKeyPair,
  MnemonicWithExtraWord,
} from "@enkryptcom/types";
import { bufferToHex, hexToBuffer } from "@enkryptcom/utils";
import { waitReady } from "@polkadot/wasm-crypto";
import {
  sr25519PairFromSeed,
  ed25519PairFromSeed,
  secp256k1PairFromSeed,
  ed25519Sign,
  secp256k1Sign,
  sr25519Sign,
  ed25519Verify,
  secp256k1Verify,
  sr25519Verify,
  keyExtractSuri,
  keyFromPath,
  mnemonicToMiniSecret,
  encodeAddress,
  blake2AsU8a,
} from "@polkadot/util-crypto";
import assert from "assert";
import { KeyPair, SignOptions } from "./types";

const SUBSTRATE_PREFIX = 42;

export { SignerType };

/** Accounts imported from an ecdsa keystore file by older builds hold only 32 of
 * the 33 bytes of their public key. */
const wholeEcdsaKey = ({ secretKey, publicKey }: KeyPair): Uint8Array => {
  if (publicKey.length !== 32) return publicKey;
  const whole = secp256k1PairFromSeed(secretKey).publicKey;
  return Buffer.from(publicKey).equals(whole.subarray(0, 32))
    ? whole
    : publicKey;
};

export class PolkadotSigner implements SignerInterface {
  type: SignerType;

  constructor(signer: SignerType) {
    this.type = signer;
  }

  async generate(
    mnemonic: MnemonicWithExtraWord,
    derivationPath = "",
    options: SignOptions = { onlyJS: false },
  ): Promise<KRKeyPair> {
    await waitReady();
    const uriString = mnemonic.extraWord
      ? `${mnemonic.mnemonic}${derivationPath}///${mnemonic.extraWord}`
      : `${mnemonic.mnemonic}${derivationPath}`;
    const { path, phrase, password } = keyExtractSuri(uriString);
    const seed = mnemonicToMiniSecret(
      phrase,
      password,
      undefined,
      options.onlyJS,
    );
    let pair: KeyPair;
    switch (this.type) {
      case SignerType.ecdsa:
        pair = keyFromPath(
          secp256k1PairFromSeed(seed, options.onlyJS),
          path,
          "ecdsa",
        );
        break;
      case SignerType.ed25519:
        pair = keyFromPath(
          ed25519PairFromSeed(seed, options.onlyJS),
          path,
          "ed25519",
        );
        break;
      case SignerType.sr25519:
        pair = keyFromPath(sr25519PairFromSeed(seed), path, "sr25519");
        break;
      default:
        throw new Error(Errors.SigningErrors.NotSupported);
    }
    return {
      address:
        this.type === SignerType.ecdsa
          ? encodeAddress(blake2AsU8a(pair.publicKey), SUBSTRATE_PREFIX)
          : encodeAddress(pair.publicKey, SUBSTRATE_PREFIX),
      privateKey: bufferToHex(pair.secretKey),
      publicKey: bufferToHex(pair.publicKey),
    };
  }

  async verify(
    msgHash: string,
    sig: string,
    publicKey: string,
  ): Promise<boolean> {
    await waitReady();
    const message = hexToBuffer(msgHash);
    const signature = hexToBuffer(sig);
    const key = hexToBuffer(publicKey);
    // Not signatureVerify, which has to guess the type: it takes the first byte
    // of an ecdsa signature for one if it is 0, 1 or 2.
    switch (this.type) {
      case SignerType.ecdsa:
        return secp256k1Verify(message, signature, key, "blake2");
      case SignerType.ed25519:
        return ed25519Verify(message, signature, key);
      case SignerType.sr25519:
        return sr25519Verify(message, signature, key);
      default:
        throw new Error(Errors.SigningErrors.NotSupported);
    }
  }

  async sign(
    msgHash: string,
    keyPair: KRKeyPair,
    options: SignOptions = { onlyJS: false },
  ): Promise<string> {
    const msgHashBuffer = hexToBuffer(msgHash);
    const pair: KeyPair = {
      secretKey: hexToBuffer(keyPair.privateKey),
      publicKey: hexToBuffer(keyPair.publicKey),
    };
    await waitReady();
    let sig: Uint8Array;
    let { publicKey } = pair;
    switch (this.type) {
      case SignerType.ecdsa:
        sig = secp256k1Sign(msgHashBuffer, pair, "blake2", options.onlyJS);
        publicKey = wholeEcdsaKey(pair);
        break;
      case SignerType.ed25519:
        sig = ed25519Sign(msgHashBuffer, pair, options.onlyJS);
        break;
      case SignerType.sr25519:
        sig = sr25519Sign(msgHashBuffer, pair);
        break;
      default:
        throw new Error(Errors.SigningErrors.NotSupported);
    }
    assert(
      await this.verify(
        bufferToHex(msgHashBuffer),
        bufferToHex(sig),
        bufferToHex(publicKey),
      ),
      Errors.SigningErrors.UnableToVerify,
    );
    return bufferToHex(sig);
  }
}
