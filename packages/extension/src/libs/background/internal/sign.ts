import { getCustomError } from '@/libs/error';
import type KeyRingBase from '@/libs/keyring/keyring';
import { InternalOnMessageResponse } from '@/types/messenger';
import { EnkryptAccount, RPCRequestType, SignerType } from '@enkryptcom/types';

const sign = (
  keyring: KeyRingBase,
  message: RPCRequestType,
): Promise<InternalOnMessageResponse> => {
  if (!message.params || message.params.length < 3)
    return Promise.resolve({
      error: getCustomError('background: invalid params for signing'),
    });
  const msgHash = message.params[0] as `0x${string}`;
  const account = message.params[1] as EnkryptAccount;
  // Fork: the caller names the key types it signs for, so a request made for
  // one chain never uses another chain's key.
  const keyTypes = message.params[2] as SignerType[];
  if (!Array.isArray(keyTypes) || !keyTypes.includes(account?.signerType))
    return Promise.resolve({
      error: getCustomError('background: wrong key type for signing'),
    });
  return keyring
    .sign(msgHash, account)
    .then(sig => {
      return {
        result: JSON.stringify(sig),
      };
    })
    .catch(e => {
      return {
        error: getCustomError(e.message),
      };
    });
};

export default sign;
