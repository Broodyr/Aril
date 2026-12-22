import { InternalStorageNamespace } from '@/types/provider';
import BrowserStorage from '@/libs/common/browser-storage';
import { IState, StorageKeys } from './types';

/** Fork: approvals are kept per network. */
class AccountState {
  #storage: BrowserStorage;
  constructor() {
    this.#storage = new BrowserStorage(
      InternalStorageNamespace.bitcoinAccountsState,
    );
  }
  async addApprovedAddress(
    address: string,
    domain: string,
    network: string,
  ): Promise<void> {
    if (!address || !domain || !network)
      throw new Error('accounts-state: nothing to approve');
    address = address.toLowerCase();
    //this will make sure latest address is always infront
    await this.#updateState(domain, ({ networks }) => ({
      networks: {
        ...networks,
        [network]: [
          address,
          ...(networks[network] ?? []).filter(add => add !== address),
        ],
      },
    }));
  }
  async removeApprovedAddress(
    address: string,
    domain: string,
    network: string,
  ): Promise<void> {
    address = address.toLowerCase();
    await this.#updateState(domain, ({ networks }) => ({
      networks: networks[network]
        ? {
            ...networks,
            [network]: networks[network].filter(add => add !== address),
          }
        : networks,
    }));
  }
  async getApprovedAddresses(
    domain: string,
    network: string,
  ): Promise<string[]> {
    const state = await this.getStateByDomain(domain);
    return state.networks[network] ?? [];
  }
  async deleteState(domain: string): Promise<void> {
    await this.#storage.update<Record<string, IState>>(
      StorageKeys.accountsState,
      states => {
        if (!states?.[domain]) return undefined;
        delete states[domain];
        return states;
      },
    );
  }
  /** On this network, or on any of them when none is given. */
  async isConnected(domain: string, network?: string): Promise<boolean> {
    const { networks } = await this.getStateByDomain(domain);
    const lists = network ? [networks[network] ?? []] : Object.values(networks);
    return lists.some(approved => approved.length > 0);
  }
  async deleteAllStates(): Promise<void> {
    return await this.#storage.remove(StorageKeys.accountsState);
  }
  async setState(state: IState, domain: string): Promise<void> {
    await this.#updateState(domain, () => state);
  }
  async #updateState(
    domain: string,
    change: (state: IState) => IState,
  ): Promise<void> {
    await this.#storage.update<Record<string, IState>>(
      StorageKeys.accountsState,
      states => ({
        ...states,
        [domain]: change(states?.[domain] ?? { networks: {} }),
      }),
    );
  }
  async getStateByDomain(domain: string): Promise<IState> {
    const allStates = await this.getAllStates();
    return allStates[domain] ?? { networks: {} };
  }
  async getAllStates(): Promise<Record<string, IState>> {
    const allStates: Record<string, IState> = await this.#storage.get(
      StorageKeys.accountsState,
    );
    if (!allStates) return {};
    return allStates;
  }
}
export default AccountState;
