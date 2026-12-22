import type BitcoinProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import { toSiteNetworkName } from '../types';

const method: DappMethod<BitcoinProvider> = {
  names: ['btc_getNetwork'],
  // an unconnected site gets an empty answer
  needs: 'nothing',
  parse: () => undefined,
  run: async ({ network, isConnected }) =>
    (await isConnected()) ? (toSiteNetworkName(network.name) ?? '') : '',
};
export default method;
