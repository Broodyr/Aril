import type EthereumProvider from '..';
import { SiteAccess } from '@/libs/dapp-gate';
import { pickApproved } from '@/libs/dapp-gate/approved';
import AccountState from './accounts-state';

const getAccounts: SiteAccess<EthereumProvider>['getAccounts'] = async (
  provider,
  domain,
  network,
) =>
  pickApproved(
    await new AccountState().getApprovedAddresses(domain),
    await provider.KeyRing.getAccounts(network.signer),
  );

/** A site gets the accounts it was given, on every EVM network. */
const siteAccess: SiteAccess<EthereumProvider> = {
  getAccounts,
  isConnected: async (...site) => (await getAccounts(...site)).length > 0,
  isNamed: (account, address) =>
    account.address.toLowerCase() === address.toLowerCase(),
};
export default siteAccess;
