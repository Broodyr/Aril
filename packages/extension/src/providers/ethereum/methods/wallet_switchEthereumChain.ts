import type EthereumProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import { asList, asObject } from '@/libs/dapp-gate/params';
import { getCustomError } from '@/libs/error';
import { findNetworkByChainId, switchSiteNetwork } from '../libs/site-network';
import { ErrorCodes } from '../types';

const method: DappMethod<EthereumProvider, { chainId: unknown }> = {
  names: ['wallet_switchEthereumChain'],
  needs: 'site',
  parse: params => {
    const { chainId } = asObject<{ chainId?: unknown }>(
      asList(params, 1)[0],
      'chain',
    );
    if (!chainId) throw new Error('chainId');
    return { chainId };
  },
  run: async ({ provider, method, params: { chainId }, site }) => {
    const network = await findNetworkByChainId(chainId);
    if (!network)
      throw getCustomError(
        `${method}: provided network ${chainId} not supported`,
        ErrorCodes.unrecognizedChain,
      );
    await switchSiteNetwork(provider, network, site.origin);
    return null;
  },
};
export default method;
