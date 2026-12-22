import bs58 from 'bs58';
import { Wallet } from '@ethereumjs/wallet';
import { bufferToHex, hexToBuffer } from '@enkryptcom/utils';
import { type KeyPairAdd, SignerType } from '@enkryptcom/types';
import { decode as wifDecode } from 'wif';
import { ProviderName } from '@/types/provider';
import { getPublicKey } from '@noble/secp256k1';
import { Keypair } from '@solana/web3.js';

/** The account of a private key as its chain's wallets export it, or null if it
 * isn't one. Says nothing about why: the reason could quote the key. */
export const readPrivateKey = (
  provider: ProviderName,
  text: string,
): KeyPairAdd | null => {
  const key = text.trim();
  try {
    if (provider === ProviderName.ethereum) {
      const wallet = new Wallet(hexToBuffer(key));
      return {
        privateKey: wallet.getPrivateKeyString(),
        publicKey: wallet.getPublicKeyString(),
        address: wallet.getAddressString(),
        name: '',
        signerType: SignerType.secp256k1,
      };
    }
    if (provider === ProviderName.bitcoin) {
      const { privateKey } = wifDecode(key);
      return {
        privateKey: bufferToHex(privateKey),
        publicKey: bufferToHex(getPublicKey(privateKey)),
        address: bufferToHex(getPublicKey(privateKey, true)),
        name: '',
        signerType: SignerType.secp256k1btc,
      };
    }
    if (provider === ProviderName.solana) {
      const decoded = bs58.decode(key);
      // also checks that its two halves belong together
      const publicKey = bufferToHex(
        Keypair.fromSecretKey(decoded).publicKey.toBuffer(),
      );
      return {
        privateKey: bufferToHex(decoded),
        publicKey,
        address: publicKey,
        name: '',
        signerType: SignerType.ed25519sol,
      };
    }
  } catch {
    // not a key
  }
  return null;
};
