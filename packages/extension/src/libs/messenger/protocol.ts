import type { OnMessageResponse } from '@enkryptcom/types';
import type { ProviderName } from '@/types/provider';
import { EXTENSION_NAMESPACE } from '@/configs/constants';

// What the page script, the content script and the background say to each
// other. The content script only passes things on: who a page is, the
// background takes from the browser, never from a message.

/** A page's request to a provider, or a provider's message to its page. */
export interface ProviderMessage {
  provider: ProviderName;
  message: string;
}
export interface PageAnswer extends OnMessageResponse {
  /** lasts beyond its answer (a subscription), so the page script asks for it
   * again when the background has restarted */
  isPersistent?: boolean;
}

/** Over the content script's port. Answers find their request by its ID. */
export type PageRequest = { id: string } & ProviderMessage;
export type ToPage =
  | { type: 'answer'; id: string; answer: PageAnswer }
  | ({ type: 'event' } & ProviderMessage);

/** Which content script this is, and which of its connections. */
interface Connection {
  relay: string;
  connection: number;
}
/** Over the page's own window, where the page can read and send them too. */
export type WindowMessage = { channel: string } & (
  | ({ to: 'wallet' } & PageRequest)
  | ({ to: 'page' } & Connection &
      (
        | ToPage
        /** connected (again) */
        | { type: 'ready' }
        /** has the request, so there is no need to ask again */
        | { type: 'received'; id: string }
      ))
);
export const CHANNEL = EXTENSION_NAMESPACE;

/** The answer to a request whose own answer can't come any more. */
export const lostAnswer = (
  message = 'The wallet restarted before it answered this request.',
): PageAnswer => ({ error: JSON.stringify({ code: 4900, message }) });
