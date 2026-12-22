import DomainState from '@/libs/domain-state';
import sendUsingInternalMessengers from '@/libs/messenger/internal-messenger';
import { toHexChainId } from '@/providers/ethereum/libs/transaction/chain-id';
import { MessageMethod } from '@/providers/ethereum/types';
import type { EvmNetwork } from '@/providers/ethereum/types/evm-network';
import { BaseNetwork } from '@/types/base-network';
import { InternalMethods } from '@/types/messenger';
import { EnkryptProviderEventMethods, ProviderName } from '@/types/provider';

/** Fork: the open tab's site follows the network picked in the wallet, and is
 * told. It used to be told to ask for the switch itself, which only a connected
 * site may. */
export const switchSiteNetwork = async (
  network: BaseNetwork,
): Promise<void> => {
  const domainState = new DomainState();
  const { tabId, origin } = await domainState.getCurrentTabInfo();
  const siteInTab = { provider: network.provider, tabId, origin };
  const switchIt = () =>
    sendUsingInternalMessengers(
      { method: InternalMethods.changeNetwork, params: [network.name] },
      siteInTab,
    );
  const tell = (method: string, param: string) =>
    sendUsingInternalMessengers(
      {
        method: InternalMethods.sendToTab,
        params: [{ method, params: [param] }],
      },
      siteInTab,
    );

  const { chainID } = network as EvmNetwork;
  if (
    chainID &&
    (await domainState.getSelectedNetWork(origin)) !== network.name
  ) {
    await switchIt();
    await tell(MessageMethod.changeChainId, toHexChainId(chainID));
  }
  if (network.provider === ProviderName.bitcoin) await switchIt();
  await tell(EnkryptProviderEventMethods.chainChanged, network.name);
  await domainState.setSelectedNetwork(network.name, origin);
};
