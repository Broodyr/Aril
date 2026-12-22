import type BitcoinProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import { asList, asText } from '@/libs/dapp-gate/params';
import DomainState from '@/libs/domain-state';
import { trackNetwork } from '@/libs/metrics';
import { NetworkChangeEvents } from '@/libs/metrics/types';
import BTCNetworks from '../networks';
import { BitcoinNetworks } from '../types';
import { BitcoinNetwork } from '../types/bitcoin-network';

/** Fork: approvals are per network, so after this the site has to connect
 * again unless it already was on the new network. */
const method: DappMethod<BitcoinProvider, BitcoinNetwork> = {
  names: ['btc_switchNetwork'],
  needs: 'site',
  parse: params => {
    const name = asText(asList(params, 1)[0], 'network');
    const internalName = Object.entries(BitcoinNetworks).find(
      ([siteName]) => siteName === name,
    )?.[1];
    const network = Object.values(BTCNetworks).find(
      net => net.name === internalName,
    );
    if (!network) throw new Error(`network ${name} not supported`);
    return network;
  },
  run: async ({ provider, params: network, site }) => {
    trackNetwork(NetworkChangeEvents.NetworkChangeAPI, {
      provider: network.provider,
      network: network.name,
    });
    provider.setRequestProvider(network);
    await new DomainState().setSelectedNetwork(network.name, site.origin);
    return true;
  },
};
export default method;
