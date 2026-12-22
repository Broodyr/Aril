import type PolkadotProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import { connectSite } from '@/libs/dapp-gate/connect';

const method: DappMethod<PolkadotProvider> = {
  names: ['dot_accounts_get'],
  // asks the user to connect the site
  needs: 'nothing',
  parse: () => undefined,
  run: async context => {
    const accounts = await connectSite(
      context,
      context.provider.UIRoutes.dotAccounts,
    );
    return accounts.map(({ address, name, signerType }) => ({
      address,
      genesisHash: '',
      name,
      type: signerType,
    }));
  },
};
export default method;
