import Browser, { Runtime } from 'webextension-polyfill';
import { getCustomError, toProviderError } from '@/libs/error';
import {
  InternalMessage,
  InternalMethods,
  InternalOnMessageResponse,
} from '@/types/messenger';
import { isAllowed } from './allowed-calls';
import { noteSigning, onPopupConnect } from './popups';
import { PageAnswer, PageRequest, ProviderMessage, ToPage } from './protocol';
import { PageSender, walletPageOf, webPageOf } from './senders';

// The background's end of every connection and message. It listens from the
// first moment on, since a browser that starts the background for a message
// delivers it right then, and holds what comes in until the rest has loaded.

/** A web page with the wallet's scripts in it, for as long as it is shown. */
export interface Page extends PageSender {
  /** aborted once the page is gone */
  signal: AbortSignal;
  /** tells the page's provider something; nothing once the page is gone */
  notify: (message: ProviderMessage) => void;
}
export interface Handlers {
  externalHandler(message: ProviderMessage, page: Page): Promise<PageAnswer>;
  internalHandler(message: InternalMessage): Promise<InternalOnMessageResponse>;
}

/** what answers, once it has loaded */
let handlers: Promise<Handlers>;

/** the page each tab shows */
const shown = new Map<number, Page>();
/** The page this tab shows, if it is this site's. */
export const pageInTab = (tabId: number, origin: string): Page | undefined => {
  const page = shown.get(tabId);
  return page?.origin === origin ? page : undefined;
};

/** The pages of a site in all tabs. */
export const pagesOf = (origin: string): Page[] =>
  [...shown.values()].filter(page => !!origin && page.origin === origin);

const connectPage = (port: Runtime.Port, sender: PageSender) => {
  const gone = new AbortController();
  const tell = (message: ToPage) => {
    if (!gone.signal.aborted) port.postMessage(message);
  };
  const page: Page = {
    ...sender,
    signal: gone.signal,
    notify: message => tell({ type: 'event', ...message }),
  };
  shown.set(page.tabId, page);
  port.onDisconnect.addListener(() => {
    gone.abort();
    if (shown.get(page.tabId) === page) shown.delete(page.tabId);
  });
  port.onMessage.addListener(async (request: unknown) => {
    const { id, provider, message } = request as PageRequest;
    const answer = await handlers
      .then(background =>
        background.externalHandler({ provider, message }, page),
      )
      .catch(e => ({ error: JSON.stringify(toProviderError(e)) }));
    tell({ type: 'answer', id, answer });
  });
};

const onConnect = (port: Runtime.Port) => {
  if (walletPageOf(port.sender) === 'index.html' && port.sender?.tab)
    return onPopupConnect(port);
  const page = webPageOf(port.sender);
  if (page) connectPage(port, page);
  else port.disconnect();
};

/** Calls from the wallet's own pages, each only from a page that needs it. */
const onMessage = async (
  request: unknown,
  sender: Runtime.MessageSender,
): Promise<InternalOnMessageResponse> => {
  try {
    const page = walletPageOf(sender);
    const { message } = request as InternalMessage;
    const { method } = JSON.parse(message);
    if (!page || !isAllowed(page, method))
      return { error: getCustomError('background: not allowed') };
    if (method === InternalMethods.sign && page === 'index.html')
      noteSigning(sender.tab!.id!);
    return await askBackground(request as InternalMessage);
  } catch (e) {
    return { error: toProviderError(e) };
  }
};

/** An internal call by the background itself. */
export const askBackground = async (
  message: InternalMessage,
): Promise<InternalOnMessageResponse> =>
  (await handlers).internalHandler(message);

/** To be called right when the background starts, not after anything else. */
export const listen = (loading: Promise<Handlers>) => {
  handlers = loading;
  Browser.runtime.onConnect.addListener(onConnect);
  Browser.runtime.onMessage.addListener(onMessage);
};
