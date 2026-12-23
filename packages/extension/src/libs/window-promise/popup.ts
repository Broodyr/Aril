import Browser from 'webextension-polyfill';
import { InternalOnMessageResponse } from '@/types/messenger';

// The popup's end of its connection to the background, which says what to show.

export interface PopupRequest {
  id: number;
  /** as `getUIPath` gives it */
  path: string;
  /** a ProviderRPCRequest as JSON */
  message: string;
}
export interface PopupAnswer {
  id: number;
  answer: InternalOnMessageResponse;
  /** not the answer yet, only what it is if the popup gets closed */
  isIfClosed?: boolean;
}
interface CurrentRequest {
  message: string;
  answer: (answer: InternalOnMessageResponse) => void;
  ifClosed: (answer: InternalOnMessageResponse) => void;
}

let current: CurrentRequest | undefined;
/** What the view that is on screen was opened for. */
export const currentRequest = () => current;

const close = async () => {
  const tab = await Browser.tabs.getCurrent();
  if (tab?.id !== undefined) await Browser.tabs.remove(tab.id);
};

export const connectPopup = (open: (route: string) => void) => {
  const port = Browser.runtime.connect();
  port.onMessage.addListener(request => {
    const { id, path, message } = request as PopupRequest;
    current = {
      message,
      answer: answer => port.postMessage({ id, answer } satisfies PopupAnswer),
      ifClosed: answer =>
        port.postMessage({
          id,
          answer,
          isIfClosed: true,
        } satisfies PopupAnswer),
    };
    open(path.replace(/^[^#]*#/, ''));
  });
  // The background is done with this popup, or has restarted and knows
  // nothing of it any more: an answer from here would reach nobody.
  port.onDisconnect.addListener(() => close().catch(console.error));
};
