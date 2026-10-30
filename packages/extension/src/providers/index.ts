import EthereumProvider from '@/providers/ethereum';
import PolkadotProvider from '@/providers/polkadot';
import BitcoinProvider from '@/providers/bitcoin';
import SolanaProvider from '@/providers/solana';
import { ProviderName } from '@/types/provider';

export default {
  [ProviderName.ethereum]: EthereumProvider,
  [ProviderName.polkadot]: PolkadotProvider,
  [ProviderName.bitcoin]: BitcoinProvider,
  [ProviderName.solana]: SolanaProvider,
};
