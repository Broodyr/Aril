import { InternalOnMessageResponse } from '@/types/messenger';
import { RPCRequestType } from '@enkryptcom/types';
import { PageProvider } from '../types';

/** `provider` is that of the page in the tab the wallet was opened on. */
const sendToTab = (
  message: RPCRequestType,
  provider: PageProvider | undefined,
): Promise<InternalOnMessageResponse> => {
  provider?.sendNotification(
    JSON.stringify(message.params?.length ? message.params[0] : {}),
  );
  return Promise.resolve({
    result: JSON.stringify(!!provider),
  });
};

export default sendToTab;
