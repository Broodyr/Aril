import { v4 as randomUUID } from 'uuid';
import { ProviderRpcError } from '@/libs/error';
import { PageMethods } from '@/types/messenger';
import { EnkryptProviderEventMethods, ProviderName } from '@/types/provider';
import {
  CHANNEL,
  lostAnswer,
  PageAnswer,
  ProviderMessage,
  WindowMessage,
} from './protocol';

// The page script's side. It may run before the content script does, and it
// outlives one that is replaced when the add-on is updated, so it repeats a
// request until it hears that it was received.

const FIRST_REPEAT_MS = 300;
const LAST_REPEAT_MS = 5_000;
const MAX_REPEATS = 15; // about a minute
const SETTINGS_TRIES = 5;

interface Pending extends ProviderMessage {
  resolve: (answer: PageAnswer) => void;
  /** the content script that has it */
  relay?: string;
  repeats: number;
  timer?: ReturnType<typeof setTimeout>;
}
interface Persistent extends ProviderMessage {
  result: string;
}

/** One page script's connection to the wallet, over its own window. */
export const connectToWallet = (window: Window) => {
  const self = randomUUID();
  let count = 0;
  const pending = new Map<string, Pending>();
  const persistent: Persistent[] = [];
  /** providers this page has used: only these get the wallet's events */
  const used = new Set<ProviderName>();
  let listener: ((message: ProviderMessage) => void) | undefined;
  let current: { relay: string; connection: number } | undefined;

  const finish = (id: string, answer: PageAnswer) => {
    const request = pending.get(id);
    if (!request) return;
    clearTimeout(request.timer);
    pending.delete(id);
    request.resolve(answer);
  };

  const send = (id: string) => {
    const request = pending.get(id)!;
    const { provider, message } = request;
    clearTimeout(request.timer);
    window.postMessage(
      {
        channel: CHANNEL,
        to: 'wallet',
        id,
        provider,
        message,
      } satisfies WindowMessage,
      '*',
    );
    request.timer = setTimeout(
      () => {
        if (++request.repeats > MAX_REPEATS)
          finish(id, lostAnswer('The wallet can’t be reached from this page.'));
        else send(id);
      },
      Math.min(FIRST_REPEAT_MS * 2 ** request.repeats, LAST_REPEAT_MS),
    );
  };

  const ask = (provider: ProviderName, message: string): Promise<PageAnswer> =>
    new Promise(resolve => {
      const id = `${self}:${++count}`;
      // a page can name anything as the provider; the background refuses it
      pending.set(id, {
        provider: `${provider}` as ProviderName,
        message,
        resolve,
        repeats: 0,
      });
      send(id);
    });

  const providerSendMessage = async (
    provider: ProviderName,
    message: string,
  ): Promise<any> => {
    if (provider !== ProviderName.enkrypt) used.add(provider);
    const { result, error, isPersistent } = await ask(provider, message);
    if (error) throw new ProviderRpcError(JSON.parse(error));
    if (isPersistent) persistent.push({ provider, message, result: result! });
    return JSON.parse(result as string);
  };

  let settings: Promise<any> | undefined;
  /** What the page scripts need to know to start. All of them wait for it, so it
   * is asked for again if the wallet can't say yet. */
  const getSettings = (message: string): Promise<any> =>
    (settings ??= (async () => {
      for (let tries = 1; ; tries++) {
        try {
          return await providerSendMessage(ProviderName.enkrypt, message);
        } catch (e) {
          if (tries === SETTINGS_TRIES) throw e;
          await new Promise(resolve => setTimeout(resolve, 500 * 2 ** tries));
        }
      }
    })());
  /** How the providers in the page reach the wallet. */
  const sendMessageHandler = (
    provider: ProviderName,
    message: string,
  ): Promise<any> =>
    provider === ProviderName.enkrypt
      ? getSettings(message)
      : providerSendMessage(provider, message);

  /** The background has restarted, or this page was away: it knows nothing of
   * this page's subscriptions, nor which providers wait for events. */
  const resume = () => {
    if (used.size)
      ask(
        ProviderName.enkrypt,
        JSON.stringify({ method: PageMethods.resume, params: [...used] }),
      );
    persistent.forEach(async ({ provider, message, result }) => {
      const answer = await ask(provider, message);
      if (answer.error || answer.result === result) return;
      listener?.({
        provider,
        message: JSON.stringify({
          method: EnkryptProviderEventMethods.persistentEvents,
          params: [JSON.parse(message), result, answer.result],
        }),
      });
    });
  };

  const noticeConnection = (relay: string, connection: number) => {
    const before = current;
    current = { relay, connection };
    if (before?.relay === relay && before.connection === connection) return;
    // what an earlier content script had is lost with it
    for (const [id, request] of [...pending])
      if (request.relay && request.relay !== relay) finish(id, lostAnswer());
    if (before) resume();
  };

  /** Starts listening. `onEvent` gets what the providers tell the page. */
  const listen = (onEvent: (message: ProviderMessage) => void) => {
    listener = onEvent;
    window.addEventListener('message', ({ source, data }: MessageEvent) => {
      // only this window's own messages count, not those of other windows
      if (source !== window || data?.channel !== CHANNEL) return;
      const message = data as WindowMessage;
      if (message.to !== 'page') return;
      noticeConnection(message.relay, message.connection);
      switch (message.type) {
        case 'ready':
          for (const [id, request] of [...pending])
            if (!request.relay) send(id);
          break;
        case 'received': {
          const request = pending.get(message.id);
          if (!request) break;
          request.relay = message.relay;
          clearTimeout(request.timer);
          break;
        }
        case 'answer':
          finish(message.id, message.answer);
          break;
        case 'event':
          onEvent({ provider: message.provider, message: message.message });
      }
    });
  };

  return { listen, sendMessageHandler };
};
