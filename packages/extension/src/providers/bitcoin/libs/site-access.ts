import type BitcoinProvider from '..';
import { SiteAccess } from '@/libs/dapp-gate';
import { pickApproved } from '@/libs/dapp-gate/approved';
import { getAccountsByNetworkName } from '@/libs/utils/accounts';
import Networks from '../networks';
import { BitcoinNetwork } from '../types/bitcoin-network';
import AccountState from './accounts-state';

const getAccounts = async (domain: string, network: BitcoinNetwork) =>
  pickApproved(
    await new AccountState().getApprovedAddresses(domain, network.name),
    await getAccountsByNetworkName(network.name),
  );

/** Fork: a site uses an account only on the network it was given it on, and
 * only if it is one of that network's accounts. */
const siteAccess: SiteAccess<BitcoinProvider> = {
  getAccounts: (_provider, domain, network) => getAccounts(domain, network),
  // on any of the networks, or a site that switched couldn't switch back
  isConnected: async (_provider, domain) =>
    (
      await Promise.all(
        Object.values(Networks).map(network => getAccounts(domain, network)),
      )
    ).some(accounts => accounts.length > 0),
  isNamed: (account, address, network) =>
    network.displayAddress(account.address) === address,
};
export default siteAccess;
