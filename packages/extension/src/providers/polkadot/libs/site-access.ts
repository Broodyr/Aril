import { SignerType } from '@enkryptcom/types';
import { polkadotEncodeAddress } from '@enkryptcom/utils';
import type PolkadotProvider from '..';
import { SiteAccess } from '@/libs/dapp-gate';
import AccountState from './accounts-state';

const getAccounts: SiteAccess<PolkadotProvider>['getAccounts'] = async (
  provider,
  domain,
) =>
  (await new AccountState().isApproved(domain))
    ? provider.KeyRing.getAccounts([SignerType.ed25519, SignerType.sr25519])
    : [];

/** A connected site gets all of the wallet's Substrate accounts. */
const siteAccess: SiteAccess<PolkadotProvider> = {
  getAccounts,
  isConnected: (_provider, domain) => new AccountState().isApproved(domain),
  // sites use any chain's address format for an account
  isNamed: (account, address) =>
    polkadotEncodeAddress(account.address) === polkadotEncodeAddress(address),
};
export default siteAccess;
