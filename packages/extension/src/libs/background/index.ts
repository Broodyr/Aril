import {
  InternalMessage,
  InternalMethods,
  InternalOnMessageResponse,
  PageMethods,
} from '@/types/messenger';
import { RPCRequestType } from '@enkryptcom/types';
import { v4 as randomUUID } from 'uuid';
import { getCustomError, getError, toProviderError } from '../error';
import { ErrorCodes } from '@/providers/ethereum/types';
import KeyRingBase from '../keyring/keyring';
import { Page, pageInTab, pagesOf } from '@/libs/messenger/background';
import { PageAnswer, ProviderMessage } from '@/libs/messenger/protocol';
import { ProviderName } from '@/types/provider';
import Providers from '@/providers';
import Browser from 'webextension-polyfill';
import TabInfo from '@/libs/utils/tab-info';
import DomainState from '@/libs/domain-state';
import { PageProvider, ProviderType } from './types';
import { getProviderNetworkByName } from '../utils/networks';
import {
  sign,
  getEthereumPubKey,
  ethereumDecrypt,
  unlock,
  changeNetwork,
  sendToTab,
  siteDisconnected,
  newAccount,
  lock,
  createWallet,
  manageAccounts,
  respond,
} from './internal';
import { finishReset, resetWallet } from './reset';
import { waitForFoundAccounts } from '../utils/initialize-wallet';
import { forgetApprovalsByHost } from './old-approvals';
import SettingsState from '../settings-state';
import { isGeoRestricted } from '../utils/screening';

class BackgroundHandler {
  #keyring: KeyRingBase;
  /** Each page has its own, so what one page asks for never changes what the
   * next page in its tab gets. */
  #pageProviders = new WeakMap<
    Page,
    Map<ProviderName, { provider: PageProvider; ready: Promise<void> }>
  >();
  #providers: ProviderType;
  #domainState: DomainState;
  #settingsState: SettingsState;
  #geoRestricted: boolean | undefined;
  /** once a reset that was due is complete: nothing is read before that */
  #ready: Promise<void>;
  /** set by a reset, until the add-on has restarted */
  #isResetting = false;

  constructor() {
    this.#ready = finishReset();
    this.#keyring = new KeyRingBase();
    this.#domainState = new DomainState();
    this.#settingsState = new SettingsState();
    this.#providers = Providers;
    this.#geoRestricted = undefined;
    isGeoRestricted().then(restricted => {
      this.#geoRestricted = restricted;
    });
  }
  async init(): Promise<void> {
    await this.#ready;
    await forgetApprovalsByHost().catch(console.error);
    const { installedTimestamp } =
      await this.#settingsState.getEnkryptSettings();
    await this.#settingsState.setEnkryptSettings({
      installedTimestamp: installedTimestamp || new Date().getTime(),
      randomUserID: randomUUID(),
    });
  }
  async #canServe(): Promise<void> {
    await this.#ready;
    if (this.#isResetting) throw new Error('The wallet is being reset');
  }
  /** Answers a page's request, always: with a result or with an error. */
  async externalHandler(msg: ProviderMessage, page: Page): Promise<PageAnswer> {
    try {
      await this.#canServe();
      return await this.#handleExternal(msg, page);
    } catch (e) {
      console.error(e);
      return { error: JSON.stringify(toProviderError(e)) };
    }
  }
  async #handleExternal(msg: ProviderMessage, page: Page): Promise<PageAnswer> {
    const { method, params } = (JSON.parse(msg.message) ??
      {}) as RPCRequestType;
    const _provider = msg.provider;
    if (_provider === ProviderName.enkrypt) {
      if (method === PageMethods.resume) {
        // the providers this page used before: they pass on events again
        await Promise.all(
          ((params ?? []) as ProviderName[])
            .filter(name => Object.keys(this.#providers).includes(name))
            .map(name => this.#getPageProvider(name, page)),
        );
        return { result: JSON.stringify(true) };
      } else if (method === PageMethods.getSettings) {
        return this.#settingsState.getPageSettings().then(settings => {
          return {
            result: JSON.stringify(settings),
          };
        });
      }
      return {
        error: JSON.stringify(getCustomError('Enkrypt: not implemented')),
      };
    }
    // Fork: the page names the provider, so it can be anything
    if (
      !Object.keys(this.#providers).includes(_provider) ||
      typeof method !== 'string'
    )
      return {
        error: JSON.stringify(getError(ErrorCodes.unsupportedMethod)),
      };
    if (this.#geoRestricted !== undefined && this.#geoRestricted) {
      return {
        error: JSON.stringify(
          getCustomError(
            'Enkrypt: Geo restricted https://www.myetherwallet.com/blocked',
          ),
        ),
      };
    }
    const tabInfo = TabInfo(await Browser.tabs.get(page.tabId), page);
    const provider = await this.#getPageProvider(_provider, page);
    // one that comes late may not change what is kept for its site either
    if (page.signal.aborted) throw getError(ErrorCodes.disconnected);
    const response = await provider.request({
      method,
      params,
      options: tabInfo,
      signal: page.signal,
    });
    const isPersistent = await provider.isPersistentEvent({ method, params });
    return isPersistent && !response.error
      ? { ...response, isPersistent }
      : response;
  }
  async #getPageProvider(
    name: ProviderName,
    page: Page,
  ): Promise<PageProvider> {
    const providers = this.#pageProviders.get(page) ?? new Map();
    this.#pageProviders.set(page, providers);
    if (!providers.has(name)) {
      if (page.signal.aborted) throw getError(ErrorCodes.disconnected);
      const provider = new this.#providers[name]((message: string) =>
        page.notify({ provider: name, message }),
      );
      page.signal.addEventListener('abort', () =>
        provider.requestProvider.disconnect(),
      );
      providers.set(name, {
        provider,
        ready: this.#useSavedNetwork(name, provider, page.origin).catch(
          console.error,
        ),
      });
    }
    const { provider, ready } = providers.get(name)!;
    // requests that come in meanwhile wait for the network too
    await ready;
    return provider;
  }
  /** The provider of the page a call from the wallet is about, if that page
   * is still there and has used it. */
  #getProviderInTab = ({
    tabId,
    origin,
    provider,
  }: InternalMessage): PageProvider | undefined => {
    if (tabId === undefined || origin === undefined || !provider)
      return undefined;
    const page = pageInTab(tabId, origin);
    return page && this.#pageProviders.get(page)?.get(provider)?.provider;
  };
  async #useSavedNetwork(
    name: ProviderName,
    provider: PageProvider,
    origin: string,
  ): Promise<void> {
    const { selectedNetwork } =
      await this.#domainState.getStateByDomain(origin);
    if (!selectedNetwork) return;
    const network = await getProviderNetworkByName(name, selectedNetwork);
    if (network) provider.setRequestProvider(network);
  }
  async internalHandler(
    msg: InternalMessage,
  ): Promise<InternalOnMessageResponse> {
    await this.#canServe();
    const message = JSON.parse(msg.message) as RPCRequestType;
    switch (message.method) {
      case InternalMethods.createWallet:
        return createWallet(this.#keyring, message);
      case InternalMethods.resetWallet:
        return respond(async () => {
          this.#isResetting = true;
          try {
            await resetWallet(this.#keyring);
          } catch (e) {
            this.#isResetting = false;
            throw e;
          }
        });
      case InternalMethods.revealPhrase:
      case InternalMethods.importAccount:
      case InternalMethods.renameAccount:
      case InternalMethods.deleteAccount:
        return manageAccounts(this.#keyring, message);
      case InternalMethods.waitForFoundAccounts:
        return respond(waitForFoundAccounts);
      case InternalMethods.sign:
        return sign(this.#keyring, message);
      case InternalMethods.getEthereumEncryptionPublicKey:
        return getEthereumPubKey(this.#keyring, message);
      case InternalMethods.ethereumDecrypt:
        return ethereumDecrypt(this.#keyring, message);
      case InternalMethods.unlock:
        return unlock(this.#keyring, message);
      case InternalMethods.lock:
        return lock(this.#keyring);
      case InternalMethods.changeNetwork:
        return changeNetwork(message, this.#getProviderInTab(msg));
      case InternalMethods.isLocked:
        return Promise.resolve({
          result: JSON.stringify(this.#keyring.isLocked()),
        });
      case InternalMethods.sendToTab:
        return sendToTab(message, this.#getProviderInTab(msg));
      case InternalMethods.siteDisconnected:
        return siteDisconnected(message, (origin, name) =>
          pagesOf(origin).flatMap(
            page => this.#pageProviders.get(page)?.get(name)?.provider ?? [],
          ),
        );
      case InternalMethods.getNewAccount:
      case InternalMethods.saveNewAccount:
        return newAccount(this.#keyring, message);
      default:
        return Promise.resolve({
          error: getCustomError(
            `background: unknown method: ${message.method}`,
          ),
        });
    }
  }
}

export default BackgroundHandler;
