import { v4 as randomUUID } from 'uuid';
import type { Runtime } from 'webextension-polyfill';
import {
  CHANNEL,
  lostAnswer,
  PageRequest,
  ToPage,
  WindowMessage,
} from './protocol';

// The content script: passes a page's requests on to the background over a
// connection of this page's own, and the answers back. It trusts neither side
// with anything: the page can send whatever it likes, and the background sees
// for itself which page is at the other end.

const MAX_RETRY_MS = 30_000;
/** A connection that lasted this long was a working one. */
const STABLE_MS = 5_000;
/** The page may repeat a request until it hears that it was received. */
const FORGET_MS = 30_000;

/** `runtime` as the browser gives it: this script does without the polyfill */
export type ScriptRuntime = Pick<Runtime.Static, 'connect' | 'lastError'>;

export const relay = (window: Window, runtime: ScriptRuntime) => {
  const self = randomUUID();
  let connection = 0;
  let port: Runtime.Port | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  const known = new Set<string>();
  const unanswered = new Set<string>();

  const tellPage = (
    message: ToPage | { type: 'ready' } | { type: 'received'; id: string },
  ) =>
    window.postMessage(
      {
        channel: CHANNEL,
        to: 'page',
        relay: self,
        connection,
        ...message,
      } satisfies WindowMessage,
      '*',
    );

  const answer = (message: Extract<ToPage, { type: 'answer' }>) => {
    unanswered.delete(message.id);
    setTimeout(() => known.delete(message.id), FORGET_MS);
    tellPage(message);
  };

  /** No answer comes over a connection that is gone. */
  const giveUp = (reason?: string) =>
    [...unanswered].forEach(id =>
      answer({ type: 'answer', id, answer: lostAnswer(reason) }),
    );

  const connect = () => {
    clearTimeout(retry);
    if (port) return;
    let opened: Runtime.Port;
    try {
      opened = runtime.connect();
    } catch {
      return; // this add-on was updated or removed, and can't be reached
    }
    const since = Date.now();
    port = opened;
    connection++;
    opened.onMessage.addListener(message => {
      const news = message as ToPage;
      if (news.type === 'answer') answer(news);
      else tellPage(news);
    });
    opened.onDisconnect.addListener(() => {
      void runtime.lastError;
      if (port !== opened) return;
      port = undefined;
      giveUp();
      // at once, unless connecting keeps failing
      failures = Date.now() - since < STABLE_MS ? failures + 1 : 1;
      retry = setTimeout(
        connect,
        failures > 1 ? Math.min(250 * 2 ** failures, MAX_RETRY_MS) : 0,
      );
    });
    tellPage({ type: 'ready' });
  };

  const ask = ({ id, provider, message }: PageRequest) => {
    if ([id, provider, message].some(value => typeof value !== 'string'))
      return;
    if (!known.has(id)) {
      known.add(id);
      unanswered.add(id);
      connect();
      if (port) port.postMessage({ id, provider, message });
      else giveUp('The wallet was updated or removed. Reload this page.');
    }
    tellPage({ type: 'received', id });
  };

  window.addEventListener('message', ({ source, data }: MessageEvent) => {
    // Only this window's own messages count, not those of a frame in it, of
    // the page around it, or of a page that opened it.
    if (source !== window || data?.channel !== CHANNEL) return;
    if (data.to === 'wallet') ask(data);
  });
  // A page that is left can be kept and shown again. It is connected only
  // while it is shown, so the background never mistakes it for the one in view.
  window.addEventListener('pagehide', () => {
    clearTimeout(retry);
    port?.disconnect();
    port = undefined;
    giveUp('The page was left before the wallet answered.');
  });
  window.addEventListener('pageshow', connect);
  connect();
};
