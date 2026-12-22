import { InternalStorageNamespace } from '@/types/provider';
import BrowserStorage from '@/libs/common/browser-storage';
import { IState, StorageKeys } from './types';
class AccountState {
  #storage: BrowserStorage;
  constructor() {
    this.#storage = new BrowserStorage(
      InternalStorageNamespace.substrateAccountsState,
    );
  }
  async addApprovedDomain(domain: string): Promise<void> {
    if (!domain) throw new Error('accounts-state: nothing to approve');
    await this.#updateState(domain, state => ({ ...state, isApproved: true }));
  }
  async removeApprovedDomain(domain: string): Promise<void> {
    await this.#updateState(domain, state => ({ ...state, isApproved: false }));
  }
  async isApproved(domain: string): Promise<boolean> {
    const state = await this.getStateByDomain(domain);
    return state.isApproved;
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
    return this.getStateByDomain(domain).then(res => res.isApproved);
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
        [domain]: change(states?.[domain] ?? { isApproved: false }),
      }),
    );
  }
  async getStateByDomain(domain: string): Promise<IState> {
    const allStates: Record<string, IState> = await this.getAllStates();
    if (!allStates[domain])
      return {
        isApproved: false,
      };
    else return allStates[domain];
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
