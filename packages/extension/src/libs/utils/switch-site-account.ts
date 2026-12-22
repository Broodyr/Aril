import { EnkryptAccount } from '@enkryptcom/types';
import DomainState from '@/libs/domain-state';
import { sendToBackgroundFromAction } from '@/libs/messenger/extension';
import BTCAccountState from '@/providers/bitcoin/libs/accounts-state';
import EVMAccountState from '@/providers/ethereum/libs/accounts-state';
import SolAccountState from '@/providers/solana/libs/accounts-state';
import { MessageMethod } from '@/providers/ethereum/types';
import { BaseNetwork } from '@/types/base-network';
import { InternalMethods } from '@/types/messenger';
import { ProviderName } from '@/types/provider';

// The network matters only for Bitcoin, whose approvals are per network.
interface SiteApprovals {
  isConnected(domain: string, network?: string): Promise<boolean>;
  addApprovedAddress(
    address: string,
    domain: string,
    network: string,
  ): Promise<void>;
}
const accountStates: {
  [key in ProviderName]?: new () => SiteApprovals;
} = {
  [ProviderName.ethereum]: EVMAccountState,
  [ProviderName.bitcoin]: BTCAccountState,
  [ProviderName.solana]: SolAccountState,
};

/** Fork: switches the account that the open tab's site sees, if that site is
 * connected. Never connects a site, nor tells an unconnected one the address. */
export const switchSiteAccount = async (
  network: BaseNetwork,
  account: EnkryptAccount,
): Promise<void> => {
  const AccountState = accountStates[network.provider];
  if (!AccountState) return;
  const { domain, tabId } = await new DomainState().getCurrentTabInfo();
  const accountState = new AccountState();
  if (!domain || !(await accountState.isConnected(domain, network.name)))
    return;
  await accountState.addApprovedAddress(account.address, domain, network.name);
  await sendToBackgroundFromAction({
    message: JSON.stringify({
      method: InternalMethods.sendToTab,
      params: [
        {
          method: MessageMethod.changeAddress,
          params: [network.displayAddress(account.address)],
        },
      ],
    }),
    provider: network.provider,
    tabId,
  });
};
