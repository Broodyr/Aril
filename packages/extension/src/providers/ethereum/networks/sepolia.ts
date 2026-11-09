import icon from './icons/eth.webp';
import { NetworkNames } from '@enkryptcom/types';
import { EvmNetwork, EvmNetworkOptions } from '../types/evm-network';
import { EtherscanActivity } from '../libs/activity-handlers';
import wrapActivityHandler from '@/libs/activity-state/wrap-activity-handler';

const goerliOptions: EvmNetworkOptions = {
  name: NetworkNames.Sepolia,
  name_long: 'Sepolia',
  homePage: 'https://sepolia.dev',
  blockExplorerTX: 'https://sepolia.ethvm.com/tx/[[txHash]]',
  blockExplorerAddr: 'https://sepolia.ethvm.com/address/[[address]]',
  chainID: '0xaa36a7',
  isTestNetwork: true,
  currencyName: 'SEP',
  currencyNameLong: 'Sepolia',
  node: 'wss://nodes.mewapi.io/ws/sepolia',
  icon,
  // Fork: Rivet's flume API no longer answers; Blockscout serves Sepolia.
  activityHandler: wrapActivityHandler(EtherscanActivity),
};

const goerli = new EvmNetwork(goerliOptions);

export default goerli;
