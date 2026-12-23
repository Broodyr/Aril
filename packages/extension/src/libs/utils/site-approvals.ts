import BTCAccountState from '@/providers/bitcoin/libs/accounts-state';
import EVMAccountState from '@/providers/ethereum/libs/accounts-state';
import SubstrateAccountState from '@/providers/polkadot/libs/accounts-state';
import SolAccountState from '@/providers/solana/libs/accounts-state';
import { ProviderName } from '@/types/provider';

interface SiteApprovals {
  isConnected(origin: string): Promise<boolean>;
  deleteState(origin: string): Promise<void>;
}
/** Fork: where each chain keeps which sites are connected. */
export const siteApprovals: Partial<
  Record<ProviderName, new () => SiteApprovals>
> = {
  [ProviderName.ethereum]: EVMAccountState,
  [ProviderName.bitcoin]: BTCAccountState,
  [ProviderName.solana]: SolAccountState,
  [ProviderName.polkadot]: SubstrateAccountState,
};
