import {
  InternalStorageNamespace,
  ProviderRequestOptions,
} from '@/types/provider';
import Browser from 'webextension-polyfill';
import { NetworkNameStorage } from '@/libs/network-names';
import tabInfo from '../utils/tab-info';
import { IState, StorageKeys } from './types';
/** What was picked for each site, by its origin; '' when there is none. */
class DomainState {
  #storage: NetworkNameStorage;
  constructor() {
    this.#storage = new NetworkNameStorage(
      InternalStorageNamespace.domainState,
    );
  }
  // Fork: callers say which site, so a request only changes the choice of the
  // site it came from.
  async setSelectedNetwork(name: string, domain: string): Promise<void> {
    await this.#updateState(domain, state => ({
      ...state,
      selectedNetwork: name,
    }));
  }
  async getSelectedNetWork(domain: string): Promise<string | null> {
    const state = await this.getStateByDomain(domain);
    return state.selectedNetwork || null;
  }
  async setSelectedAddress(address: string, domain: string): Promise<void> {
    await this.#updateState(domain, state => ({
      ...state,
      selectedAddress: address,
    }));
  }
  async getSelectedAddress(domain: string): Promise<string | null> {
    const state = await this.getStateByDomain(domain);
    return state.selectedAddress || null;
  }
  async deleteState(): Promise<void> {
    await this.deleteStateByDomain(await this.getCurrentDomain());
  }
  async deleteStateByDomain(domain: string): Promise<void> {
    await this.#storage.update<Record<string, IState>>(
      StorageKeys.providerInfo,
      states => {
        if (!states?.[domain]) return undefined;
        delete states[domain];
        return states;
      },
    );
  }
  async deleteAllStates(): Promise<void> {
    return await this.#storage.remove(StorageKeys.providerInfo);
  }
  async getCurrentTabId(): Promise<number> {
    return Browser.tabs
      .query({ active: true, currentWindow: true })
      .then(tabs => tabs[0].id as number);
  }
  async getCurrentTabInfo(): Promise<ProviderRequestOptions> {
    return Browser.tabs
      .query({ active: true, currentWindow: true })
      .then(tabs => tabInfo(tabs[0]));
  }
  async getCurrentDomain(): Promise<string> {
    return this.getCurrentTabInfo().then(info => info.origin);
  }
  async setState(state: IState, domain: string): Promise<void> {
    await this.#updateState(domain, () => state);
  }
  async #updateState(
    domain: string,
    change: (state: IState) => IState,
  ): Promise<void> {
    await this.#storage.update<Record<string, IState>>(
      StorageKeys.providerInfo,
      states => ({ ...states, [domain]: change(states?.[domain] ?? {}) }),
    );
  }
  async getStateByDomain(domain: string): Promise<IState> {
    const allStates: Record<string, IState> = await this.getAllStates();
    if (!allStates[domain]) return {};
    else return allStates[domain];
  }
  async getAllStates(): Promise<Record<string, IState>> {
    const allStates: Record<string, IState> = await this.#storage.get(
      StorageKeys.providerInfo,
    );
    if (!allStates) return {};
    return allStates;
  }
}
export default DomainState;
