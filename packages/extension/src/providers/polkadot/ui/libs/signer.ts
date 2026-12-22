import { InternalMethods, InternalOnMessageResponse } from '@/types/messenger';
import { SignerType } from '@enkryptcom/types';
import { SignerMessageOptions, SignerTransactionOptions } from '../types';
import { payloadSignTransform, signPayload } from '../../libs/signing-utils';
import sendUsingInternalMessengers from '@/libs/messenger/internal-messenger';
import {
  isAscii,
  u8aToBuffer,
  u8aUnwrapBytes,
  u8aWrapBytes,
} from '@polkadot/util';
import { bufferToHex } from '@enkryptcom/utils';

const KEY_TYPES = [SignerType.sr25519, SignerType.ed25519, SignerType.ecdsa];

const TransactionSigner = (
  options: SignerTransactionOptions,
): Promise<InternalOnMessageResponse> => {
  const { account, payload } = options;
  const signMsg = signPayload(payload);
  return sendUsingInternalMessengers({
    method: InternalMethods.sign,
    params: [signMsg, account, KEY_TYPES],
  }).then(res => {
    if (res.error) return res;

    const signed = payloadSignTransform(
      JSON.parse(res.result as string),
      account.signerType,
      true,
    );
    return {
      result: JSON.stringify(signed),
    };
  });
};

const MessageSigner = (
  options: SignerMessageOptions,
): Promise<InternalOnMessageResponse> => {
  const { account, payload } = options;
  const bytes = isAscii(payload)
    ? u8aToBuffer(u8aUnwrapBytes(payload))
    : payload;
  return sendUsingInternalMessengers({
    method: InternalMethods.sign,
    params: [bufferToHex(u8aToBuffer(u8aWrapBytes(bytes))), account, KEY_TYPES],
  }).then(res => {
    if (res.error) return res;
    return {
      result: res.result,
    };
  });
};

export { TransactionSigner, MessageSigner };
