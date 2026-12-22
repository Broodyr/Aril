import type EthereumProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import { toHexChainId } from '../libs/transaction/chain-id';

/** Fork: the wallet knows this, so a site can still ask, connect and switch
 * away while the network's node is down. */
const method: DappMethod<EthereumProvider> = {
  names: ['eth_chainId'],
  needs: 'nothing',
  parse: () => undefined,
  run: ({ network }) => toHexChainId(network.chainID),
};
export default method;
