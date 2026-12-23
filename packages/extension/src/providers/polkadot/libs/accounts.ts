import type {
  InjectedAccount,
  InjectedAccounts,
  Unsubcall,
} from '@polkadot/extension-inject/types';
import { InjectLibOptions, InjectedSendMessageHandler } from '../types';

export default class Accounts implements InjectedAccounts {
  sendMessageHandler: InjectedSendMessageHandler;
  id: number;
  #subscribers = new Set<(accounts: InjectedAccount[]) => unknown>();
  constructor(options: InjectLibOptions) {
    this.sendMessageHandler = options.sendMessageHandler;
    this.id = options.id;
  }

  public get(anyType?: boolean): Promise<InjectedAccount[]> {
    return this.sendMessageHandler(this.id, {
      method: 'dot_accounts_get',
      params: [!!anyType],
    });
  }

  /** Fork: gives the accounts, and later on none if the user disconnects the
   * site. Other changes aren't passed on. */
  public subscribe(cb: (accounts: InjectedAccount[]) => unknown): Unsubcall {
    const subscriber = (accounts: InjectedAccount[]) => cb(accounts);
    this.#subscribers.add(subscriber);
    this.sendMessageHandler(this.id, {
      method: 'dot_accounts_get',
    }).then(res => {
      if (this.#subscribers.has(subscriber)) cb(res);
    });
    return (): void => {
      this.#subscribers.delete(subscriber);
    };
  }

  disconnected(): void {
    this.#subscribers.forEach(subscriber => {
      try {
        subscriber([]);
      } catch (e) {
        console.error(e); // the page's own
      }
    });
  }
}
