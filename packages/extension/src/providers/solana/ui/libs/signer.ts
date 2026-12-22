import { InternalMethods, InternalOnMessageResponse } from '@/types/messenger';
import {
  SolInternalSignMessageRequest,
  SolInternalSignTransactionRequest,
} from '../types';
import { SignerType } from '@enkryptcom/types';
import { bufferToHex, hexToBuffer } from '@enkryptcom/utils';
import sendUsingInternalMessengers from '@/libs/messenger/internal-messenger';

/**
 * Sign a transaction
 */
const TransactionSigner = (
  options: SolInternalSignTransactionRequest,
): Promise<Buffer> => {
  const { transaction, account } = options;
  const msgHash = bufferToHex(transaction);
  return sendUsingInternalMessengers({
    method: InternalMethods.sign,
    params: [msgHash, account, [SignerType.ed25519sol]],
  }).then(res => {
    if (res.error) {
      return Promise.reject(res);
    } else {
      return hexToBuffer(JSON.parse(res.result!));
    }
  });
};

/**
 * Sign a message
 */
const MessageSigner = (
  options: SolInternalSignMessageRequest,
): Promise<InternalOnMessageResponse> => {
  const { account, payload } = options;
  return sendUsingInternalMessengers({
    method: InternalMethods.sign,
    params: [payload, account, [SignerType.ed25519sol]],
  }).then(res => {
    if (res.error) return res;
    return {
      result: JSON.stringify({
        signature: JSON.parse(res.result!),
        message: payload,
      }),
    };
  });
};

export { TransactionSigner, MessageSigner };
