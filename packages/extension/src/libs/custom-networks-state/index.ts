import { CustomEvmNetworkOptions } from '@/providers/ethereum/types/custom-evm-network';
import { InternalStorageNamespace } from '@/types/provider';
import BrowserStorage from '../common/browser-storage';
import { IState, StorageKeys } from './types';

export default class CustomNetworksState {
  private storage: BrowserStorage;

  constructor() {
    this.storage = new BrowserStorage(
      InternalStorageNamespace.customNetworksState,
    );
  }

  async addCustomNetwork(options: CustomEvmNetworkOptions): Promise<string> {
    options.name = `custom-${options.name}`;
    const state = await this.storage.update<IState>(
      StorageKeys.customNetworksInfo,
      stored => {
        const networks = stored?.customEvmNetworks ?? [];
        if (networks.some(net => net.chainID === options.chainID))
          return undefined;
        return { ...stored, customEvmNetworks: [...networks, options] };
      },
    );
    return state!.customEvmNetworks.find(
      net => net.chainID === options.chainID,
    )!.name;
  }

  async getCustomEVMNetwork(
    chainId: `0x${string}`,
  ): Promise<CustomEvmNetworkOptions | null> {
    const state: IState = await this.storage.get(
      StorageKeys.customNetworksInfo,
    );

    if (state && state.customEvmNetworks) {
      const networkOptions = state.customEvmNetworks.find(
        option => option.chainID === chainId,
      );

      if (networkOptions) {
        return networkOptions;
      }
    }

    return null;
  }

  async getAllCustomEVMNetworks(): Promise<CustomEvmNetworkOptions[]> {
    const state: IState = await this.storage.get(
      StorageKeys.customNetworksInfo,
    );

    if (state && state.customEvmNetworks) {
      return state.customEvmNetworks;
    }

    return [];
  }

  async deleteEVMNetwork(chainID: string): Promise<void> {
    await this.storage.update<IState>(
      StorageKeys.customNetworksInfo,
      stored =>
        stored?.customEvmNetworks && {
          ...stored,
          customEvmNetworks: stored.customEvmNetworks.filter(
            net => net.chainID !== chainID,
          ),
        },
    );
  }
}
