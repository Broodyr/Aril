import type BitcoinProvider from '@/providers/bitcoin';
import type EthereumProvider from '@/providers/ethereum';
import type PolkadotProvider from '@/providers/polkadot';
import type SolanaProvider from '@/providers/solana';

export type PageProvider =
  EthereumProvider | PolkadotProvider | BitcoinProvider | SolanaProvider;
export interface ProviderType {
  [key: string]:
    | typeof EthereumProvider
    | typeof PolkadotProvider
    | typeof BitcoinProvider
    | typeof SolanaProvider;
}
