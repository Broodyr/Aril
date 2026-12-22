import Browser, { Runtime } from 'webextension-polyfill';
import { toOrigin } from '@/libs/utils/site';

// Who is at the other end of a message or connection. Only the browser's own
// `sender` counts, never what a message says.

/** Firefox and Chrome give the origin too, which the types don't know yet. */
type Sender = Runtime.MessageSender & { origin?: string };

export type WalletPage = 'action.html' | 'onboard.html' | 'index.html';
const WALLET_PAGES: WalletPage[] = [
  'action.html',
  'onboard.html',
  'index.html',
];

/** Which of the wallet's own pages, if it is one and not inside another. */
export const walletPageOf = (sender: Sender = {}): WalletPage | undefined => {
  const { id, url, frameId } = sender;
  if (id !== Browser.runtime.id || !url || frameId) return undefined;
  return WALLET_PAGES.find(
    page => url.split(/[?#]/)[0] === Browser.runtime.getURL(page),
  );
};

export interface PageSender {
  tabId: number;
  url: string;
  /** empty if the page has none, so that it can't be connected */
  origin: string;
}
/** Which web page, if it is one, and the page itself: frames get no provider,
 * so nothing in one can pass for the page around it. */
export const webPageOf = (sender: Sender = {}): PageSender | undefined => {
  const { id, url = '', frameId, tab, origin } = sender;
  if (id !== Browser.runtime.id || tab?.id === undefined || frameId !== 0)
    return undefined;
  if (url.startsWith(Browser.runtime.getURL(''))) return undefined;
  // A sandboxed page has no origin, although its address looks like one.
  const hasOrigin = origin === undefined || toOrigin(origin) !== '';
  return { tabId: tab.id, url, origin: hasOrigin ? toOrigin(url) : '' };
};
