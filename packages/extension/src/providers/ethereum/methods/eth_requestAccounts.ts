import type EthereumProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import { connectSite } from '@/libs/dapp-gate/connect';

const method: DappMethod<EthereumProvider> = {
  names: ['eth_requestAccounts'],
  // asks the user to connect the site
  needs: 'nothing',
  parse: () => undefined,
  run: async context => {
    const { provider, network } = context;
    const accounts = await connectSite(
      context,
      provider.UIRoutes.ethConnectDApp,
      [network.name],
    );
    return accounts.map(account => account.address);
  },
};
export default method;
