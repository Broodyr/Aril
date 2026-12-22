import Browser from 'webextension-polyfill';
import {
  InternalMessage,
  InternalOnMessageResponse,
  SiteInTab,
} from '@/types/messenger';
import { RPCRequestType } from '@enkryptcom/types';

const TRIES = 10;

/** Asks the background, from one of the wallet's own pages. */
const sendUsingInternalMessengers = async (
  request: RPCRequestType,
  site?: SiteInTab,
): Promise<InternalOnMessageResponse> => {
  const message: InternalMessage = {
    ...site,
    message: JSON.stringify(request),
  };
  for (let tries = 1; ; tries++) {
    try {
      const response = await Browser.runtime.sendMessage(message);
      if (response) return response as InternalOnMessageResponse;
      throw new Error('The wallet’s background didn’t answer');
    } catch (e) {
      // nobody was listening yet, so nothing was done either
      const isStarting = /Receiving end does not exist/i.test(
        (e as Error).message,
      );
      if (!isStarting || tries === TRIES) throw e;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
  }
};

export default sendUsingInternalMessengers;
