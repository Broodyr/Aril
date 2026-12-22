import { getCustomError } from '@/libs/error';
import { getNetworkByName } from '@/libs/utils/networks';
import { BaseNetwork } from '@/types/base-network';
import { InternalOnMessageResponse } from '@/types/messenger';
import { RPCRequestType } from '@enkryptcom/types';
import { PageProvider } from '../types';

/** `provider` is that of the page in the tab the wallet was opened on. */
const changeNetwork = async (
  message: RPCRequestType,
  provider: PageProvider | undefined,
): Promise<InternalOnMessageResponse> => {
  if (!message.params || message.params.length < 1)
    return Promise.resolve({
      error: getCustomError('background: invalid params for change network'),
    });
  const networkName = message.params[0] as string;
  const network = (await getNetworkByName(networkName)) as BaseNetwork;
  provider?.setRequestProvider(network);
  return Promise.resolve({
    result: JSON.stringify(true),
  });
};

export default changeNetwork;
