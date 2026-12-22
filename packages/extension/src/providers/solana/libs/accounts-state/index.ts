import { InternalStorageNamespace } from '@/types/provider';
import BrowserStorage from '@/libs/common/browser-storage';
import { IState, StorageKeys } from './types';
class AccountState {
  #storage: BrowserStorage;
  constructor() {
    this.#storage = new BrowserStorage(
      InternalStorageNamespace.solanaAccountsState,
    );
  }
  async addApprovedAddress(address: string, domain: string): Promise<void> {
    if (!address || !domain)
      throw new Error('accounts-state: nothing to approve');
    //this will make sure latest address is always infront
    await this.#updateState(domain, ({ approvedAccounts }) => ({
      approvedAccounts: [
        address,
        ...approvedAccounts.filter(add => add !== address),
      ],
    }));
  }
  async removeApprovedAddress(address: string, domain: string): Promise<void> {
    await this.#updateState(domain, ({ approvedAccounts }) => ({
      approvedAccounts: approvedAccounts.filter(add => add !== address),
    }));
  }
  async getApprovedAddresses(domain: string): Promise<string[]> {
    const state = await this.getStateByDomain(domain);
    if (state.approvedAccounts) return state.approvedAccounts;
    return [];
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
  async isConnected(domain: string): Promise<boolean> {
    return this.getStateByDomain(domain).then(
      res => res.approvedAccounts.length > 0,
    );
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
        [domain]: change(states?.[domain] ?? { approvedAccounts: [] }),
      }),
    );
  }
  async getStateByDomain(domain: string): Promise<IState> {
    const allStates: Record<string, IState> = await this.getAllStates();
    if (!allStates[domain])
      return {
        approvedAccounts: [],
      };
    // Fork: a connect popup could once approve an empty address
    return {
      ...allStates[domain],
      approvedAccounts: allStates[domain].approvedAccounts.filter(Boolean),
    };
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
