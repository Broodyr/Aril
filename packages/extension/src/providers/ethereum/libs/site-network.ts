import type EthereumProvider from '..';
import DomainState from '@/libs/domain-state';
import { trackNetwork } from '@/libs/metrics';
import { NetworkChangeEvents } from '@/libs/metrics/types';
import NetworksState from '@/libs/networks-state';
import { getAllNetworks } from '@/libs/utils/networks';
import { ProviderName } from '@/types/provider';
import { MessageMethod } from '../types';
import { EvmNetwork } from '../types/evm-network';
import { isActiveChainId, toHexChainId } from './transaction/chain-id';

/** The wallet's EVM network with this chain ID, built-in ones first. */
export const findNetworkByChainId = async (
  chainId: unknown,
): Promise<EvmNetwork | undefined> =>
  (await getAllNetworks()).find(
    net =>
      net.provider === ProviderName.ethereum &&
      isActiveChainId(chainId, (net as EvmNetwork).chainID),
  ) as EvmNetwork | undefined;

/** Switches the asking site to a network, and remembers it for that site. */
export const switchSiteNetwork = async (
  provider: EthereumProvider,
  network: EvmNetwork,
  origin: string,
): Promise<void> => {
  trackNetwork(NetworkChangeEvents.NetworkChangeAPI, {
    provider: network.provider,
    network: network.name,
  });
  if (provider.network.name !== network.name)
    provider.setRequestProvider(network);
  await provider.sendNotification(
    JSON.stringify({
      method: MessageMethod.changeChainId,
      params: [toHexChainId(network.chainID)],
    }),
  );
  await new DomainState().setSelectedNetwork(network.name, origin);
  // only pins it in the wallet's own list
  await new NetworksState()
    .setNetworkStatus(network.name, true)
    .catch(console.error);
};
