import type KeyRingBase from '@/libs/keyring/keyring';
import { InternalOnMessageResponse } from '@/types/messenger';
import { RPCRequestType } from '@enkryptcom/types';
import { initAccounts } from '@/libs/utils/initialize-wallet';
import respond from './respond';

/** Fork: whoever unlocks first, the lock screen or a dApp's popup, gets the
 * first accounts created. The scan for more goes on after the answer. */
const unlock = (
  keyring: KeyRingBase,
  message: RPCRequestType,
): Promise<InternalOnMessageResponse> =>
  respond(async () => {
    const password = message.params?.[0];
    if (typeof password !== 'string' || !password)
      throw new Error('background: invalid params for unlocking');
    await keyring.unlock(password);
    await initAccounts(keyring);
  });

export default unlock;
