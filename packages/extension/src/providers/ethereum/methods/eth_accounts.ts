import type EthereumProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import { throttledOpenOnboard } from '@/libs/dapp-gate/connect';

const method: DappMethod<EthereumProvider> = {
  names: ['eth_accounts', 'eth_coinbase'],
  // an unconnected site gets an empty answer
  needs: 'nothing',
  parse: () => undefined,
  run: async ({ provider, method, site, getAccounts }) => {
    if (site.domain && !(await provider.KeyRing.isInitialized()))
      throttledOpenOnboard();
    const addresses = (await getAccounts()).map(account => account.address);
    return method === 'eth_coinbase' ? (addresses[0] ?? '') : addresses;
  },
};
export default method;
