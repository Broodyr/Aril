import { SignerType, WalletType } from '@enkryptcom/types';
import { InternalStorageNamespace } from '@/types/provider';
import BrowserStorage from '@/libs/common/browser-storage';
import PublicKeyRing from '@/libs/keyring/public-keyring';
import { isAccountOfCoin } from '@/libs/utils/accounts';
import Networks from '../../networks';
import { IState, StorageKeys, StoredState } from './types';

/** Fork: approvals are kept per network. One from before that carries over
 * only for a seed account, to the coin it belongs to. An imported key shows
 * on every network, so there's no telling which one was meant: the site has
 * to connect again. */
const toCurrentState = async (stored?: StoredState): Promise<IState> => {
  if (!stored?.approvedAccounts) return { networks: stored?.networks ?? {} };
  const old = stored.approvedAccounts;
  const accounts = (
    await new PublicKeyRing().getAccounts([SignerType.secp256k1btc])
  ).filter(account => account.walletType === WalletType.mnemonic);
  const networks: IState['networks'] = {};
  Object.values(Networks).forEach(network => {
    const approved = old.filter(address =>
      accounts.some(
        account =>
          account.address.toLowerCase() === address &&
          isAccountOfCoin(account, network.basePath),
      ),
    );
    if (approved.length) networks[network.name] = approved;
  });
  return { networks };
};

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
    const state = await this.getStateByDomain(domain);
    //this will make sure latest address is always infront
    state.networks[network] = [
      address,
      ...(state.networks[network] ?? []).filter(add => add !== address),
    ];
    await this.setState(state, domain);
  }
  async removeApprovedAddress(
    address: string,
    domain: string,
    network: string,
  ): Promise<void> {
    address = address.toLowerCase();
    const state = await this.getStateByDomain(domain);
    if (state.networks[network]?.includes(address)) {
      state.networks[network] = state.networks[network].filter(
        a => a !== address,
      );
      await this.setState(state, domain);
    }
  }
  async getApprovedAddresses(
    domain: string,
    network: string,
  ): Promise<string[]> {
    const state = await this.getStateByDomain(domain);
    return state.networks[network] ?? [];
  }
  async deleteState(domain: string): Promise<void> {
    const allStates = await this.getAllStates();
    if (allStates[domain]) {
      delete allStates[domain];
      await this.#storage.set(StorageKeys.accountsState, allStates);
    }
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
    const allStates = await this.getAllStates();
    allStates[domain] = state;
    await this.#storage.set(StorageKeys.accountsState, allStates);
  }
  async getStateByDomain(domain: string): Promise<IState> {
    const allStates = await this.getAllStates();
    return toCurrentState(allStates[domain]);
  }
  async getAllStates(): Promise<Record<string, StoredState>> {
    const allStates: Record<string, StoredState> = await this.#storage.get(
      StorageKeys.accountsState,
    );
    if (!allStates) return {};
    return allStates;
  }
}
export default AccountState;
