import { InternalMethods, InternalOnMessageResponse } from '@/types/messenger';
import { SignerTransactionOptions, SignerMessageOptions } from '../types';
import sendUsingInternalMessengers from '@/libs/messenger/internal-messenger';
import { hexToBuffer, bufferToHex } from '@enkryptcom/utils';
import { Psbt, Transaction } from '@/providers/bitcoin/libs/bitcoinjs';
import { secp256k1 } from 'ethereum-cryptography/secp256k1';
import { BitcoinNetwork, PaymentType } from '../../types/bitcoin-network';
import { BTCAddressPath, EnkryptAccount, SignerType } from '@enkryptcom/types';
import { signMessageOfBIP322Simple } from '../../libs/bip322-message-sign';
import { magicHash, toCompact } from '../../libs/sign-message-utils';

// Fork: key, when given, is another address of a BIP-84 account (a change or
// later receive address); the account's own address signs by default.
const PSBTSigner = (
  account: EnkryptAccount,
  network: BitcoinNetwork,
  key?: { publicKey: string; addressPath: BTCAddressPath },
) => {
  return {
    publicKey: hexToBuffer(key?.publicKey ?? account.address),
    network: network.networkInfo,
    sign: (hash: Buffer): Promise<Buffer> => {
      return sendUsingInternalMessengers({
        method: InternalMethods.sign,
        params: [
          bufferToHex(hash),
          key ? { ...account, addressPath: key.addressPath } : account,
          [SignerType.secp256k1btc],
        ],
      }).then(res => {
        if (res.error) {
          return Promise.reject({
            error: res.error,
          });
        } else {
          return hexToBuffer(JSON.parse(res.result!)).subarray(0, 64);
        }
      });
    },
  };
};

const isSignedBy = (publicKey: Buffer, hash: Buffer, signature: Buffer) =>
  secp256k1.verify(signature, hash, publicKey);

const RBF_SEQUENCE = 0xfffffffd;

const TransactionSigner = async (
  options: SignerTransactionOptions,
): Promise<Transaction> => {
  const { account, network, payload } = options;
  const tx = new Psbt({
    network: network.networkInfo,
    maximumFeeRate: network.networkInfo.maxFeeRate,
  });
  payload.inputs
    .map(u => {
      const res: {
        hash: string;
        index: number;
        sequence: number;
        witnessUtxo?: { script: Buffer; value: number };
        nonWitnessUtxo?: Buffer;
      } = {
        hash: u.hash,
        index: u.index,
        // Fork: signal opt-in RBF (BIP-125) so stuck transactions can be bumped.
        sequence: RBF_SEQUENCE,
      };
      if (network.networkInfo.paymentType === PaymentType.P2WPKH) {
        res.witnessUtxo = {
          script: Buffer.from(u.witnessUtxo.script, 'hex'),
          value: u.witnessUtxo.value,
        };
      } else if (network.networkInfo.paymentType === PaymentType.P2PKH) {
        res.nonWitnessUtxo = Buffer.from(u.raw, 'hex');
      }
      return res;
    })
    .forEach(input => tx.addInput(input));
  payload.outputs.forEach(output => tx.addOutput(output));
  // Inputs can belong to different addresses of the account, so each is
  // signed with its own key (bitcoinjs checks the key matches the input).
  const accountSigner = PSBTSigner(account, network);
  for (const [i, input] of payload.inputs.entries()) {
    await tx.signInputAsync(
      i,
      input.hdPath
        ? PSBTSigner(account, network, {
            publicKey: input.publicKey,
            addressPath: input.hdPath,
          })
        : accountSigner,
    );
  }
  // Fork: a coin signed with another account's key would only be refused by the
  // network, without a word on why.
  if (!tx.validateSignaturesOfAllInputs(isSignedBy))
    throw new Error('A signature is missing or wrong');
  tx.finalizeAllInputs();
  return tx.extractTransaction();
};

const MessageSigner = (
  options: SignerMessageOptions,
): Promise<InternalOnMessageResponse> => {
  const { account, payload, network } = options;
  if (options.type === 'bip322-simple') {
    const signer = PSBTSigner(account, network);
    return signMessageOfBIP322Simple({
      address: account.address,
      message: payload.toString(),
      network: network,
      Signer: signer,
    })
      .then(sig => {
        return {
          result: JSON.stringify(sig),
        };
      })
      .catch(e => {
        return {
          error: {
            message: e.message,
            code: -1,
          },
        };
      });
  } else {
    const signer = {
      sign: (
        hash: Buffer,
      ): Promise<{ signature: Buffer; recovery: number }> => {
        return sendUsingInternalMessengers({
          method: InternalMethods.sign,
          params: [bufferToHex(hash), account, [SignerType.secp256k1btc]],
        }).then(res => {
          if (res.error) {
            return Promise.reject({
              error: res.error,
            });
          } else {
            const sigBuffer = hexToBuffer(JSON.parse(res.result!));
            return {
              signature: sigBuffer.subarray(0, 64),
              recovery: sigBuffer[64],
            };
          }
        });
      },
    };
    const mHash = magicHash(payload, network.networkInfo.messagePrefix);
    return signer.sign(mHash).then(sig => {
      return {
        result: JSON.stringify(
          toCompact(sig.recovery, sig.signature, true).toString('base64'),
        ),
      };
    });
  }
};

export { TransactionSigner, MessageSigner, PSBTSigner };
