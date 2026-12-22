import { ProviderName } from '@/types/provider';
import { NetworkNames } from '@enkryptcom/types';
import EthereumNetworks from '@/providers/ethereum/networks';
import PolkadotNetworks from '@/providers/polkadot/networks';
import BitcoinNetworks from '@/providers/bitcoin/networks';
import SolanaNetworks from '@/providers/solana/networks';
import { BaseNetwork } from '@/types/base-network';
import CustomNetworksState from '../custom-networks-state';
import { knowBuiltInNetworks } from '../network-names';
import {
  CustomEvmNetwork,
  CustomEvmNetworkOptions,
} from '@/providers/ethereum/types/custom-evm-network';
import { isActiveChainId } from '@/providers/ethereum/libs/transaction/chain-id';
import Ethereum from '@/providers/ethereum/networks/eth';
import Polkadot from '@/providers/polkadot/networks/polkadot';
import Bitcoin from '@/providers/bitcoin/networks/bitcoin';
import Solana from '@/providers/solana/networks/solana';

const providerNetworks: Record<ProviderName, Record<string, BaseNetwork>> = {
  [ProviderName.ethereum]: EthereumNetworks,
  [ProviderName.polkadot]: PolkadotNetworks,
  [ProviderName.bitcoin]: BitcoinNetworks,
  [ProviderName.solana]: SolanaNetworks,
  [ProviderName.enkrypt]: {},
};
const findBuiltInNetwork = (chainId: string): BaseNetwork | undefined =>
  Object.values(EthereumNetworks).find(({ chainID }) =>
    isActiveChainId(chainId, chainID),
  );
knowBuiltInNetworks(chainId => !!findBuiltInNetwork(chainId));
/**
 * Fork: saves a network the user added, and returns its name. One with a built-in network's chain ID
 * would be that network under another name, so it is refused.
 */
const addCustomNetwork = async (
  options: CustomEvmNetworkOptions,
): Promise<string> => {
  const builtIn = findBuiltInNetwork(options.chainID);
  if (builtIn)
    throw new Error(
      `The wallet already has this network: ${builtIn.name_long}`,
    );
  return new CustomNetworksState().addCustomNetwork(options);
};
/** The added networks. Leaves out any that were saved before the check above,
 * and any whose chain ID isn't a number. */
const getCustomNetworks = async (): Promise<CustomEvmNetwork[]> =>
  (await new CustomNetworksState().getAllCustomEVMNetworks())
    .filter(
      ({ chainID }) =>
        isActiveChainId(chainID, chainID) && !findBuiltInNetwork(chainID),
    )
    .map(options => new CustomEvmNetwork(options));
const getAllNetworks = async (
  includeCustom: boolean = true,
): Promise<BaseNetwork[]> => {
  const customNetworks = await getCustomNetworks();
  const allNetworks = (Object.values(EthereumNetworks) as BaseNetwork[])
    .concat(Object.values(PolkadotNetworks) as BaseNetwork[])
    .concat(Object.values(BitcoinNetworks) as BaseNetwork[])
    .concat(Object.values(SolanaNetworks) as BaseNetwork[]);

  if (!includeCustom) {
    return allNetworks;
  }
  return allNetworks.concat(customNetworks);
};
const getNetworkByName = async (
  name: string,
): Promise<BaseNetwork | undefined> => {
  return (await getAllNetworks()).find(net => net.name === name);
};
const getProviderNetworkByName = async (
  provider: ProviderName,
  networkName: string,
): Promise<BaseNetwork | undefined> => {
  let networks = Object.values(providerNetworks[provider]);

  if (provider === ProviderName.ethereum) {
    networks = [...(await getCustomNetworks()), ...networks];
  }

  return networks.find(net => net.name === networkName);
};
const DEFAULT_EVM_NETWORK_NAME = NetworkNames.Ethereum;
const DEFAULT_SUBSTRATE_NETWORK_NAME = NetworkNames.Polkadot;
const DEFAULT_BTC_NETWORK_NAME = NetworkNames.Bitcoin;
const DEFAULT_SOLANA_NETWORK_NAME = NetworkNames.Solana;

const DEFAULT_EVM_NETWORK = Ethereum;
const DEFAULT_SUBSTRATE_NETWORK = Polkadot;
const DEFAULT_BTC_NETWORK = Bitcoin;
const DEFAULT_SOLANA_NETWORK = Solana;

const POPULAR_NAMES = [
  NetworkNames.Bitcoin,
  NetworkNames.Ethereum,
  NetworkNames.Solana,
  NetworkNames.Matic,
  NetworkNames.Polkadot,
  NetworkNames.Binance,
  NetworkNames.Rootstock,
  NetworkNames.Optimism,
  NetworkNames.Arbitrum,
];
export {
  addCustomNetwork,
  getAllNetworks,
  getNetworkByName,
  getProviderNetworkByName,
  DEFAULT_EVM_NETWORK_NAME,
  DEFAULT_SUBSTRATE_NETWORK_NAME,
  DEFAULT_BTC_NETWORK_NAME,
  POPULAR_NAMES,
  DEFAULT_EVM_NETWORK,
  DEFAULT_SUBSTRATE_NETWORK,
  DEFAULT_BTC_NETWORK,
  DEFAULT_SOLANA_NETWORK,
  DEFAULT_SOLANA_NETWORK_NAME,
};
