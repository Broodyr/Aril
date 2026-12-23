import { mnemonicToSeed } from "bip39";
import {
  Errors,
  SignerInterface,
  KeyPair,
  MnemonicWithExtraWord,
} from "@enkryptcom/types";
import { hexToBuffer, bufferToHex } from "@enkryptcom/utils";
import { getPublicKey, verify, sign } from "@noble/secp256k1";
import HDkey from "hdkey";

export class BitcoinSigner implements SignerInterface {
  async generate(
    mnemonic: MnemonicWithExtraWord,
    derivationPath = "",
  ): Promise<KeyPair> {
    const seed = await mnemonicToSeed(mnemonic.mnemonic, mnemonic.extraWord);
    const hdkey = HDkey.fromMasterSeed(seed);
    const key = hdkey.derive(derivationPath);
    return {
      address: bufferToHex(getPublicKey(key.privateKey, true)),
      privateKey: bufferToHex(key.privateKey),
      publicKey: bufferToHex(getPublicKey(key.privateKey)),
    };
  }

  /** xpub of the node at derivationPath (a BIP-84 account: m/84'/0'/<a>') */
  async getExtendedPublicKey(
    mnemonic: MnemonicWithExtraWord,
    derivationPath: string,
  ): Promise<string> {
    const seed = await mnemonicToSeed(mnemonic.mnemonic, mnemonic.extraWord);
    return HDkey.fromMasterSeed(seed).derive(derivationPath).publicExtendedKey;
  }

  async verify(
    msgHash: string,
    sig: string,
    publicKey: string,
  ): Promise<boolean> {
    // the last byte only helps to find the public key; the library takes no
    // signature that still has it
    return verify(
      hexToBuffer(sig).subarray(0, 64),
      hexToBuffer(msgHash),
      hexToBuffer(publicKey),
    );
  }

  async sign(msgHash: string, keyPair: KeyPair): Promise<string> {
    const msgHashBuffer = hexToBuffer(msgHash);
    const privateKeyBuffer = hexToBuffer(keyPair.privateKey);
    const rsig = await sign(msgHashBuffer, privateKeyBuffer, {
      der: false,
      recovered: true,
    });
    const signature = Buffer.concat([rsig[0], Buffer.from([rsig[1]])]);
    const isValid = await this.verify(
      bufferToHex(msgHashBuffer),
      bufferToHex(signature),
      keyPair.publicKey,
    );
    if (!isValid) {
      throw new Error(Errors.SigningErrors.UnableToVerify);
    }
    return bufferToHex(signature);
  }
}

/** Compressed public key of <xpub>/<change>/<index>, hex like KeyPair.address */
export const deriveChildPublicKey = (
  extendedPublicKey: string,
  change: number,
  index: number,
): string =>
  bufferToHex(
    HDkey.fromExtendedKey(extendedPublicKey)
      .deriveChild(change)
      .deriveChild(index).publicKey!,
  );
