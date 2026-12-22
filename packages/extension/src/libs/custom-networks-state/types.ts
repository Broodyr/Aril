import { CustomEvmNetworkOptions } from '@/providers/ethereum/types/custom-evm-network';

export enum StorageKeys {
  customNetworksInfo = 'custom-networks-info',
}

export interface StoredNetwork extends CustomEvmNetworkOptions {
  /** what everything about it is stored under (addedNetworkName), except
   * before libs/network-names has converted it */
  name: string;
}

export interface IState {
  customEvmNetworks: StoredNetwork[];
}
