import { NetworkNames } from '@enkryptcom/types';
import { EvmNetwork, EvmNetworkOptions } from './evm-network';
import wrapActivityHandler from '@/libs/activity-state/wrap-activity-handler';
import { addedNetworkName } from '../libs/transaction/chain-id';
import icon from '../networks/icons/eth.webp';

export interface CustomEvmNetworkOptions {
  name_long: string;
  chainID: `0x${string}`;
  currencyName: string;
  currencyNameLong: string;
  node: string;
  blockExplorerAddr?: string;
  blockExplorerTX?: string;
}

export class CustomEvmNetwork extends EvmNetwork {
  public isCustomNetwork = true;

  constructor(options: CustomEvmNetworkOptions) {
    const evmNetworkOptions: EvmNetworkOptions = {
      ...options,
      icon,
      activityHandler: wrapActivityHandler(() => Promise.resolve([])),
      blockExplorerAddr:
        options.blockExplorerAddr ?? 'https://www.enkrypt.com/',
      blockExplorerTX: options.blockExplorerTX ?? 'https://www.enkrypt.com/',
      homePage: 'https://www.enkrypt.com/',
      isTestNetwork: false,
      name: addedNetworkName(options.chainID) as NetworkNames,
    };
    super(evmNetworkOptions);
  }
}
