import {
  InternalMethods,
  InternalOnMessageResponse,
  Message,
} from '@/types/messenger';
import { RPCRequestType, OnMessageResponse } from '@enkryptcom/types';
import { v4 as randomUUID } from 'uuid';
import { getCustomError, getError, toProviderError } from '../error';
import { ErrorCodes } from '@/providers/ethereum/types';
import KeyRingBase from '../keyring/keyring';
import { sendToWindow } from '@/libs/messenger/extension';
import { ProviderName } from '@/types/provider';
import Providers from '@/providers';
import Browser from 'webextension-polyfill';
import TabInfo from '@/libs/utils/tab-info';
import PersistentEvents from '@/libs/persistent-events';
import DomainState from '@/libs/domain-state';
import { TabProviderType, ProviderType, ExternalMessageOptions } from './types';
import { getProviderNetworkByName } from '../utils/networks';
import {
  sign,
  getEthereumPubKey,
  ethereumDecrypt,
  unlock,
  changeNetwork,
  sendToTab,
  newAccount,
  lock,
  createWallet,
  manageAccounts,
  respond,
} from './internal';
import { finishReset, resetWallet } from './reset';
import { waitForFoundAccounts } from '../utils/initialize-wallet';
import { handlePersistentEvents } from './external';
import SettingsState from '../settings-state';
import { isGeoRestricted } from '../utils/screening';

class BackgroundHandler {
  #keyring: KeyRingBase;
  #tabProviders: TabProviderType;
  /** which site each tab's provider is for */
  #tabSites: Record<string, { domain: string; ready: Promise<void> }> = {};
  #providers: ProviderType;
  #persistentEvents: PersistentEvents;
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
    this.#persistentEvents = new PersistentEvents();
    this.#domainState = new DomainState();
    this.#settingsState = new SettingsState();
    this.#tabProviders = {
      [ProviderName.ethereum]: {},
      [ProviderName.polkadot]: {},
      [ProviderName.bitcoin]: {},
      [ProviderName.solana]: {},
    };
    this.#providers = Providers;
    this.#geoRestricted = undefined;
    isGeoRestricted().then(restricted => {
      this.#geoRestricted = restricted;
    });
  }
  async init(): Promise<void> {
    await this.#ready;
    await handlePersistentEvents.bind(this)();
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
  async externalHandler(
    msg: Message,
    options: ExternalMessageOptions = { savePersistentEvents: true },
  ): Promise<OnMessageResponse> {
    try {
      await this.#canServe();
      return await this.#handleExternal(msg, options);
    } catch (e) {
      console.error(e);
      return { error: JSON.stringify(toProviderError(e)) };
    }
  }
  async #handleExternal(
    msg: Message,
    options: ExternalMessageOptions,
  ): Promise<OnMessageResponse> {
    const { method, params } = (JSON.parse(msg.message) ??
      {}) as RPCRequestType;
    const _provider = msg.provider;
    const _tabid = msg.sender.tabId;
    if (_provider === ProviderName.enkrypt) {
      if (
        method === InternalMethods.newWindowInit ||
        method === InternalMethods.newWindowUnload
      ) {
        this.#persistentEvents.deleteEvents(_tabid);
        if (this.#geoRestricted === undefined) {
          isGeoRestricted().then(restricted => {
            this.#geoRestricted = restricted;
          });
        }
        return {
          result: JSON.stringify(true),
        };
      } else if (method === InternalMethods.getSettings) {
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
    const tabInfo = TabInfo(
      await Browser.tabs.get(_tabid),
      msg.sender.url || '',
    );
    const provider = await this.#getTabProvider(
      _provider,
      _tabid,
      tabInfo.domain,
    );
    const isPersistent = await provider.isPersistentEvent({ method, params });
    return provider
      .request({
        method,
        params,
        options: tabInfo,
      })
      .then(response => {
        if (isPersistent && !response.error && options.savePersistentEvents)
          return this.#persistentEvents
            .addEvent(_tabid, msg, response)
            .then(() => response);
        return response;
      });
  }
  /** Fork: a tab's provider belongs to one site. When the tab shows another,
   * that site gets its own, on the network saved for it, instead of the one
   * the last site switched to. */
  async #getTabProvider(name: ProviderName, tabId: number, domain: string) {
    const providers = this.#tabProviders[name];
    const key = `${name} ${tabId}`;
    if (this.#tabSites[key]?.domain !== domain) {
      providers[tabId]?.requestProvider?.disconnect();
      const provider = new this.#providers[name]((message: string) => {
        if (providers[tabId] !== provider) return;
        sendToWindow({ provider: name, message }, tabId);
      });
      providers[tabId] = provider;
      this.#tabSites[key] = {
        domain,
        ready: this.#useSavedNetwork(name, provider, domain).catch(
          console.error,
        ),
      };
    }
    const provider = providers[tabId];
    // requests that come in meanwhile wait for the network too
    await this.#tabSites[key].ready;
    return provider;
  }
  async #useSavedNetwork(
    name: ProviderName,
    provider: TabProviderType[string][number],
    domain: string,
  ): Promise<void> {
    const { selectedNetwork } =
      await this.#domainState.getStateByDomain(domain);
    if (!selectedNetwork) return;
    const network = await getProviderNetworkByName(name, selectedNetwork);
    if (network) provider.setRequestProvider(network);
  }
  async internalHandler(msg: Message): Promise<InternalOnMessageResponse> {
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
        return changeNetwork(msg, this.#tabProviders);
      case InternalMethods.isLocked:
        return Promise.resolve({
          result: JSON.stringify(this.#keyring.isLocked()),
        });
      case InternalMethods.sendToTab:
        return sendToTab(msg, this.#tabProviders);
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
