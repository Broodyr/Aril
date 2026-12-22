import { connectToWallet } from '@/libs/messenger/page';
import { ProviderName, ProviderType } from '@/types/provider';
import EthereumProvider from '@/providers/ethereum/inject';
import PolkadotProvider from '@/providers/polkadot/inject';
import BitcoinProvider from '@/providers/bitcoin/inject';
import SolanaProvider from '@/providers/solana/inject';

const { listen, sendMessageHandler } = connectToWallet(window);
(window as Window).enkrypt = {
  providers: {},
  settings: {},
};
const loadInjectedProviders = () => {
  EthereumProvider(window, {
    name: ProviderName.ethereum,
    type: ProviderType.evm,
    sendMessageHandler,
  });
  PolkadotProvider(window, {
    name: ProviderName.polkadot,
    type: ProviderType.substrate,
    sendMessageHandler,
  });
  BitcoinProvider(window, {
    name: ProviderName.bitcoin,
    type: ProviderType.bitcoin,
    sendMessageHandler,
  });
  SolanaProvider(window, {
    name: ProviderName.solana,
    type: ProviderType.solana,
    sendMessageHandler,
  });
};

// Listens first: the providers ask for the settings right away.
// After an update of the add-on this script runs again in open pages, each
// time with providers of its own.
const { providers } = window.enkrypt;
listen(({ provider, message }) => providers[provider].handleMessage(message));
loadInjectedProviders();
console.info('Enkrypt: Hello from IN');
