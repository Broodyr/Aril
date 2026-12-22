import { NetworkNameStorage } from '@/libs/network-names';
import { InternalStorageNamespace } from '@/types/provider';
import { IState, StorageKeys } from './types';

class NetworksState {
  private storage: NetworkNameStorage;

  constructor() {
    this.storage = new NetworkNameStorage(
      InternalStorageNamespace.networksState,
    );
  }

  // Fork: a new wallet starts with nothing pinned; you pin what you use.
  // Upstream pinned POPULAR_NAMES (Bitcoin, Ethereum, Solana and six more).
  private initialState(): IState {
    return {
      networks: [],
      newNetworksVersion: '',
      enabledTestNetworks: [],
      newUsedFeatures: { networks: [], swap: [] },
    };
  }

  private async update(change: (state: IState) => IState): Promise<IState> {
    return (await this.storage.update<IState>(StorageKeys.networkInfo, state =>
      change(state?.networks ? state : { ...this.initialState(), ...state }),
    ))!;
  }

  /**
   * Pins or unpins a network on the UI.
   * @param targetNetworkName - the name of the network to set the status of
   * @param isActive - represents whether or not the network is pinned on the ui
   */
  async setNetworkStatus(
    targetNetworkName: string,
    isActive: boolean,
  ): Promise<void> {
    await this.update(state => {
      const isPinned = state.networks.some(n => n.name === targetNetworkName);
      if (isActive === isPinned) return state;
      return {
        ...state,
        networks: isActive
          ? [...state.networks, { name: targetNetworkName }]
          : state.networks.filter(n => n.name !== targetNetworkName),
      };
    });
  }

  async setUsedFeature(feature: 'networks', networkName: string) {
    await this.update(state => {
      const used = state.newUsedFeatures || { networks: [], swap: [] };
      return {
        ...state,
        newUsedFeatures: {
          ...used,
          [feature]: [...used[feature], networkName],
        },
      };
    });
  }

  async getUsedFeatures(): Promise<IState['newUsedFeatures']> {
    const state: IState | undefined = await this.getState();
    if (state && state.newUsedFeatures) {
      return state.newUsedFeatures;
    }
    return { networks: [], swap: [] };
  }

  /**
   * Retrieves the names of the pinned networks.
   *
   * This method first ensures that networks with new features are inserted.
   * It then attempts to retrieve the current state. If the state and its networks
   * are defined, it maps and returns the names of the valid networks.
   * If the state or networks are not defined, it sets the initial active networks
   * and returns a predefined list of popular network names.
   *
   * Previously, the method was named `getActiveNetworks`.
   * @returns {Promise<string[]>} A promise that resolves to an array of active network names.
   */
  async getPinnedNetworkNames(): Promise<string[]> {
    const state: IState | undefined = await this.getState();
    return (state?.networks ?? []).map(({ name }) => name);
  }

  async getEnabledTestNetworks(): Promise<string[]> {
    const state: IState | undefined = await this.getState();
    return (state?.enabledTestNetworks ?? []).map(({ name }) => name);
  }

  async setTestnetStatus(
    networkName: string,
    isEnabled: boolean,
  ): Promise<void> {
    await this.update(state => ({
      ...state,
      enabledTestNetworks: [
        ...(state.enabledTestNetworks || []).filter(
          n => n.name !== networkName,
        ),
        ...(isEnabled ? [{ name: networkName }] : []),
      ],
    }));
  }

  /** Fork: puts the pinned networks in this order. One pinned or unpinned
   * elsewhere meanwhile stays so. */
  async reorderNetwork(networkNames: string[]): Promise<void> {
    await this.update(state => {
      const place = (name: string) => {
        const i = networkNames.indexOf(name);
        return i < 0 ? networkNames.length : i;
      };
      return {
        ...state,
        networks: [...state.networks].sort(
          (a, b) => place(a.name) - place(b.name),
        ),
      };
    });
  }

  async setState(state: IState): Promise<void> {
    return this.storage.set(StorageKeys.networkInfo, state);
  }

  async getState(): Promise<IState> {
    return this.storage.get(StorageKeys.networkInfo);
  }
}

export default NetworksState;
