import type SolanaProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import { connectSite } from '@/libs/dapp-gate/connect';

const method: DappMethod<SolanaProvider> = {
  names: ['sol_connect'],
  // asks the user to connect the site
  needs: 'nothing',
  parse: () => undefined,
  run: async context => {
    const { provider, network } = context;
    const accounts = await connectSite(
      context,
      provider.UIRoutes.solConnectDApp,
      [network.name],
    );
    return accounts.map(({ address }) => ({
      address: network.displayAddress(address),
      pubkey: address,
    }));
  },
};
export default method;
