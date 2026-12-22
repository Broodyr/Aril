import type SolanaProvider from '..';
import { SiteAccess } from '@/libs/dapp-gate';
import { pickApproved } from '@/libs/dapp-gate/approved';
import AccountState from './accounts-state';

const getAccounts: SiteAccess<SolanaProvider>['getAccounts'] = async (
  provider,
  domain,
  network,
) =>
  pickApproved(
    await new AccountState().getApprovedAddresses(domain),
    await provider.KeyRing.getAccounts(network.signer),
  );

const siteAccess: SiteAccess<SolanaProvider> = {
  getAccounts,
  isConnected: async (...site) => (await getAccounts(...site)).length > 0,
  isNamed: (account, address, network) =>
    network.displayAddress(account.address) === address,
};
export default siteAccess;
