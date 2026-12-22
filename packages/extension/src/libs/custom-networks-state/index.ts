import { CustomEvmNetworkOptions } from '@/providers/ethereum/types/custom-evm-network';
import {
  addedNetworkName,
  isActiveChainId,
  toHexChainId,
} from '@/providers/ethereum/libs/transaction/chain-id';
import { InternalStorageNamespace } from '@/types/provider';
import { NetworkNameStorage, networkNamesReady } from '../network-names';
import { IState, StorageKeys, StoredNetwork } from './types';

/** The networks the user added, by chain ID. */
export default class CustomNetworksState {
  private storage = new NetworkNameStorage(
    InternalStorageNamespace.customNetworksState,
  );

  /** Keeps the one there is, if any, and returns the network's name. */
  async addCustomNetwork(options: CustomEvmNetworkOptions): Promise<string> {
    const chainID = toHexChainId(options.chainID);
    const name = addedNetworkName(chainID);
    // the conversion goes by this list, so it mustn't change before that
    await networkNamesReady();
    await this.storage.update<IState>(
      StorageKeys.customNetworksInfo,
      stored => {
        const networks = stored?.customEvmNetworks ?? [];
        if (networks.some(net => isActiveChainId(chainID, net.chainID)))
          return undefined;
        return {
          ...stored,
          customEvmNetworks: [...networks, { ...options, chainID, name }],
        };
      },
    );
    return name;
  }

  /** One for each chain ID, the first that was added. */
  async getAllCustomEVMNetworks(): Promise<StoredNetwork[]> {
    const state: IState | null = await this.storage.get(
      StorageKeys.customNetworksInfo,
    );
    const byName = new Map<string, StoredNetwork>();
    for (const network of state?.customEvmNetworks ?? []) {
      const name = addedNetworkName(network.chainID);
      if (!byName.has(name)) byName.set(name, { ...network, name });
    }
    return [...byName.values()];
  }

  async deleteEVMNetwork(chainID: string): Promise<void> {
    await networkNamesReady();
    await this.storage.update<IState>(
      StorageKeys.customNetworksInfo,
      stored =>
        stored?.customEvmNetworks && {
          ...stored,
          customEvmNetworks: stored.customEvmNetworks.filter(
            net => addedNetworkName(net.chainID) !== addedNetworkName(chainID),
          ),
        },
    );
  }
}
