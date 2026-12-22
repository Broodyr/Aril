import BitcoinProvider from '@/providers/bitcoin';
import type EthereumProvider from '@/providers/ethereum';
import type PolkadotProvider from '@/providers/polkadot';
import SolanaProvider from '@/providers/solana';

export interface TabProviderType {
  [key: string]: Record<
    number,
    EthereumProvider | PolkadotProvider | BitcoinProvider | SolanaProvider
  >;
}
export interface ProviderType {
  [key: string]:
    | typeof EthereumProvider
    | typeof PolkadotProvider
    | typeof BitcoinProvider
    | typeof SolanaProvider;
}
export interface ExternalMessageOptions {
  savePersistentEvents: boolean;
}
