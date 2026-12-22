import type BitcoinProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import { connectSite } from '@/libs/dapp-gate/connect';

const method: DappMethod<BitcoinProvider> = {
  names: ['btc_requestAccounts'],
  // asks the user to connect the site
  needs: 'nothing',
  parse: () => undefined,
  run: async context => {
    const { provider, network } = context;
    const [account] = await connectSite(
      context,
      provider.UIRoutes.btcConnectDApp,
      [network.name],
    );
    return [network.displayAddress(account.address)];
  },
};
export default method;
