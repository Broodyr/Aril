import Browser, { Runtime } from 'webextension-polyfill';
import { askBackground } from '@/libs/messenger/background';
import { forgetPopup, isSigning, popupPort } from '@/libs/messenger/popups';
import { ProviderName } from '@/types/provider';
import { InternalMethods, InternalOnMessageResponse } from '@/types/messenger';
import { getCustomError, getError } from '../error';
import getUiPath from '../utils/get-ui-path';
import UIRoutes from '@/ui/provider-pages/enkrypt/routes/names';
import { ErrorCodes } from '@/providers/ethereum/types';
import type { PopupAnswer, PopupRequest } from './popup';

const UNLOCK_PATH = getUiPath(UIRoutes.unlock.path, ProviderName.enkrypt);
const LOADING_PATH = getUiPath(UIRoutes.loading.path, ProviderName.enkrypt);

const declined = () => ({ error: getError(ErrorCodes.userRejected) });
/** The page that asked is gone, so nobody waits for the answer. */
const pageGone = () => ({ error: getError(ErrorCodes.disconnected) });

let lastId = 0;
/** Shows a view in the popup, and waits for what the user answers there. */
const show = (
  port: Runtime.Port,
  path: string,
  message: string,
  onIfClosed: (answer: InternalOnMessageResponse) => void,
): Promise<InternalOnMessageResponse> =>
  new Promise(resolve => {
    const id = ++lastId;
    port.onMessage.addListener(function listener(reply: unknown) {
      const { id: about, answer, isIfClosed } = reply as PopupAnswer;
      if (about !== id) return;
      if (isIfClosed) return onIfClosed(answer);
      port.onMessage.removeListener(listener);
      resolve(answer);
    });
    port.postMessage({ id, path, message } satisfies PopupRequest);
  });

const isLocked = async (): Promise<boolean> => {
  const { result, error } = await askBackground({
    message: JSON.stringify({ method: InternalMethods.isLocked }),
  });
  if (error) throw error;
  return JSON.parse(result as string);
};

/** Fork: each popup has a connection of its own, over which it is told what to
 * show and gives its answer. It loads one page, once. It used to be sent on to
 * its view by address, and its answer went missing if the first page's
 * connection ended after the second's had begun. */
class WindowPromise {
  /** Closed without an answer counts as declined, unless the popup has said
   * otherwise: what it sent can't be declined any more. `signal` says that the page
   * that asked is gone. */
  async getResponse(
    url: string,
    msg: string,
    unlockKeyring = false,
    signal?: AbortSignal,
  ): Promise<InternalOnMessageResponse> {
    if (signal?.aborted) return pageGone();
    const { id: windowId, tabs } = await Browser.windows.create({
      url: Browser.runtime.getURL(LOADING_PATH),
      type: 'popup',
      focused: true,
      height: 600,
      width: 460,
    });
    const tabId = (tabs ?? (await Browser.tabs.query({ windowId })))[0]?.id;
    if (tabId === undefined)
      return { error: getCustomError('unknown error, no tabId') };

    const connected = popupPort(tabId);
    const cleanUp: (() => void)[] = [];
    let ifClosed: InternalOnMessageResponse = declined();
    const ended = new Promise<InternalOnMessageResponse>(resolve => {
      const onRemoved = (removed: number) => {
        if (removed === tabId) resolve(ifClosed);
      };
      Browser.tabs.onRemoved.addListener(onRemoved);
      cleanUp.push(() => Browser.tabs.onRemoved.removeListener(onRemoved));
      // closed before anyone listened
      Browser.tabs.get(tabId).catch(() => resolve(declined()));
      // One that was approved goes on to send and to note what it sent.
      const onGone = () => {
        if (!isSigning(tabId)) resolve(pageGone());
      };
      signal?.addEventListener('abort', onGone);
      cleanUp.push(() => signal?.removeEventListener('abort', onGone));
      if (signal?.aborted) onGone();
      connected.then(port =>
        port.onDisconnect.addListener(() => resolve(ifClosed)),
      );
    });
    const answered = async (): Promise<InternalOnMessageResponse> => {
      const port = await connected;
      if (unlockKeyring && (await isLocked())) {
        const unlocked = await show(port, UNLOCK_PATH, msg, () => {});
        if (unlocked.error) return unlocked;
      }
      return show(port, url, msg, answer => (ifClosed = answer));
    };
    try {
      return await Promise.race([ended, answered()]);
    } finally {
      cleanUp.forEach(undo => undo());
      forgetPopup(tabId);
      Browser.windows.remove(windowId!).catch(() => {}); // it may be closed
    }
  }
}
export default WindowPromise;
